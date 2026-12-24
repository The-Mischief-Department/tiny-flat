#!/usr/bin/env python3
"""Generate the invented "Sample Apartment" used by the viewer: spec JSON, default layout, presets and a 3D model (GLB).

Pure standard library (no Blender, no PDF). Run from the repository root:

    python3 scripts/make_sample_apartment.py            # writes spec/*.json, web/public/*.json and web/public/apartment.glb
    python3 scripts/make_sample_apartment.py --ceiling 120

Edit the ROOMS / WALLS / WINDOWS / DOORS / FIXTURES tables below to design your own apartment, re-run, and reload the viewer.
Coordinates are inches in plan space: origin = outer south-west corner, +x east, +y north, z up.
"""
import argparse, json, math, os, shutil, struct, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, D = 360.0, 300.0                  # outer extent (30 ft x 25 ft)
EXT, INT = 6.0, 4.0                  # exterior / interior wall thickness
DOOR_H, SILL, HEAD = 80.0, 30.0, 84.0

# ---------------------------------------------------------------- the design (all numbers are round, invented values)
ROOMS = [  # id, name, rect [x0, y0, x1, y1]
    ("LIVING",  "Living / Dining", [6, 6, 212, 172]),
    ("KITCHEN", "Kitchen",         [216, 6, 354, 100]),
    ("FOYER",   "Entry",           [212, 104, 354, 172]),
    ("BED1",    "Bedroom #1",      [6, 176, 150, 294]),
    ("BATH",    "Bathroom",        [154, 176, 234, 250]),
    ("CL1",     "Closet",          [154, 254, 234, 294]),
    ("BED2",    "Bedroom #2",      [238, 176, 354, 294]),
]
WINDOWS = [  # id, side, rect, mullion positions along the window
    ("W_LIV_S",  "south", [60, 0, 160, 6],     [93, 127]),
    ("W_KIT_S",  "south", [240, 0, 320, 6],    [280]),
    ("W_LIV_W",  "west",  [0, 40, 6, 120],     [80]),
    ("W_BED1_W", "west",  [0, 200, 6, 270],    [235]),
    ("W_BED1_N", "north", [40, 294, 110, 300], [75]),
    ("W_BED2_N", "north", [260, 294, 330, 300], [295]),
    ("W_BED2_E", "east",  [354, 210, 360, 260], [235]),
]
DOORS = [  # id, name, axis of the wall, hinge, closed end, open end, opening rect
    ("D_ENTRY", "Entry door",     "y", [357, 146], [357, 110], [321, 146], [354, 110, 360, 146]),
    ("D_BED1",  "Bedroom #1 door", "x", [136, 174], [100, 174], [136, 210], [100, 172, 136, 176]),
    ("D_BED2",  "Bedroom #2 door", "x", [326, 174], [290, 174], [326, 210], [290, 172, 326, 176]),
]
OPENINGS = [  # doorways with no door drawn
    ("O_BATH", "Bathroom doorway",   [[176, 174], [212, 174]], 36),
    ("O_CL1",  "Closet opening",     [[170, 252], [206, 252]], 36),
    ("O_KIT",  "Kitchen pass-through", [[214, 30], [214, 90]], 60),
]
COLUMNS = [("COL_A", [26, 27], 9.0), ("COL_B", [190, 27], 9.0)]
FIXTURES = [  # id, kind, room, rect, height, note
    ("K_BASE_W", "kitchen_base", "KITCHEN", [220, 76, 260, 100], 36, "base cabinet"),
    ("K_RANGE",  "range",        "KITCHEN", [260, 76, 290, 100], 36, "range"),
    ("K_SINK",   "sink",         "KITCHEN", [290, 76, 326, 100], 36, "sink base"),
    ("K_DW",     "dishwasher",   "KITCHEN", [326, 76, 350, 100], 36, "dishwasher"),
    ("K_REF",    "refrigerator", "KITCHEN", [322, 10, 350, 38],  70, "refrigerator"),
    ("B_TUB",    "bathtub",      "BATH",    [158, 190, 188, 248], 18, "tub"),
    ("B_WC",     "toilet",       "BATH",    [210, 200, 230, 220], 30, "toilet"),
    ("B_VAN",    "vanity",       "BATH",    [192, 230, 230, 248], 34, "vanity"),
    ("CL_1",     "closet_shelf", "CL1",     [158, 288, 230, 294], 72, "closet shelf"),
]
# interior wall runs: (axis, fixed0, fixed1, from, to, gaps)
H1_GAPS = [(100, 136), (176, 212), (290, 326)]
INTERIOR = [
    ("h", 172, 176, 6, 354, H1_GAPS),
    ("v", 150, 154, 176, 294, []),
    ("v", 234, 238, 176, 294, []),
    ("h", 250, 254, 154, 234, [(170, 206)]),
    ("v", 212, 216, 6, 100, [(30, 90)]),
    ("h", 100, 104, 212, 354, []),
]
# (catalog id, x, y, rot) -- default furniture; every piece is checked for collisions below
LAYOUT = [
    ("bed_full", 88, 256, 0), ("nightstand", 126, 285.5, 0), ("desk_48", 18.6, 222, 90), ("chair_desk", 44, 222, 270),
    ("dresser", 60, 185.5, 180),
    ("sofa_3", 110, 153.5, 0), ("table_coffee", 110, 110, 0), ("armchair", 40, 120, 0), ("tv_stand", 110, 14.5, 180),
    ("shelf_tall", 12.5, 150, 90), ("table_dining", 170, 60, 0), ("chair_dining", 155, 89, 0), ("chair_dining", 185, 89, 0),
    ("table_side", 300, 160, 0),
    ("bed_queen", 313.5, 245, 270), ("nightstand", 340, 285.5, 0), ("wardrobe", 250.5, 270, 90), ("desk_48", 263, 188.5, 180),
    ("chair_desk", 260, 214, 180),
]
PRESETS = {  # alternative arrangements for Bedroom #1 (zone below)
    "zone": [6, 172, 154, 300],
    "presets": [
        ("north", "A \u00b7 Headboard on the north wall", "Bed under the north window, desk on the west wall.",
         [("bed_full", 88, 256, 0), ("nightstand", 126, 285.5, 0), ("desk_48", 18.6, 222, 90), ("chair_desk", 44, 222, 270), ("dresser", 60, 185.5, 180)]),
        ("west", "B \u00b7 Headboard on the west wall", "Bed along the west wall, desk under the north window.",
         [("bed_full", 44, 230, 90), ("nightstand", 14.5, 270, 90), ("desk_48", 80, 281.5, 0), ("chair_desk", 96, 256, 180)]),
        ("compact", "C \u00b7 Compact", "Twin bed on the north wall, shelf and chair by the window.",
         [("bed_twin", 26, 256, 0), ("nightstand", 58, 285.5, 0), ("shelf_tall", 100, 287.5, 0), ("chair_desk", 100, 240, 90)]),
    ],
}

# ---------------------------------------------------------------- helpers
def r2(v): return round(float(v), 2)
def rect(x0, y0, x1, y1): return [r2(min(x0, x1)), r2(min(y0, y1)), r2(max(x0, x1)), r2(max(y0, y1))]

def split(lo, hi, gaps):
    """Segments of [lo, hi] not covered by the gaps."""
    segs, cur = [], lo
    for a, b in sorted(gaps):
        if a > cur: segs.append((cur, a))
        cur = max(cur, b)
    if cur < hi: segs.append((cur, hi))
    return segs

def build_walls():
    walls = []
    def add(cat, r): walls.append({"id": f"W{len(walls):03d}", "category": cat, "rect": rect(*r)})
    win = lambda side: [(w[2][0], w[2][2]) if side in ("south", "north") else (w[2][1], w[2][3]) for w in WINDOWS if w[1] == side]
    for a, b in split(0, W, win("south")): add("exterior", [a, 0, b, EXT])
    for a, b in split(0, W, win("north")): add("exterior", [a, D - EXT, b, D])
    for a, b in split(EXT, D - EXT, win("west")): add("exterior", [0, a, EXT, b])
    east = win("east") + [(110, 146)]            # the entry door is in the east wall
    for a, b in split(EXT, D - EXT, east): add("exterior", [W - EXT, a, W, b])
    for axis, f0, f1, lo, hi, gaps in INTERIOR:
        for a, b in split(lo, hi, gaps):
            add("interior", [a, f0, b, f1] if axis == "h" else [f0, a, f1, b])
    return walls

def room_area(r): return r2((r[2] - r[0]) * (r[3] - r[1]) / 144)

def build_spec(ceiling):
    walls = build_walls()
    spec = {
        "meta": {"source": "Invented sample apartment (scripts/make_sample_apartment.py)", "units": "inches",
                 "origin": "outer south-west corner; +x = plan right (east), +y = plan up (north)",
                 "extent_in": [W, D], "ceiling_height_in": float(ceiling),
                 "note": "A made-up two-bedroom, one-bath apartment with round dimensions. Replace it with your own plan."},
        "assumptions": [
            {"id": "ceiling_height_in", "value": float(ceiling), "source": "sample value", "adjustable": True},
            {"id": "door_height_in", "value": DOOR_H, "source": "sample value", "adjustable": True},
            {"id": "window_sill_in", "value": SILL, "source": "sample value", "adjustable": True},
            {"id": "window_head_in", "value": HEAD, "source": "sample value", "adjustable": True},
            {"id": "wall_thickness_exterior_in", "value": EXT, "source": "sample value", "adjustable": True},
            {"id": "wall_thickness_interior_in", "value": INT, "source": "sample value", "adjustable": True},
        ],
        "flags": ["This is an invented sample layout, not a real building.",
                  "No door is drawn on the bathroom, closet or kitchen pass-through (they are open doorways).",
                  "Edit scripts/make_sample_apartment.py and re-run it to design your own apartment."],
        "walls": walls,
        "columns": [{"id": i, "center": c, "radius": r} for i, c, r in COLUMNS],
        "rooms": [{"id": i, "name": n, "printed_label": None, "area_sqft": room_area(r), "rects": [rect(*r)]} for i, n, r in ROOMS],
        "doors": [],
        "openings": [{"id": i, "name": n, "line": l, "width": w} for i, n, l, w in OPENINGS],
        "windows": [{"id": i, "side": s, "rect": rect(*r), "mullions": m} for i, s, r, m in WINDOWS],
        "fixtures": [{"id": i, "kind": k, "room": rm, "rect": rect(*r), "height": h, "note": n} for i, k, rm, r, h, n in FIXTURES],
        "validation": [],
    }
    for i, n, ax, hinge, closed, opened, opening in DOORS:
        spec["doors"].append({"id": i, "name": n, "wall_axis": ax, "hinge": hinge, "closed_end": closed, "open_end": opened,
                              "opening": rect(*opening), "width": 36.0, "height": DOOR_H, "thickness": 1.75, "swing_deg": 90})
    for i, n, r in ROOMS[:3] + ROOMS[3:4] + ROOMS[6:7]:
        w, d = r[2] - r[0], r[3] - r[1]
        spec["validation"].append({"check": f"{n} width", "printed_in": w, "measured_in": float(w), "error_pct": 0.0})
    return spec

# ---------------------------------------------------------------- collision check for the invented furniture
def footprint(cat, x, y, rot):
    w, d = cat["w"], cat["d"]
    if int(round(rot)) % 180 == 90: w, d = d, w
    return [x - w / 2, y - d / 2, x + w / 2, y + d / 2]

def overlap(a, b, tol=0.0): return a[0] < b[2] - tol and b[0] < a[2] - tol and a[1] < b[3] - tol and b[1] < a[3] - tol

def swing_box(door):
    _, _, _, hinge, closed, opened, _ = door
    xs, ys = [hinge[0], closed[0], opened[0]], [hinge[1], closed[1], opened[1]]
    return [min(xs), min(ys), max(xs), max(ys)]

def check_layout(spec, catalog, layout, label):
    problems, boxes = [], []
    obstacles = [(w["rect"], "wall") for w in spec["walls"]] + [(w["rect"], "window") for w in spec["windows"]]
    obstacles += [([c["center"][0] - c["radius"], c["center"][1] - c["radius"], c["center"][0] + c["radius"], c["center"][1] + c["radius"]], "column") for c in spec["columns"]]
    obstacles += [(f["rect"], "fixture " + f["id"]) for f in spec["fixtures"] if f["kind"] != "closet_shelf"]
    obstacles += [(swing_box(d), "door swing") for d in DOORS]
    rooms = [r["rects"][0] for r in spec["rooms"]]
    for cid, x, y, rot in layout:
        fp = footprint(catalog[cid], x, y, rot)
        for r, name in obstacles:
            if overlap(fp, r, 0.05): problems.append(f"{label}: {cid}@({x},{y}) hits {name}")
        if not any(fp[0] >= r[0] - 0.3 and fp[2] <= r[2] + 0.3 and fp[1] >= r[1] - 0.3 and fp[3] <= r[3] + 0.3 for r in rooms):
            problems.append(f"{label}: {cid}@({x},{y}) is not inside a single room")
        for other, ofp in boxes:
            if overlap(fp, ofp, 0.05): problems.append(f"{label}: {cid}@({x},{y}) overlaps {other}")
        boxes.append((f"{cid}@({x},{y})", fp))
    return problems

# ---------------------------------------------------------------- GLB writer (glTF 2.0 binary, boxes + a fan)
class Glb:
    def __init__(self):
        self.mats, self.matidx, self.nodes, self.meshes, self.bin, self.views, self.acc = [], {}, [], [], bytearray(), [], []
    def material(self, name, color, metal=0.0, rough=0.6):
        if name not in self.matidx:
            self.matidx[name] = len(self.mats)
            self.mats.append({"name": name, "doubleSided": True, "pbrMetallicRoughness": {"baseColorFactor": [*color, 1.0], "metallicFactor": metal, "roughnessFactor": rough}})
        return self.matidx[name]
    def _view(self, data, target):
        while len(self.bin) % 4: self.bin.append(0)
        self.views.append({"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data), "target": target}); self.bin += data
        return len(self.views) - 1
    def mesh(self, name, verts, tris, mat):
        """verts/tris in plan inches (x east, y north, z up) -> glTF metres, Y up."""
        pos = [(v[0] * 0.0254, v[2] * 0.0254, -v[1] * 0.0254) for v in verts]
        # flat normals: expand per triangle
        P, N, I = [], [], []
        for a, b, c in tris:
            pa, pb, pc = pos[a], pos[b], pos[c]
            u = [pb[i] - pa[i] for i in range(3)]; v = [pc[i] - pa[i] for i in range(3)]
            n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            l = math.sqrt(sum(t * t for t in n)) or 1.0; n = [t / l for t in n]
            for p in (pa, pb, pc): I.append(len(P)); P.append(p); N.append(n)
        pb_, nb_, ib_ = b"".join(struct.pack("<3f", *p) for p in P), b"".join(struct.pack("<3f", *n) for n in N), b"".join(struct.pack("<I", i) for i in I)
        lo = [min(p[i] for p in P) for i in range(3)]; hi = [max(p[i] for p in P) for i in range(3)]
        base = len(self.acc)
        self.acc.append({"bufferView": self._view(pb_, 34962), "componentType": 5126, "count": len(P), "type": "VEC3", "min": lo, "max": hi})
        self.acc.append({"bufferView": self._view(nb_, 34962), "componentType": 5126, "count": len(N), "type": "VEC3"})
        self.acc.append({"bufferView": self._view(ib_, 34963), "componentType": 5125, "count": len(I), "type": "SCALAR"})
        self.meshes.append({"name": name, "primitives": [{"attributes": {"POSITION": base, "NORMAL": base + 1}, "indices": base + 2, "material": mat}]})
        self.nodes.append({"name": name, "mesh": len(self.meshes) - 1})
    def box(self, name, r, z0, z1, mat, rot=None):
        x0, y0, x1, y1 = r
        v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        if rot:   # rotate about the vertical axis through (cx, cy), degrees counter-clockwise
            cx, cy, a = rot; ca, sa = math.cos(math.radians(a)), math.sin(math.radians(a))
            v = [(cx + (p[0] - cx) * ca - (p[1] - cy) * sa, cy + (p[0] - cx) * sa + (p[1] - cy) * ca, p[2]) for p in v]
        f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
        self.mesh(name, v, f, mat)
    def fan(self, name, hinge, closed, opened, radius, z, mat):
        a0 = math.atan2(closed[1] - hinge[1], closed[0] - hinge[0])
        sign = 1 if (closed[0] - hinge[0]) * (opened[1] - hinge[1]) - (closed[1] - hinge[1]) * (opened[0] - hinge[0]) > 0 else -1
        v = [(hinge[0], hinge[1], z)] + [(hinge[0] + math.cos(a0 + sign * math.pi / 2 * i / 12) * radius, hinge[1] + math.sin(a0 + sign * math.pi / 2 * i / 12) * radius, z) for i in range(13)]
        t = [(0, i, i + 1) for i in range(1, 13)]
        self.mesh(name, v, t + [(0, i + 1, i) for i in range(1, 13)], mat)
    def cylinder(self, name, c, radius, z0, z1, mat, n=24):
        v = [(c[0] + math.cos(2 * math.pi * i / n) * radius, c[1] + math.sin(2 * math.pi * i / n) * radius, z) for z in (z0, z1) for i in range(n)]
        t = []
        for i in range(n):
            j = (i + 1) % n
            t += [(i, j, n + j), (i, n + j, n + i)]
        for i in range(1, n - 1): t += [(n, n + i + 1, n + i), (0, i, i + 1)]
        self.mesh(name, v, t, mat)
    def save(self, path):
        gltf = {"asset": {"version": "2.0", "generator": "make_sample_apartment.py"}, "scene": 0, "scenes": [{"name": "Scene", "nodes": list(range(len(self.nodes)))}],
                "nodes": self.nodes, "meshes": self.meshes, "materials": self.mats, "accessors": self.acc, "bufferViews": self.views,
                "buffers": [{"byteLength": len(self.bin)}]}
        js = json.dumps(gltf, separators=(",", ":")).encode()
        while len(js) % 4: js += b" "
        b = bytes(self.bin)
        total = 12 + 8 + len(js) + 8 + len(b)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total)); f.write(struct.pack("<II", len(js), 0x4E4F534A)); f.write(js)
            f.write(struct.pack("<II", len(b), 0x004E4942)); f.write(b)

def build_glb(spec, catalog, layout, path):
    g = Glb(); C = spec["meta"]["ceiling_height_in"]
    floor = g.material("Floor_Oak", (0.61, 0.46, 0.26)); tile = g.material("Floor_BathTile", (0.82, 0.84, 0.86)); kfloor = g.material("Floor_Oak_Kitchen", (0.55, 0.42, 0.25))
    ceil = g.material("Ceiling", (0.95, 0.95, 0.95)); wex = g.material("Wall_Exterior", (0.86, 0.85, 0.82)); wint = g.material("Wall_Interior", (0.92, 0.91, 0.89))
    col = g.material("Column", (0.8, 0.8, 0.8)); frame = g.material("Frame_Aluminum", (0.7, 0.72, 0.74), 0.8, 0.4); glass = g.material("Glass", (0.6, 0.8, 0.9))
    leaf = g.material("Door_Leaf", (0.75, 0.62, 0.45)); swing = g.material("Door_Swing", (0.9, 0.5, 0.2)); cab = g.material("Cabinet", (0.55, 0.45, 0.35))
    counter = g.material("Counter", (0.85, 0.85, 0.83)); steel = g.material("Stainless", (0.75, 0.77, 0.78), 0.9, 0.3); dark = g.material("Dark", (0.12, 0.12, 0.13))
    porc = g.material("Porcelain", (0.96, 0.96, 0.97))
    for rid, name, r in ROOMS:
        g.box(f"Floor_{rid}", r, -1.5, 0, tile if rid == "BATH" else (kfloor if rid == "KITCHEN" else floor))
    g.box("Ceiling", [0, 0, W, D], C, C + 1.5, ceil)
    for w in spec["walls"]:
        g.box(f"Wall_{w['category']}_{w['id']}", w["rect"], 0, C, wex if w["category"] == "exterior" else wint)
    for i, c, r in COLUMNS: g.cylinder(f"Column_{i}", c, r, 0, C, col)
    for wid, side, r, mull in WINDOWS:
        x0, y0, x1, y1 = r
        g.box(f"Wall_exterior_{wid}_Sill", r, 0, SILL, wex); g.box(f"Wall_exterior_{wid}_Head", r, HEAD, C, wex)
        g.box(f"Window_{wid}_Frame", r, SILL, HEAD, frame)
        inset = [x0, y0, x1, y1]
        if side in ("south", "north"): inset = [x0 + 1.5, y0 + 2.0, x1 - 1.5, y1 - 2.0]
        else: inset = [x0 + 2.0, y0 + 1.5, x1 - 2.0, y1 - 1.5]
        g.box(f"Window_{wid}_Glass", inset, SILL + 1.5, HEAD - 1.5, glass)
    for i, n, ax, hinge, closed, opened, opening in DOORS:
        g.box(f"Door_{i}_Header", rect(*opening), DOOR_H, C, wex if i == "D_ENTRY" else wint)
        lx = rect(closed[0] - 0.9, closed[1] - 0.9, hinge[0] + 0.9, hinge[1] + 0.9) if ax == "x" else rect(closed[0] - 0.9, closed[1], hinge[0] + 0.9, hinge[1])
        g.box(f"Door_{i}_Leaf", lx, 0, DOOR_H, leaf)
        g.fan(f"Door_{i}_Swing", hinge, closed, opened, 36.0, 0.2, swing)
    for fid, kind, room, r, h, note in FIXTURES:
        pre = "Kitchen" if room == "KITCHEN" else ("Bathroom" if room == "BATH" else "Closet")
        if kind in ("kitchen_base", "sink", "dishwasher"):
            g.box(f"{pre}_{fid}_Cabinet", r, 0, h - 1.5, cab); g.box(f"{pre}_{fid}_Counter", r, h - 1.5, h, counter)
            if kind == "sink": g.box(f"{pre}_{fid}_Basin", [r[0] + 6, r[1] + 5, r[2] - 6, r[3] - 5], h - 0.5, h + 0.1, steel)
        elif kind == "range":
            g.box(f"{pre}_{fid}_Body", r, 0, h - 1, steel); g.box(f"{pre}_{fid}_Cooktop", r, h - 1, h, dark)
        elif kind == "refrigerator": g.box(f"{pre}_{fid}", r, 0, h, steel)
        elif kind == "bathtub": g.box(f"{pre}_{fid}_Tub", r, 0, h, porc)
        elif kind == "toilet":
            g.box(f"{pre}_{fid}_Bowl", [r[0] + 4, r[1], r[2], r[3]], 0, 16, porc); g.box(f"{pre}_{fid}_Tank", [r[0], r[1], r[0] + 6, r[3]], 0, h, porc)
        elif kind == "vanity":
            g.box(f"{pre}_{fid}_Cabinet", r, 0, h - 1.5, cab); g.box(f"{pre}_{fid}_Top", r, h - 1.5, h, counter)
        elif kind == "closet_shelf":
            g.box(f"{pre}_{fid}_Shelf", [r[0], r[1], r[2], r[1] + 1.5], 66, 67.5, cab); g.box(f"{pre}_{fid}_Rod", [r[0], r[1] + 2, r[2], r[1] + 3], 60, 61, steel)
    for n, (cid, x, y, rot) in enumerate(layout):
        c = catalog[cid]; col_hex = c.get("color", "#8a8a8a").lstrip("#")
        rgb = tuple(int(col_hex[i:i + 2], 16) / 255 for i in (0, 2, 4))
        m = g.material(f"Furn_{cid}", rgb)
        g.box(f"Furniture_{n:02d}_{cid}", [x - c["w"] / 2, y - c["d"] / 2, x + c["w"] / 2, y + c["d"] / 2], 0, c["h"], m, rot=(x, y, rot))
    g.save(path)

# ---------------------------------------------------------------- main
def dump(path, obj):
    with open(path, "w") as f: json.dump(obj, f, indent=1); f.write("\n")

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--ceiling", type=float, default=108.0); a = ap.parse_args()
    spec = build_spec(a.ceiling)
    catalog = {c["id"]: c for c in json.load(open(os.path.join(ROOT, "spec", "furniture_catalog.json")))["items"]}
    problems = check_layout(spec, catalog, LAYOUT, "default layout")
    for pid, name, desc, items in PRESETS["presets"]: problems += check_layout(spec, catalog, items, f"preset {pid}")
    if problems:
        print("\n".join(problems), file=sys.stderr); sys.exit("the sample furniture does not fit; fix the tables above")
    layout = {"_comment": "Starting furniture arrangement. x,y = footprint centre in inches (spec origin), rot = degrees CCW. Edit in the web app and export to replace.",
              "items": [{"cat": c, "x": x, "y": y, "rot": r} for c, x, y, r in LAYOUT]}
    presets = {"_comment": "Bedroom #1 arrangements. Items are plan inches (x,y centre, rot deg CCW). Applied by the app's Bedroom #1 selector.",
               "zone": PRESETS["zone"], "presets": [{"id": i, "name": n, "description": d, "items": [{"cat": c, "x": x, "y": y, "rot": r} for c, x, y, r in it]} for i, n, d, it in PRESETS["presets"]]}
    for d in ("spec", os.path.join("web", "public")):
        dump(os.path.join(ROOT, d, "apartment_spec.json"), spec); dump(os.path.join(ROOT, d, "default_layout.json"), layout); dump(os.path.join(ROOT, d, "bedroom1_presets.json"), presets)
    shutil.copyfile(os.path.join(ROOT, "spec", "furniture_catalog.json"), os.path.join(ROOT, "web", "public", "furniture_catalog.json"))
    build_glb(spec, catalog, LAYOUT, os.path.join(ROOT, "web", "public", "apartment.glb"))
    print(f"ok: {len(spec['walls'])} wall pieces, {len(spec['rooms'])} rooms, {len(LAYOUT)} furniture items")

if __name__ == "__main__": main()
