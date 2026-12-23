"""Read-only base colour preview. No native shaders are executed."""

from engine import ROOT, MAT, TEX, gd, read, table, units, Model, geometry, u
import numpy as np
import base64, json, io, struct, functools
from PIL import Image


@functools.lru_cache(1)
def index():
    return json.loads((ROOT / "web/material-index.json").read_bytes())


def resource(id, ty, archive):
    key = "%016x" % id
    a = archive if (id, ty) in table(archive) else index()[key]
    return read(key, a, ty)


names = "albedo albedo_iridescence albedo_emissive albedo_roughness albedo_opacity albedo_alpha albedo_metallic albedo_metalness albedo_specular albedo_color albedo_ao albedo_tint albedo_wear albedo_map diffuse diffuse_map base_color color_map material_lut".split()
hashes = {gd.murmur64(n.encode()) >> 32: n for n in names}


# The industrial atlas (battery, barrels, tower) packs base colour
# in this BC7 slot. The paired 1d57dcf3 is a normal map.
hashes[0x848BA63B] = "industrial_base"
names.append("industrial_base")


def extract(mid, a):
    b = resource(mid, MAT, a)[0]
    n = u(b, 64)
    if n > 128 or len(b) < 136 + 12 * n:
        raise ValueError("材质表无效")
    slots = {
        hashes.get(u(b, 136 + j * 4)): struct.unpack_from("<Q", b, 136 + 4 * n + 8 * j)[0]
        for j in range(n)
    }
    for name in names:
        if name not in slots:
            continue
        try:
            h, s, g = resource(slots[name], TEX, a)
            pos = h.index(b"DDS ")
            header = h[pos : pos + 148]
            raw = s or g or h[pos + 148 :]
            w, height, fmt = u(header, 16), u(header, 12), u(header, 128)
            if name == "material_lut":
                if 1 <= w <= 256 and height <= 128 and fmt in (10, 28, 29):
                    colors = np.frombuffer(
                        raw, "<f2" if fmt == 10 else "u1", height * w * 4
                    ).reshape(height, w, 4)[:, 0, :3]
                    if fmt != 10:
                        colors = colors / 255
                    return dict(
                        kind=name,
                        colors=[
                            "#" + row.tobytes().hex()
                            for row in np.rint(np.clip(colors, 0, 1) * 255).astype("u1")
                        ],
                    )
                continue
            if w * height > 4096**2 or u(header, 140) != 1:
                continue
            im = Image.open(io.BytesIO(header + raw)).convert("RGB")
            im.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            im.save(out, "JPEG", quality=94, subsampling=0)
            # Derive reference swatches when the shader has no explicit LUT.
            sample = im.copy()
            sample.thumbnail((128, 128))
            swatches = sample.quantize(colors=10).convert("RGB").getcolors()
            colors = [
                "#%02x%02x%02x" % rgb
                for count, rgb in sorted(swatches, reverse=True)
                if max(rgb) > 12
            ][:6]
            return dict(
                kind=name,
                colors=colors,
                src="data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode(),
            )
        except (KeyError, ValueError, OSError, NotImplementedError, struct.error):
            continue
    return {}


@functools.lru_cache(5)
def native(k, i):
    if k not in units:
        raise ValueError("请选择游戏资产")
    m = Model(read(k))
    a = units[k][1][0]
    if i < 0 or i >= len(m.meshes):
        raise ValueError("请选择原始网格")
    x = m.meshes[i]
    uv = geometry(k, i)[2]
    slots = {z["slot_id"]: int(z["material_id"]) for z in m.mats}
    materials = {}
    groups = []
    for z in x["sections"]:
        mid = slots.get(z["material_slot_id"])
        key = str(mid)
        if key not in materials:
            try:
                materials[key] = extract(mid, a) if mid else {}
            except (KeyError, ValueError, OSError, struct.error):
                materials[key] = {}
        groups.append([key, z["num_indices"]])
    return dict(
        groups=groups, materials=materials, uv=base64.b64encode(uv.astype("<f4").tobytes()).decode()
    )
