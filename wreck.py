"""Gunship tower's unskinned rubble and its three shadow LODs."""

import copy
from engine import *

RUBBLE_LUT = "690770b9647a943e"
BODY, LIGHT, TONGUE = 0x8845C6AF, 0x8AD13413, 0x731BBCBD


def pose(parts):
    from scipy.spatial.transform import Rotation

    out = []
    angle = 37
    R = rotation([0, angle, 0])

    def tilt(p):
        off = R @ (np.array(p["pos"]) - [0, 0, 27])
        p["pos"] = (off + [6.2, 0, 17.6]).round(5).tolist()
        p["rot"] = (
            Rotation.from_matrix(R @ rotation(p["rot"]))
            .as_euler("XYZ", degrees=True)
            .round(5)
            .tolist()
        )
        out.append(p)

    for p in copy.deepcopy(parts):
        n = p["name"]
        if "耳轴" in n or "面甲" in n or "箭" in n or "羽根" in n:
            if "箭" in n or "羽根" in n:
                p["glow"] = False
            tilt(p)
        elif n not in ("颈部转轴", "领环", "底座光带"):
            if "肩灯带" in n:
                continue
            p["size"][2] *= (
                0.68 if n not in ["前胸 · 光能者徽记", "后胸 · 光能者徽记", "徽章底托"] else 1
            )
            if "胸 ·" in n or "底托" in n:
                p["size"][0] *= 0.7
                p["size"][1 if "底托" in n else 2] *= 0.7
                p["pos"][0] -= 2.5
            p["pos"][2] = p["pos"][2] * 0.65 - 0.7
            if "肩" in n:
                p["rot"][1] += 15 if n.startswith("右") else -16
            p["glow"] = False
            out.append(p)
    barrel = "be018c9bab248d20"
    crate = "410642dc8640bd28"
    for face in [-1, 1]:

        def detail(label, x, z, depth, size, r, kind="light", key=crate, mesh=5):
            tilt(
                dict(
                    name=("正面" if face < 0 else "背面") + " · " + label,
                    key=key,
                    mesh=mesh,
                    pos=[x, face * depth, 27 + z],
                    rot=r,
                    size=size,
                    glow=kind == "light",
                    tongue=kind == "tongue",
                )
            )

        for side in [-1, 1]:
            for slash in [-1, 1]:
                detail(
                    ("左" if side < 0 else "右") + "眼 ×",
                    side * 3.1,
                    2.15,
                    6.12,
                    [5.4, 0.94, 1.12],
                    [0, slash * 45 - 29, 0],
                )
        detail("嘴角", -0.05, -2.35, 6.14, [8, 0.78, 0.74], [0, -3, 0])
        detail("舌根", 1.06, -3.82, 6.74, [3.32, 1.45, 3.6], [0, -14, 0], "tongue")
        detail("舌尖", 1.67, -5.55, 7.26, [3.45, 3.2, 1.28], [90, 0, 14], "tongue", barrel, 6)
        detail("舌缝", 1.32, -4.36, 7.91, [0.19, 0.19, 2.52], [0, -14, 0], "body")
    return out


def pink(a):
    b, s, g = read(RUBBLE_LUT, a, TEX)
    g = bytearray(g)
    if len(g) != 1928:
        raise ValueError("残骸材质表已变化")
    lut = np.frombuffer(g, "<f2", 8 * 23 * 4).reshape(8, 23, 4)
    for j in range(8):
        for col in (0, 2, 5, 6, 16):
            if np.max(lut[j, col, :3]) > 0:
                lut[j, col, :3] = (0.96, 0.085 + 0.012 * j, 0.218)
    return RUBBLE_LUT, TEX, (b, s, bytes(g))


def geometry_sets(parts):
    pieces = []
    uvs = []
    colors = []
    ids = []
    n = 0
    for mat in range(3):
        group = [
            q
            for q in parts
            if not q.get("hidden") and (2 if q.get("tongue") else int(q.get("glow", False))) == mat
        ]
        if not group:
            ids.append(np.array([], dtype=int))
            continue
        v, t, ix, c = combine({"parts": group}, True)
        colors.append(c)
        ids.append(np.concatenate(ix) + n)
        pieces.append(v)
        uvs.append(t)
        n += len(v)
    if not n:
        raise ValueError("残骸需要至少一个可见零件")
    return np.vstack(pieces), np.vstack(uvs), ids, np.vstack(colors)


def apply_wreck(raw, combo):
    m = Model(raw)
    b = bytearray(m.b)
    h = m.h
    v, uv, ids, colors = combo
    ix = np.concatenate(ids)
    # Static rubble and static shadow are separate from the animated tower.
    start = h.mesh_info_offset
    if [len(m.meshes[i]["sections"]) for i in range(8, 14)] != [1] * 6:
        raise ValueError("残骸分组已变化")
    levels, footer = groups(m)[0]
    bounds(b, footer, v, False)
    lop = h.lod_group_list_offset
    shadow = lop + u(b, lop + 4 + 3 * 4)
    if u(b, shadow + 16) != 3:
        raise ValueError("阴影层级变化")
    bounds(b, shadow + u(b, shadow + 32), v, False)
    gpu = bytearray()
    slots = {}
    for si, s in enumerate(m.streams):
        vb = bytearray(m.g[s.vertex_buffer_offset : s.vertex_buffer_offset + s.vertex_buffer_size])
        ib = bytearray(m.g[s.index_buffer_offset : s.index_buffer_offset + s.index_buffer_size])
        stride = s.index_buffer_size // s.num_indices
        if si in [0, 1]:
            if len(v) > 65536:
                stride = 4
                ib = bytearray(np.frombuffer(ib, "<u2").astype("<u4").tobytes())
                struct.pack_into("<I", b, h.stream_info_offset + s.offset + 396, 1)
            if s.index_buffer_size != s.num_indices * 2:
                raise ValueError("索引格式变化")
            l = layout(s)
            vv = np.zeros((len(v), s.vertex_stride), "u1")

            def put(k, val):
                j, w = l[k]
                vv[:, j : j + w] = np.ascontiguousarray(val).view("u1").reshape(len(v), w)

            put((0, 0), v.astype("<f"))
            put((1, 0), normals(v, ix))
            put((5, 0), colors)
            if si == 0:
                for layer in range(3):
                    q = np.mod(uv, 1) * 0.84 + 0.08
                    if layer == 2:
                        q[:, 0] += 1
                    q[ids[1]] = [[0.7295, 0.1489], [0.6265, 0.2322], [1.7295, 0.1489]][layer]
                    put((4, layer), q.astype("<f2"))
            slots[si] = (s.num_vertices, s.num_indices)
            vb.extend(vv.tobytes())
            ib.extend(ix.astype("<u%d" % stride).tobytes())
            ib.extend(bytes(3 * stride))
        gpu.extend(bytes(-len(gpu) % 16))
        vo = len(gpu)
        gpu.extend(vb)
        gpu.extend(bytes(-len(gpu) % 16))
        io = len(gpu)
        gpu.extend(ib)
        off = h.stream_info_offset + s.offset
        struct.pack_into("<I", b, off + 352, len(vb) // s.vertex_stride)
        struct.pack_into("<I", b, off + 392, len(ib) // stride)
        struct.pack_into("<4I", b, off + 416, vo, len(vb), io, len(ib))
    gpu.extend(bytes(-len(gpu) % 16))
    for mi in (0, 1, 2):
        x = m.meshes[mi]
        q = start + x["section_offset"]
        bounds(b, q + 8, v, False)
        if x["stream_index"] != 1:
            raise ValueError("阴影顶点流变化")
        struct.pack_into("<4I", b, q + u(b, q + 124) + 4, slots[1][0], len(v), slots[1][1], len(ix))
    # All six rubble meshes share the same vertices and three native material slots.
    first = start + m.meshes[8]["section_offset"]
    last = start + m.meshes[14]["section_offset"]
    blob = bytearray()
    vo, io = slots[0]
    for mi in range(8, 14):
        x = m.meshes[mi]
        o = start + x["section_offset"]
        struct.pack_into("<I", b, start + 4 + 4 * mi, first + len(blob) - start)
        hdr = b[o : o + 128]
        bounds(hdr, 8, v, False)
        struct.pack_into("<IIQII", hdr, 104, 3, 128, 0, 3, 140)
        blob += hdr + struct.pack("<III", BODY, LIGHT, TONGUE)
        cursor = io
        for j, sub in enumerate(ids):
            blob += struct.pack(
                "<6I", j, vo, len(v), cursor if len(sub) else io + len(ix), len(sub) or 3, j
            )
            cursor += len(sub)
    shift = len(blob) - (last - first)
    if shift != 336:
        raise ValueError("残骸网格长度异常")
    b[first:last] = blob
    for mi in range(14, len(m.meshes)):
        q = start + 4 + 4 * mi
        struct.pack_into("<I", b, q, u(b, q) + shift)
    for q in (96, 112):
        struct.pack_into("<I", b, q, u(b, q) + shift)
    out = (bytes(b), m.st, bytes(gpu))
    new = Model(out)
    for i in range(8, 14):
        xyz, indices, _ = buf(new, new.meshes[i])
        if len(xyz) != len(v) or not np.allclose(v, xyz, atol=0.0002):
            raise ValueError("残骸回读失败")
    return out
