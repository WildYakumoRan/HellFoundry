import base64
from engine import Model, read, gd, u, layout, np, struct


def regions(k, i):
    m = Model(read(k))
    x = m.meshes[i]
    s = m.streams[x["stream_index"]]
    l = layout(s)
    names = {}
    try:
        raw = read(k, ty=gd.murmur64(b"bones"))[0]
        names = {
            gd.murmur64(n) >> 32: n.decode("utf8", "replace")
            for n in raw[8 + 4 * u(raw, 0) + 8 * u(raw, 4) :].split(b"\0")
            if n
        }
    except KeyError:
        pass
    b = m.b
    p = m.h.bone_info_offset
    skin = p and x["lod_index"] >= 0 and (6, 0) in l and (7, 0) in l
    if skin:
        p += u(b, p + 4 + 4 * x["lod_index"])
        q = p + u(b, p + 8)
        r = p + u(b, p + 12)
    verts = np.frombuffer(
        m.g, "u1", s.num_vertices * s.vertex_stride, s.vertex_buffer_offset
    ).reshape(-1, s.vertex_stride)
    idx = np.full(len(verts), -1, int)
    labels = []
    for j, z in enumerate(x["sections"]):
        ids = (
            np.unique(
                np.frombuffer(
                    m.g,
                    "<u%d" % (s.index_buffer_size // s.num_indices),
                    z["num_indices"],
                    s.index_buffer_offset
                    + z["index_offset"] * (s.index_buffer_size // s.num_indices),
                ).astype(int)
            )
            + z["vertex_offset"]
        )
        g = z["group_index"]
        if not skin or g >= u(b, r):
            idx[ids] = len(labels)
            labels.append("Section " + str(j + 1))
            continue
        a, n = l[6, 0]
        bones = verts[ids, a : a + n]
        a, n = l[7, 0]
        raw = verts[ids, a : a + n].copy()
        fmt = next(c["format_name"] for c in s.components if c["type"] == 7 and not c["index"])
        if fmt == "vec4_1010102":
            w = (raw.view("<u4") >> np.array([0, 10, 20])) & 1023
            w = np.column_stack((w, 1023 - w.sum(1).astype(int)))
        elif "half" in fmt:
            w = raw.view("<f2")
        elif "float" in fmt:
            w = raw.view("<f")
        else:
            w = raw
        local = bones[np.arange(len(ids)), w.argmax(1)]
        for h in np.unique(local):
            if h >= u(b, r + 8 + 8 * g):
                raise ValueError("未知骨骼索引")
            slot = u(b, r + u(b, r + 4 + 8 * g) + 4 * int(h))
            node = u(b, q + 4 * slot)
            name = names.get(int(m.tr[node]["name_hash"]), "节点 " + str(node))
            if name not in labels:
                labels.append(name)
            idx[ids[local == h]] = labels.index(name)
    return dict(labels=labels, data=base64.b64encode(idx[idx >= 0].astype("<u2")).decode())
