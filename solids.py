"""Unit solids in game coordinates. Each polygon owns its hard edges."""

import math
import numpy as np


def solid(kind):
    points = []
    indices = []
    uv = []

    def face(*vs):
        n = len(points)
        points.extend(vs)
        for i in range(1, len(vs) - 1):
            indices.extend((n, n + i, n + i + 1))
        axes = np.argsort(np.ptp(vs, axis=0))[-2:]
        uv.extend(np.asarray(vs)[:, axes] + 0.5)

    def prism(poly):
        # Counter-clockwise X/Z outline, facing -Y. The first point lies in the polygon kernel.
        front = [(x, -0.5, z) for x, z in poly]
        back = [(x, 0.5, z) for x, z in poly]
        face(*front)
        face(back[0], *back[:0:-1])
        for i in range(len(poly)):
            face(front[i - 1], back[i - 1], back[i], front[i])

    if kind == "box":
        prism([(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)])
    elif kind == "tip":
        prism([(-0.5, -0.5), (0.5, 0), (-0.5, 0.5)])
    elif kind == "arrow":
        poly = [
            (-0.5, -0.16),
            (0.05, -0.16),
            (0.05, -0.5),
            (0.5, 0),
            (0.05, 0.5),
            (0.05, 0.16),
            (-0.5, 0.16),
        ]
        for tri in [(0, 1, 5), (0, 5, 6), (1, 2, 3), (1, 3, 5), (5, 3, 4)]:
            face(*[(poly[i][0], -0.5, poly[i][1]) for i in tri])
            face(*[(poly[i][0], 0.5, poly[i][1]) for i in reversed(tri)])
        for i, (x, z) in enumerate(poly):
            a, b = poly[i - 1]
            face((a, -0.5, b), (a, 0.5, b), (x, 0.5, z), (x, -0.5, z))
    elif kind in ("cylinder", "cone", "pyramid", "sphere", "ring"):
        n = 4 if kind == "pyramid" else 32

        def point(i, r, z):
            t = math.tau * (i / n + (0.125 if n == 4 else 0))
            return (r * math.cos(t), r * math.sin(t), z)

        if kind == "sphere":
            profile = [
                (0.5 * math.sin(math.pi * i / 16), -0.5 * math.cos(math.pi * i / 16))
                for i in range(17)
            ]
        elif kind == "ring":
            profile = [(0.32, -0.5), (0.5, -0.5), (0.5, 0.5), (0.32, 0.5), (0.32, -0.5)]
        else:
            profile = (
                [(0, -0.5), (0.5, -0.5)] + ([(0.5, 0.5)] if kind == "cylinder" else []) + [(0, 0.5)]
            )
        for (r, z), (s, w) in zip(profile, profile[1:]):
            for i in range(n):
                vs = [point(i, r, z), point(i + 1, r, z), point(i + 1, s, w), point(i, s, w)]
                if r < 1e-8:
                    vs.pop(1)
                if s < 1e-8:
                    vs.pop()
                face(*vs)
    else:
        raise ValueError("未知几何体")
    return np.array(points, "f"), np.array(indices, "i"), np.array(uv, "f")
