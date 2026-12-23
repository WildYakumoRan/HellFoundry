import base64, struct, sys, json, functools, math, re, zipfile, uuid, io
from pathlib import Path
import os

# Foundry only multiplies small transform matrices. Avoid a worker pool per launch.
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np
import lz4.block

ROOT = Path(__file__).resolve().parent
if getattr(sys, "frozen", False):
    from portable import locate

    ROOT = Path(sys.executable).resolve().parent
    DATA = locate(ROOT)
else:
    DATA = ROOT.parents[1] / "data"
sys.path[:0] = [str(ROOT / "vendor"), str(ROOT / "vendor/hd2-srkit")]
import hd2_game_data as gd
from srkit.resources.unit import UnitHeader, codec, _parse_transform_view
from srkit.util.ids import NameTable
from srkit.container.package import Package, TocEntry

gd.lz4_block = lz4.block.decompress
db = gd.Data(str(DATA))
units = json.loads((ROOT / "units.json").read_text(encoding="utf-8"))
target = "a8ae6952b375ef6c"
UNIT = gd.murmur64(b"unit")


def u(b, o):
    return struct.unpack_from("<I", b, o)[0]


@functools.lru_cache(12)
def table(a):
    t, f = struct.unpack_from("<II", db.item_bytes(a, 0, 72), 4)
    raw = db.item_bytes(a, 72 + 32 * t, 80 * f)
    return {
        struct.unpack_from("<QQ", raw, o): list(
            zip(struct.unpack_from("<3Q", raw, o + 16), struct.unpack_from("<3I", raw, o + 56))
        )
        for o in range(0, len(raw), 80)
    }


def read(k, a=None, ty=UNIT):
    a = a or units[k][1][0]
    r = table(a)[int(k, 16), ty]
    return [db.read(a, p, s) for p, s in zip(r, ["", ".stream", ".gpu_resources"])]


class Model:
    def __init__(self, raw):
        self.b, self.st, self.g = raw
        b = self.b
        h = self.h = UnitHeader.parse(b)
        if not h.stream_info_offset or not h.mesh_info_offset or not self.g:
            raise ValueError("此 Unit 没有独立渲染网格")
        self.streams = codec._parse_stream_info(b, h.stream_info_offset, len(b), h.version)
        self.meshes = codec._parse_mesh_table(b, h, NameTable())[0]
        self.tr = _parse_transform_view(b, h.transform_info_offset, NameTable())
        self.mats = codec._parse_material_table(b, h, NameTable())[0] if h.materials_offset else []


def inspect(k):
    m = Model(read(k))
    print(units[k], len(m.b), len(m.g), m.h)
    for i, s in enumerate(m.streams):
        print(
            i,
            s.num_vertices,
            s.vertex_stride,
            s.index_buffer_type,
            s.index_buffer_size / s.num_indices,
            [(c["type_name"], c["format_name"]) for c in s.components],
        )
    try:
        b = read(k, ty=gd.murmur64(b"bones"))[0]
        names = b[8 + 4 * u(b, 0) + 8 * u(b, 4) :].split(b"\0")
        print(names[:65])
    except KeyError:
        names = []
    for x in m.meshes[:55]:
        z = x["sections"]
        ti = x["transform_index"]
        tr = m.tr[ti]
        print(
            x["index"],
            x["lod_index"],
            x["stream_index"],
            ti,
            names[ti] if ti < len(names) else "",
            len(z),
            sum(v["num_vertices"] for v in z),
            np.round(
                struct.unpack_from("<8f", m.b, m.h.mesh_info_offset + x["section_offset"] + 8), 2
            ),
            np.round(tr["matrix"][12:15], 1),
        )
    print("mat", [(hex(x["slot_id"]), hex(int(x["material_id"]))) for x in m.mats])


if __name__ == "__main__":
    inspect(target)

EMBLEM = "39b278e635929e71"
ANIM = gd.murmur64(b"animation")
TEX = gd.murmur64(b"texture")
MAT = gd.murmur64(b"material")
FAN = "4d4b2cca39e8a298"


def groups(m):
    b = m.b
    h = m.h.lod_group_list_offset
    res = {}
    seen = set()
    if h:
        for j in range(u(b, h)):
            p = h + u(b, h + 4 + 4 * j)
            n = u(b, p + 16)
            if n > 128:
                raise ValueError("未知 LOD 格式")
            levels = []
            for i in range(n):
                a = p + u(b, p + 20 + 4 * i)
                ids = list(struct.unpack_from("<%dI" % u(b, a + 8), b, a + 12))
                levels.append(ids)
                seen.update(ids)
            if levels and levels[0] and u(b, p) & 1:
                res[j] = (levels, p + u(b, p + 20 + 4 * n) if u(b, p + 12) == 1 else None)
    for i, x in enumerate(m.meshes):
        if i not in seen and u(b, m.h.mesh_info_offset + x["section_offset"] + 36) & 1:
            res[10000 + i] = ([[i]], None)
    return res


def layout(s):
    r = {}
    p = 0
    for c in s.components:
        if not c["size"]:
            raise ValueError("未知顶点属性")
        r[c["type"], c["index"]] = (p, c["size"])
        p += c["size"]
    if p != s.vertex_stride or r.get((0, 0), (0, 0))[1] != 12:
        raise ValueError("需要三分量浮点位置")
    return r


def buf(m, x):
    s = m.streams[x["stream_index"]]
    l = layout(s)
    w = s.index_buffer_size // s.num_indices
    v = np.frombuffer(m.g, "u1", s.num_vertices * s.vertex_stride, s.vertex_buffer_offset).reshape(
        -1, s.vertex_stride
    )
    idx = np.concatenate(
        [
            np.frombuffer(
                m.g, "<u%d" % w, z["num_indices"], s.index_buffer_offset + w * z["index_offset"]
            ).astype("i8")
            + z["vertex_offset"]
            for z in x["sections"]
        ]
    )
    unique, inv = np.unique(idx, return_inverse=True)
    v = v[unique]
    a = l[0, 0][0]
    pts = v[:, a : a + 12].copy().view("<f")
    mat = np.array(m.tr[x["transform_index"]]["matrix"]).reshape(4, 4)
    if x["lod_index"] < 0:
        pts = pts @ mat[:3, :3] + mat[3, :3]
    uv = np.zeros((len(v), 2))
    if (4, 0) in l:
        a, n = l[4, 0]
        if n in [4, 8]:
            uv = v[:, a : a + n].copy().view("<f2" if n == 4 else "<f")
    return pts, inv.ravel(), np.nan_to_num(uv).clip(-100, 100)


def emblem():
    from PIL import Image

    b, _, g = read(EMBLEM, "6a3eecfddce28fe8", TEX)
    mask = np.asarray(Image.open(io.BytesIO(b[192:] + g)))[:, :, 3] > 127
    # Scan the in-game insignia into a thin double-sided relief.
    points = []
    tri = []

    def quad(face):
        n = len(points)
        points.extend(face)
        tri.extend(n + i for i in (0, 1, 2, 0, 2, 3))

    def spans(row):
        return np.flatnonzero(np.diff(np.r_[False, row, False])).reshape(-1, 2)

    for y, row in enumerate(mask):
        for l, r in spans(row):
            z = -y
            quad([(l, -4, z - 1), (r, -4, z - 1), (r, -4, z), (l, -4, z)])
            quad([(l, 4, z), (r, 4, z), (r, 4, z - 1), (l, 4, z - 1)])
            quad([(l, -4, z - 1), (l, -4, z), (l, 4, z), (l, 4, z - 1)])
            quad([(r, -4, z - 1), (r, 4, z - 1), (r, 4, z), (r, -4, z)])
        for dy in [-1, 1]:
            neighbor = mask[y + dy] if 0 <= y + dy < len(mask) else np.zeros_like(row)
            for l, r in spans(row & ~neighbor):
                z = -y - int(dy == 1)
                face = [(l, -4, z), (r, -4, z), (r, 4, z), (l, 4, z)]
                quad(face if dy < 0 else face[::-1])
    return np.array(points) / 220, np.array(tri), np.zeros((len(points), 2))


def external_mesh(data):
    n, m = struct.unpack_from("<II", data)
    if n < 3 or m < 3 or m % 3 or len(data) != 8 + 20 * n + 4 * m:
        raise ValueError("外部网格结构或大小无效")
    v = np.frombuffer(data, "<f4", 3 * n, 8).reshape(-1, 3)
    uv = np.frombuffer(data, "<f4", 2 * n, 8 + 12 * n).reshape(-1, 2)
    ix = np.frombuffer(data, "<u4", m, 8 + 20 * n)
    if ix.max() >= n or not np.isfinite(v).all() or not np.isfinite(uv).all():
        raise ValueError("外部网格包含无效数据")
    return v, ix, uv


@functools.lru_cache(12)
def geometry(k, mesh=-1):
    if re.fullmatch("model-[a-f0-9]{32}", k):
        return external_mesh((ROOT / "projects" / (k + ".mesh")).read_bytes())
    if k.startswith("shape-"):
        from solids import solid

        return solid(k[6:])
    if k == EMBLEM:
        return emblem()
    m = Model(read(k))
    if mesh < 0:
        ids = [i for lev, _ in groups(m).values() for level in lev for i in level]
        if not ids:
            raise ValueError("此资产无可用网格")
        mesh = max(ids, key=lambda i: sum(t["num_indices"] for t in m.meshes[i]["sections"]))
    if not 0 <= mesh < len(m.meshes):
        raise ValueError("网格编号超出范围")
    return buf(m, m.meshes[mesh])


def info(k):
    if k == EMBLEM:
        return dict(meshes=[], groups=[], default=-1)
    m = Model(read(k))
    gs = groups(m)
    meshes = []
    G = []
    for j, (levels, footer) in gs.items():
        for lev in levels:
            for i in lev:
                x = m.meshes[i]
                n = sum(t["num_indices"] for t in x["sections"]) // 3
                meshes.append(dict(id=i, group=j, faces=n))
        if all(len(lev) == 1 for lev in levels):
            G.append(
                dict(
                    id=j,
                    mesh=levels[0][0],
                    lod=len(levels),
                    vertexColor=all(
                        any(
                            c["type"] == 5 and c["format_name"] == "rgba_r8g8b8a8"
                            for c in m.streams[m.meshes[i]["stream_index"]].components
                        )
                        for i, in levels
                    ),
                )
            )
    if not meshes:
        raise ValueError("未发现可用网格")
    return dict(meshes=meshes, groups=G, default=max(meshes, key=lambda q: q["faces"])["id"])


def rotation(deg):
    x, y, z = np.radians(deg)
    a, b, c = np.cos([x, y, z])
    d, e, f = np.sin([x, y, z])
    return (
        np.array([[1, 0, 0], [0, a, -d], [0, d, a]])
        @ np.array([[b, 0, e], [0, 1, 0], [-e, 0, b]])
        @ np.array([[c, -f, 0], [f, c, 0], [0, 0, 1]])
    )


def combine(doc, colors=False):
    C = []
    P = []
    U = []
    I = [[], []]
    n = 0
    for obj in doc["parts"]:
        if obj.get("hidden"):
            continue
        v, ix, uv = geometry(obj["key"], obj.get("mesh", -1))
        size = np.array(obj["size"], float)
        if size.shape != (3,) or min(size) <= 0:
            raise ValueError("尺寸必须为正数")
        # A reflected instance has reversed handedness. Match the renderer
        # by reversing winding as well as the local X coordinate.
        if obj.get("mirrorX"):
            size[0] *= -1
            ix = ix.reshape(-1, 3)[:, ::-1].flatten()
        v = (
            (v - (v.max(0) + v.min(0)) / 2) / np.maximum(np.ptp(v, axis=0), 1e-6) * size
        ) @ rotation(obj["rot"]).T + obj["pos"]
        if not np.isfinite(v).all() or np.max(np.abs(v)) > 5000:
            raise ValueError("坐标超出范围")
        if colors:
            tint = obj.get("tint") or "#ffffff"
            if not re.fullmatch("#[0-9a-fA-F]{6}", tint):
                raise ValueError("无效的零件颜色")
            if obj.get("paintRGB"):
                rgb = np.frombuffer(base64.b64decode(obj["paintRGB"], validate=True), "u1").reshape(
                    len(v), 3
                )
                C.append(np.column_stack((rgb, np.full(len(v), 255, "u1"))))
            else:
                C.append(np.tile(np.frombuffer(bytes.fromhex(tint[1:] + "ff"), "u1"), (len(v), 1)))
        P.append(v)
        U.append(uv)
        I[int(bool(obj.get("glow")))].append(ix + n)
        n += len(v)
    if not P:
        raise ValueError("请添加至少一个可见零件")
    result = (
        np.concatenate(P),
        np.concatenate(U),
        [np.concatenate(a) if a else np.array([], int) for a in I],
    )
    return (*result, np.vstack(C)) if colors else result


def normals(v, idx):
    f = idx.reshape(-1, 3)
    a, b, c = v[f].transpose(1, 0, 2)
    q = np.cross(b - a, c - a)
    q /= np.maximum(np.linalg.norm(q, axis=1)[:, None], 1e-10)
    N = np.zeros_like(v)
    for j in range(3):
        np.add.at(N, f[:, j], q)
    N /= np.maximum(np.abs(N).sum(1)[:, None], 1e-10)
    t = N[:, :2]
    t += np.where(t >= 0, -1, 1) * np.maximum(-N[:, 2:], 0)
    x, y = np.rint((t + 1) * 511.5).clip(0, 1023).astype("<u4").T
    return x | (y << 10) | (512 << 20) | (1 << 30)


def bounds(b, o, v, spin):
    lo, hi = v.min(0), v.max(0)
    if spin:
        r = np.linalg.norm(v[:, :2], axis=1).max()
        lo[:2] = -r
        hi[:2] = r
    struct.pack_into("<7f", b, o, *lo, *hi, np.linalg.norm(v, axis=1).max())


def spin_clip(b, period):
    if len(b) != 8216 or b[:12] != b[4108:4120] or u(b, 4) != 8:
        raise ValueError("原版风扇动画结构已变化")
    out = bytearray(b)
    for base in (0, 4108):
        struct.pack_into("<f", out, base + 8, period)
        struct.pack_into("<ff", out, base + 166, 0, 0)
        p = base + 188
        while p < base + 4102:
            flag, ms = struct.unpack_from("<HH", b, p)
            kind = flag >> 14
            bone = (flag >> 4) & 1023
            if kind not in (1, 3) or bone not in (6, 7):
                raise ValueError("风扇关键帧格式已变化")
            struct.pack_into("<H", out, p + 2, round(ms * period / 10))
            if kind == 3 and bone == 7:
                z, w = math.sin(math.pi * ms / 10000), math.cos(math.pi * ms / 10000)
                if abs(z) > abs(w):
                    largest, vals = 2, [w, 0, 0]
                else:
                    largest, vals = 3, [0, 0, z if w >= 0 else -z]
                q = largest + sum(
                    round(512 + t * 512 / 0.75) << (2 + 10 * i) for i, t in enumerate(vals)
                )
                struct.pack_into("<I", out, p + 4, q)
            p += 8 if kind == 3 else 10
    return bytes(out)


def bake(m, group, combo, spin=False, tower=False, doors=False):
    v, uv, (base, light) = combo[:3]
    colors = combo[3] if len(combo) > 3 else None
    b = bytearray(m.b)
    gpu = bytearray(m.g)
    gs = groups(m)
    if group not in gs:
        raise ValueError("目标 LOD 组无效")
    levels, footer = gs[group]
    if any(len(lev) != 1 for lev in levels):
        raise ValueError("请选择单网格 LOD 组")
    if footer:
        bounds(b, footer, v, spin)
    streams = {}
    saved = {}
    for (mi,) in levels:
        x = m.meshes[mi]
        si = x["stream_index"]
        s = m.streams[si]
        l = layout(s)
        if si not in streams:
            streams[si] = (
                bytearray(
                    m.g[s.vertex_buffer_offset : s.vertex_buffer_offset + s.vertex_buffer_size]
                ),
                bytearray(m.g[s.index_buffer_offset : s.index_buffer_offset + s.index_buffer_size]),
            )
        vb, ib = streams[si]
        w = s.index_buffer_size // s.num_indices
        if len(v) > 65536 and w == 2:
            if not u(b, m.h.stream_info_offset + s.offset + 396):
                ib = bytearray(np.frombuffer(ib, "<u2").astype("<u4").tobytes())
                streams[si] = (vb, ib)
                struct.pack_into("<I", b, m.h.stream_info_offset + s.offset + 396, 1)
            w = 4
        if w not in (2, 4):
            raise ValueError("未知索引格式")
        mat = np.array(m.tr[x["transform_index"]]["matrix"]).reshape(4, 4)
        local = v if x["lod_index"] >= 0 else (v - mat[3, :3]) @ np.linalg.inv(mat[:3, :3])
        o = m.h.mesh_info_offset + x["section_offset"]
        bounds(b, o + 8, local, spin)
        if spin:
            p = m.h.bone_info_offset
            p += u(b, p + 4 + 4 * x["lod_index"])
            if u(b, p) != 5 or u(b, p + u(b, p + 8) + 4) != 9:
                raise ValueError("炮艇塔骨架已变化")
            # Bind group zero to fan_top. Its new origin is centered above the tower base.
            r = p + u(b, p + 12)
            for i in range(u(b, r)):
                nslots = u(b, r + 8 + 8 * i)
                slots = r + u(b, r + 4 + 8 * i)
                if nslots == 3 and u(b, slots + 4) == 1:
                    struct.pack_into("<I", b, slots + 4, 0)
                elif nslots != 1:
                    raise ValueError("风扇骨骼映射已变化")
                struct.pack_into("<I", b, slots, 1)
            struct.pack_into("<2f", b, p + u(b, p + 4) + 64 + 48, 0, 0)
        glow = (
            tower and len(x["sections"]) >= 2 and x["sections"][1]["material_slot_id"] == 0x8AD13413
        )
        indices = np.concatenate((base, light))
        key = (si, local.tobytes(), glow)
        if key not in saved:
            z = x["sections"][0]
            off = s.vertex_buffer_offset + s.vertex_stride * z["vertex_offset"]
            verts = np.tile(np.frombuffer(m.g, "u1", s.vertex_stride, off), (len(v), 1))

            def put(attr, arr):
                a, n = l[attr]
                verts[:, a : a + n] = np.ascontiguousarray(arr).view("u1").reshape(len(v), n)

            put((0, 0), local.astype("<f"))
            if (1, 0) in l and l[1, 0][1] == 4:
                put((1, 0), normals(local, indices))
            for (ty, layer), (a, n) in l.items():
                if ty == 4 and n in (4, 8):
                    tex = uv.copy()
                    if tower:
                        tex = np.mod(tex, 1) * 0.84 + 0.08
                        if layer == 2:
                            tex[:, 0] += 1
                        if glow:
                            tex[light] = [[0.7295, 0.1489], [0.6265, 0.2322], [1.7295, 0.1489]][
                                min(layer, 2)
                            ]
                    put((ty, layer), tex.astype("<f2" if n == 4 else "<f"))
                if ty == 6:
                    verts[:, a : a + n] = 0
                if ty == 7:
                    verts[:, a : a + n] = 0
                    fmt = next(
                        c["format_name"]
                        for c in s.components
                        if c["type"] == 7 and c["index"] == layer
                    )
                    if layer == 0:
                        if fmt in ("float", "vec2_float", "vec3_float", "vec4_float"):
                            verts[:, a : a + 4] = [0, 0, 128, 63]
                        elif "half" in fmt or fmt == "float16":
                            verts[:, a : a + 2] = [0, 60]
                        elif n == 4:
                            verts[:, a] = 255
                        else:
                            raise ValueError("此骨骼权重格式尚待支持")
                if ty == 5 and tower:
                    verts[:, a : a + n] = 255
                if (
                    (ty, layer, n) == (5, 0, 4)
                    and colors is not None
                    and any(
                        c["type"] == 5 and c["index"] == 0 and c["format_name"] == "rgba_r8g8b8a8"
                        for c in s.components
                    )
                ):
                    mask = np.any(colors[:, :3] != 255, axis=1)
                    verts[mask, a : a + 3] = colors[mask, :3]
            vo = len(vb) // s.vertex_stride
            ioff = len(ib) // w
            vb.extend(verts.tobytes())
            ib.extend(indices.astype("<u%d" % w).tobytes())
            ib.extend(bytes(w * 3))
            saved[key] = (vo, ioff)
        vo, ioff = saved[key]
        for i, z in enumerate(x["sections"]):
            count = (
                (len(base) if glow else len(indices))
                if i == 0
                else len(light) if i == 1 and glow else 0
            )
            start = ioff + (len(base) if i else 0) if count else ioff + len(indices)
            struct.pack_into(
                "<4I", b, o + u(b, o + 124) + 24 * i + 4, vo, len(v), start, count or 3
            )
    if tower and not doors:
        # Leave both animated door meshes, skin weights and draw counts in place.
        # Each triangle reuses its first index; the empty doorway has no floating lids.
        for (mi,) in gs[2][0]:
            mesh = m.meshes[mi]
            z = mesh["sections"][0]
            s = m.streams[mesh["stream_index"]]
            _, ib = streams[mesh["stream_index"]]
            stride = 4 if u(b, m.h.stream_info_offset + s.offset + 396) else 2
            triangles = np.frombuffer(
                ib, "<u%d" % stride, z["num_indices"], stride * z["index_offset"]
            ).reshape(-1, 3)
            triangles[:, 1:] = triangles[:, :1]
            del triangles
    # Repack GPU streams in original order. Auxiliary sections stay byte-identical.
    gpu = bytearray()
    for si, s in enumerate(m.streams):
        vb, ib = streams.get(
            si,
            (
                m.g[s.vertex_buffer_offset : s.vertex_buffer_offset + s.vertex_buffer_size],
                m.g[s.index_buffer_offset : s.index_buffer_offset + s.index_buffer_size],
            ),
        )
        if len(vb) % s.vertex_stride:
            raise ValueError("顶点流未对齐")
        w = 4 if u(b, m.h.stream_info_offset + s.offset + 396) else 2
        gpu.extend(bytes(-len(gpu) % 16))
        a = len(gpu)
        gpu.extend(vb)
        gpu.extend(bytes(-len(gpu) % 16))
        c = len(gpu)
        gpu.extend(ib)
        p = m.h.stream_info_offset + s.offset
        struct.pack_into("<I", b, p + 352, len(vb) // s.vertex_stride)
        struct.pack_into("<I", b, p + 392, len(ib) // w)
        struct.pack_into("<4I", b, p + 416, a, len(vb), c, len(ib))
    gpu.extend(bytes(-len(gpu) % 16))
    new = Model((bytes(b), m.st, bytes(gpu)))
    for (i,) in levels:
        mesh = new.meshes[i]
        pts, ix, _ = buf(new, mesh)
        if not np.array_equal(ix[: len(base)], base):
            raise ValueError("主网格索引回读错误")
        if spin:
            p = new.h.bone_info_offset
            p += u(b, p + 4 + 4 * mesh["lod_index"])
            r = p + u(b, p + 12)
            for section in mesh["sections"]:
                j = section["group_index"]
                if not (
                    j < u(b, r) and u(b, r + 8 + j * 8) >= 1 and u(b, r + u(b, r + 4 + j * 8)) == 1
                ):
                    raise ValueError("自转骨骼映射错误")
        if len(pts) != len(v) or not np.allclose(pts, v, atol=0.0002):
            raise ValueError("网格回读不一致")
    return new.b, new.st, new.g


def palette(a):
    k = "30c40f5f444b69f0"
    b, s, g = read(k, a, TEX)
    g = bytearray(g)
    if len(g) != 1928:
        raise ValueError("炮艇塔色板已变化")
    lut = np.frombuffer(g, "<f2", 8 * 23 * 4).reshape(8, 23, 4)
    for col in (0, 2, 5, 6, 16):
        for j in range(8):
            rgb = lut[j, col, :3].astype(float)
            if max(rgb) > 0 and min(rgb) >= 0 and max(rgb) <= 1.1:
                lut[j, col, :3] = np.array(
                    ([0.23, 0.32, 0.94], [0.38, 0.18, 0.92], [0.19, 0.62, 1.0], [0.49, 0.37, 0.99])[
                        j % 4
                    ]
                ) * min(1, max(0.35, max(rgb) * 1.6))
    yield k, TEX, (b, s, bytes(g))
    k = "6476dab5fbed129d"
    b, s, g = read(k, a, MAT)
    b = bytearray(b)
    n = u(b, 64)
    t = u(b, 104)
    p = 136 + 12 * n
    for j in range(t):
        ty, c, h, off, step = struct.unpack_from("<5I", b, p + j * 20)
        if ty == 2 and h in [0xC985395A, 0x5A1C6588, 0x80205CCA, 0xA26623EB]:
            q = p + t * 20 + off
            r = struct.unpack_from("<f", b, q)[0]
            struct.pack_into("<3f", b, q, 0.13 * r, 0.64 * r, r)
    yield k, MAT, (bytes(b), s, g)


def build(doc):
    k = doc["target"]
    group = doc["group"]
    tower = k == target and group == 1
    seconds = float(doc.get("seconds", 0)) if tower else 0
    if seconds and not 5 <= seconds <= 60:
        raise ValueError("自转周期范围为 5 至 60 秒")
    combo = combine(doc, True)
    name = str(doc["name"]).strip()[:56]
    if not name:
        raise ValueError("请填写工程名称")
    audio = tower and doc.get("audio")
    color = tower and doc.get("color")
    scoped = audio and doc.get("audioBinding", "intact") == "intact"
    audio_archives = []
    if audio:
        from sound import music, BANK, banks, track_duration
        from tower_audio import (
            GUN,
            CONTROL,
            CONTROL_KEY,
            control_bank,
            sound_anchor,
            lookup_events,
            motion,
        )

        if doc.get("audioBinding", "intact") not in ("intact", "both"):
            raise ValueError("音乐绑定无效")
        if scoped:
            lookup_events()
            duration = track_duration(doc)
        audio_archives = list(GUN + CONTROL if scoped else GUN)
    wreck = None
    if tower and doc.get("wreck"):
        from wreck import apply_wreck, geometry_sets, pink

        wreck = geometry_sets(doc["wreck"])
    text = f"{units[k][0]} • LOD {group} • {len(combo[0])} 顶点"
    if wreck:
        text += " • 歪头残骸"
    if seconds:
        text += f" • {seconds:g} 秒/圈"
    if audio:
        text += (
            (" • v7 · 按曲长低频播放" if scoped else " • 旧版持续循环")
            + " • "
            + doc.get("trackName", "剑马西行")
            + " · "
            + str(doc.get("radius", 50))
            + " m"
        )
    if color:
        text += " • 光能者涂装"
    manifest = {
        "Version": 1,
        "Guid": str(uuid.uuid5(uuid.NAMESPACE_URL, "foundry/" + name + k)),
        "Name": name,
        "Description": text,
        "Options": [{"Name": name, "Description": text, "Include": ["data"]}],
    }
    out = io.BytesIO()
    cache = {}
    count = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=5) as z:
        z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for a in units[k][1] + audio_archives:
            rows = []
            if a in units[k][1]:
                raw = read(k, a)
                sig = tuple(map(hash, raw))
                if sig not in cache:
                    cache[sig] = bake(
                        Model(raw), group, combo, bool(seconds), tower, doc.get("doors", False)
                    )
                    if wreck:
                        cache[sig] = apply_wreck(cache[sig], wreck)
                    if scoped:
                        b, st, g = cache[sig]
                        cache[sig] = (sound_anchor(b), st, g)
                rows.append((k, UNIT, cache[sig]))
                if wreck:
                    rows.append(pink(a))
                if tower:
                    check_launch(
                        a, sound_anchor(raw[0]) if scoped else raw[0], cache[sig][0], combo[0]
                    )
                if seconds or scoped:
                    fan = read(FAN, a, ANIM)[0]
                    if seconds:
                        fan = spin_clip(fan, seconds)
                    rows.extend(
                        motion(a, fan, duration) if scoped else [(FAN, ANIM, (fan, b"", b""))]
                    )
                if color:
                    rows.extend(palette(a))
            if a in audio_archives:
                key, b = (
                    (banks[0][0], music(a, doc)) if a in GUN else (CONTROL_KEY, control_bank(a))
                )
                rows.append((key, BANK, (b, b"", b"")))
            patch = a + ".patch_0"
            pkg = Package(name=patch)
            for key, ty, (b, st, g) in rows:
                pkg.add_entry(
                    TocEntry(
                        file_id=int(key, 16),
                        type_id=ty,
                        toc_data=bytearray(b),
                        gpu_data=bytearray(g),
                        stream_data=bytearray(st),
                    )
                )
                count += 1
            toc, gpu, st = pkg.to_bytes()
            check = Package.parse(toc, gpu, st, name=patch)
            got = {
                (e.file_id, e.type_id): (e.toc_data, e.stream_data, e.gpu_data)
                for e in check.entries
            }
            for key, ty, data in rows:
                if got.get((int(key, 16), ty)) != data:
                    raise ValueError("封包回读失败")
            for suffix, blob in [("", toc), (".gpu_resources", gpu), (".stream", st)]:
                z.writestr("data/" + patch + suffix, blob)
    with zipfile.ZipFile(out) as z:
        if z.testzip():
            raise ValueError("压缩包校验失败")
    return out.getvalue(), count


def check_launch(archive, original, modified, points):
    def require(ok, what):
        if not ok:
            raise ValueError("出机兼容检查失败 · " + what)

    shift = len(modified) - len(original)
    expected = bytearray(original[:128])
    for at in [96, 112]:
        struct.pack_into("<I", expected, at, u(original, at) + shift)
    require(shift in (0, 336) and expected == modified[:128], "Unit 头")
    h = UnitHeader.parse(original)
    require(
        original[h.transform_info_offset : h.bone_info_offset]
        == modified[h.transform_info_offset : h.bone_info_offset],
        "骨骼树或挂点",
    )
    p = h.bone_info_offset
    require(
        original[p + u(original, p + 4 + 6 * 4) : h.stream_info_offset]
        == modified[p + u(original, p + 4 + 6 * 4) : h.stream_info_offset],
        "舱门骨骼映射",
    )
    p = h.mesh_info_offset
    require(
        original[p + u(original, p + 4 + 20 * 4) :] == modified[p + u(modified, p + 4 + 20 * 4) :],
        "舱门网格声明",
    )
    bones = read(target, archive, gd.murmur64(b"bones"))[0]
    names = bones[8 + 4 * u(bones, 0) + 8 * u(bones, 4) :].split(b"\0")
    require(
        names[3:8] == [b"door_1", b"door_2", b"spawn_gunship", b"fan_bottom", b"fan_top"],
        "骨骼名称",
    )
    sm = read(target, archive, gd.murmur64(b"state_machine"))[0]
    require(u(sm, 4) == 2 and u(sm, 28) == 1, "动画层数量")
    mask = u(sm, 32)
    require(
        struct.unpack_from("<8f", sm, mask + u(sm, mask + 4) + 4) == (0, 0, 0, 0, 0, 0, 1, 1),
        "风扇遮罩影响出机骨骼",
    )
    for layer, clips in enumerate(
        [["65cb77987cdf950d", "35a8c756c38d3401", "65cb77987cdf950d", "65cb77987cdf950d"], [FAN]]
    ):
        p = u(sm, 8)
        p += u(sm, p + 4 + 4 * layer)
        require(u(sm, p + 8) == len(clips), "动作状态数量")
        for j, k in enumerate(clips):
            o = p + u(sm, p + 12 + j * 4)
            require(struct.unpack_from("<Q", sm, o + u(sm, o + 16))[0] == int(k, 16), "动作引用")
            require(u(sm, o + 108) == (0 if layer else 0xFFFFFFFF), "动作遮罩")
    for k in ["65cb77987cdf950d", "35a8c756c38d3401", FAN]:
        c = read(k, archive, ANIM)[0]
        require(
            u(c, 4) == 8 and abs(struct.unpack_from("<f", c, 130)[0] - 42.71019) < 0.001,
            "出机点高度",
        )
