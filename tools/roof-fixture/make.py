"""Makes the small made-up laser scan the roof engine's tests read (real LAZ files, invented house).

Run: pip install laspy lazrs numpy && python tools/roof-fixture/make.py
The house is an 18 m x 11 m, 6/12 gable turned 17 degrees, with trees beside it and a second,
smaller hip roof 38 m away. Heights are stored in feet and roofs aren't marked, as in many real surveys.
"""
import json, math, pathlib, shutil
import laspy, numpy as np

OUT = pathlib.Path(__file__).parents[2] / "packages/roof/test/fixtures/ept"
LON, LAT, GROUND = -86.7844, 36.1659, 150.0  # Tennessee State Capitol grounds
rng = np.random.default_rng(7)
A, E2 = 6378137.0, 0.00669437999014
lat = math.radians(LAT)
north = A * (1 - E2) / (1 - E2 * math.sin(lat) ** 2) ** 1.5 / A * math.cos(lat)
east = 1 / math.sqrt(1 - E2 * math.sin(lat) ** 2) * math.cos(lat)
mx, my = A * math.radians(LON), A * math.log(math.tan(math.pi / 4 + lat / 2))


def roof(x, y, cx, cy, L, W, rise, deg, hip):
    t = math.radians(deg)
    u = (x - cx) * math.cos(t) + (y - cy) * math.sin(t) + L / 2
    v = -(x - cx) * math.sin(t) + (y - cy) * math.cos(t) + W / 2
    inside = (u >= 0) & (u <= L) & (v >= 0) & (v <= W)
    d = np.minimum(v, W - v)
    if hip:
        d = np.minimum(d, np.minimum(u, L - u))
    return np.where(inside, 3 + rise / 12 * d, np.nan)


R, DENSITY = 55, 8
n = int((2 * R) ** 2 * DENSITY)
x, y = rng.uniform(-R, R, n), rng.uniform(-R, R, n)
ground = GROUND + 0.02 * x
house = roof(x, y, 6, -4, 18, 11, 6, 17, False)
second = roof(x, y, -32, 20, 9, 7, 5, 40, True)
up = np.where(np.isnan(house), second, house)
z = np.where(np.isnan(up), ground, GROUND + up)
cls = np.where(np.isnan(up), 2, 1)
ret, rets = np.ones(n, int), np.ones(n, int)
x, y, z, cls, ret, rets = [list(a) for a in (x, y, z, cls, ret, rets)]
for tx, ty, r, h in [(-8, 8, 3.5, 8), (22, 8, 3, 7), (-20, -20, 4, 10)]:
    m = 900
    d = rng.normal(size=(m, 3))
    d = d / np.linalg.norm(d, axis=1)[:, None] * r * rng.uniform(0.4, 1, m)[:, None] ** (1 / 3)
    x += list(tx + d[:, 0]); y += list(ty + d[:, 1]); z += list(GROUND + h + d[:, 2])
    k = rng.integers(1, 3, m)
    cls += [1] * m; ret += list(k); rets += [2] * m
x, y, z = (np.array(a) for a in (x, y, z))
z = z + rng.normal(0, 0.03, len(z))
X, Y, Z = mx + x / east, my + y / north, z / 0.3048
cls, ret, rets = (np.array(a) for a in (cls, ret, rets))

half = 2048.0
b0 = np.array([mx - 1500, my - 1400, 0])
cube = [*b0, *(b0 + 2 * half)]
shutil.rmtree(OUT, ignore_errors=True)
(OUT / "ept-data").mkdir(parents=True)
(OUT / "ept-hierarchy").mkdir()
# Three levels, the deepest on its own hierarchy page, like a large real survey.
level = rng.choice([0, 1, 2], len(X), p=[0.1, 0.3, 0.6])
trees = {"0-0-0-0": {}, "page": {}}
gps = 1.2e9  # seconds since 1980, January 2018
page = None
for lv in range(3):
    s = 2 * half / 2**lv
    k = np.floor((np.stack([X, Y, Z], 1) - b0) / s).astype(int)
    for key in np.unique(k[level == lv], axis=0):
        pick = (level == lv) & (k == key).all(1)
        name = "-".join(map(str, [lv, *key]))
        h = laspy.LasHeader(point_format=6, version="1.4")
        h.scales = [0.01, 0.01, 0.01]
        h.offsets = [round(mx), round(my), 0]
        las = laspy.LasData(h)
        las.x, las.y, las.z = X[pick], Y[pick], Z[pick]
        las.classification = cls[pick].astype("u1")
        las.return_number, las.number_of_returns = ret[pick], rets[pick]
        las.gps_time = np.full(pick.sum(), gps - 1e9)
        las.write(OUT / "ept-data" / f"{name}.laz")
        if lv == 2:
            trees["page"][name] = int(pick.sum())
            parent = "-".join(map(str, [1, *(key // 2)]))
            (OUT / "ept-hierarchy" / f"{name}.json").write_text(json.dumps({name: int(pick.sum())}))
            trees["0-0-0-0"][name] = -1
        else:
            trees["0-0-0-0"][name] = int(pick.sum())
# A far-off piece that must not be downloaded (its file doesn't exist).
trees["0-0-0-0"]["1-1-1-0"] = trees["0-0-0-0"].get("1-1-1-0", 999)
(OUT / "ept-hierarchy/0-0-0-0.json").write_text(json.dumps(trees["0-0-0-0"]))
(OUT / "ept.json").write_text(json.dumps({"bounds": [float(v) for v in cube], "dataType": "laszip"}))
print(sum(f.stat().st_size for f in OUT.rglob("*") if f.is_file()) / 1e3, "KB", trees["0-0-0-0"])
