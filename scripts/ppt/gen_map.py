# -*- coding: utf-8 -*-
"""Render semua layer WebGIS jadi SATU view PNG untuk slide PPT."""
import json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MplPoly
from matplotlib.collections import PatchCollection
from matplotlib.lines import Line2D

SC = os.path.dirname(__file__)
LAYERS = json.load(open(os.path.join(SC, "gis_layers.json"), encoding="utf-8"))
OUT = os.path.join(SC, "peta_webgis.png")

# Warna per kelompok layer (dedup nama sama)
STYLE = {
    "co2025": {"fc": "#f59e0b", "ec": "#b45309", "label": "Petak RKT-CO 2025"},
    "rkt2026": {"fc": "#8b5cf6", "ec": "#5b21b6", "label": "Petak / Blok RKT 2026"},
}


def rings(geom):
    """Kembalikan list ring (list of [x,y]) dari geometry Polygon/MultiPolygon/Line."""
    if not geom:
        return []
    t, c = geom.get("type"), geom.get("coordinates")
    if t == "Polygon":
        return [c[0]] if c else []
    if t == "MultiPolygon":
        return [p[0] for p in c if p]
    if t == "LineString":
        return [c]
    if t == "MultiLineString":
        return list(c)
    return []


def classify(layer):
    n = (layer["name"] or "").upper()
    src = str(layer.get("style", {}).get("src", "")).upper()
    if "CO2025" in n or "CO2025" in src or "CO 2025" in n:
        return "co2025"
    return "rkt2026"


fig, ax = plt.subplots(figsize=(13.2, 7.2), dpi=190)
fig.patch.set_facecolor("white")
ax.set_facecolor("#f6f8fb")

seen_names = set()
groups = {}          # key -> list of patch verts
counts = {}          # key -> jumlah petak
labels_pts = []      # (x, y, teks petak)

for lyr in LAYERS:
    key_name = (lyr["name"] or "").strip()
    if key_name in seen_names:      # skip layer duplikat (nama sama)
        continue
    seen_names.add(key_name)
    k = classify(lyr)
    gj = lyr["geojson"]
    feats = gj.get("features", []) if isinstance(gj, dict) else []
    st = lyr.get("style") or {}
    pkey = st.get("petak_key")
    for f in feats:
        for ring in rings(f.get("geometry")):
            if len(ring) < 3:
                continue
            groups.setdefault(k, []).append([(float(p[0]), float(p[1])) for p in ring])
            counts[k] = counts.get(k, 0) + 1
        # label petak (ambil sebagian saja biar tidak penuh)
        props = f.get("properties") or {}
        lbl = props.get(pkey) or props.get("PETAK") or props.get("Petak")
        if lbl:
            rr = rings(f.get("geometry"))
            if rr:
                xs = [float(p[0]) for p in rr[0]]
                ys = [float(p[1]) for p in rr[0]]
                labels_pts.append((sum(xs) / len(xs), sum(ys) / len(ys), str(lbl)))

for k, polys in groups.items():
    s = STYLE[k]
    pc = PatchCollection([MplPoly(p, closed=True) for p in polys],
                         facecolor=s["fc"], edgecolor=s["ec"],
                         linewidths=0.55, alpha=0.42)
    ax.add_collection(pc)

# Label petak — tampilkan bila tidak terlalu padat
if len(labels_pts) <= 420:
    for x, y, t in labels_pts:
        ax.text(x, y, t, fontsize=2.6, ha="center", va="center",
                color="#1f2937", alpha=0.85)

ax.autoscale_view()
ax.set_aspect("equal", adjustable="datalim")
ax.set_xlabel("Bujur (°)", fontsize=8, color="#475569")
ax.set_ylabel("Lintang (°)", fontsize=8, color="#475569")
ax.tick_params(labelsize=7, colors="#64748b")
for sp in ax.spines.values():
    sp.set_color("#cbd5e1")
ax.grid(True, color="#e2e8f0", linewidth=0.5)

handles = [Line2D([0], [0], marker="s", linestyle="",
                  markerfacecolor=STYLE[k]["fc"], markeredgecolor=STYLE[k]["ec"],
                  markersize=11, label=f"{STYLE[k]['label']} ({counts.get(k,0)} petak)")
           for k in groups]
ax.legend(handles=handles, loc="upper right", fontsize=8, framealpha=0.95)

plt.tight_layout()
plt.savefig(OUT, dpi=190, bbox_inches="tight", facecolor="white")
print("MAP:", OUT, "| groups:", {k: counts.get(k) for k in groups})
