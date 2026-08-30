# -*- coding: utf-8 -*-
"""Chart PNG untuk slide PPT monitoring (LHP & Penjualan dari DB)."""
import json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter

SC = os.path.dirname(__file__)
D = json.load(open(os.path.join(SC, "ppt_data.json"), encoding="utf-8"))
BLN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

NAVY, TEAL, AMBER, BLUE = "#1E3A5F", "#0d7a6e", "#d97706", "#2563eb"
plt.rcParams.update({"font.size": 9, "axes.edgecolor": "#cbd5e1",
                     "text.color": "#0f172a", "axes.labelcolor": "#334155",
                     "xtick.color": "#64748b", "ytick.color": "#64748b"})
rid = lambda v: f"{v:,.0f}".replace(",", ".")


def style(ax):
    ax.grid(axis="y", color="#e2e8f0", lw=0.6)
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.yaxis.set_major_formatter(FuncFormatter(lambda v, p: rid(v)))


def save(fig, name):
    p = os.path.join(SC, name)
    fig.savefig(p, dpi=200, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print("OK", name)


# 1) LHP per bulan
m = {r["bln"]: r for r in D["lhp_bulan"]}
xs = list(range(1, 13))
vol = [m.get(i, {}).get("vol", 0) or 0 for i in xs]
btg = [m.get(i, {}).get("btg", 0) or 0 for i in xs]
fig, ax = plt.subplots(figsize=(7.6, 3.5))
b = ax.bar([BLN[i] for i in xs], vol, color=TEAL, width=.62)
for r, v, n in zip(b, vol, btg):
    if v:
        ax.text(r.get_x() + r.get_width() / 2, v, f"{rid(v)}\n({rid(n)} btg)",
                ha="center", va="bottom", fontsize=7.2, color="#0f172a")
ax.set_ylabel("Volume (m³)")
ax.set_ylim(0, max(vol + [1]) * 1.32)
style(ax)
save(fig, "c_lhp_bulan.png")

# 2) LHP per kelompok jenis (donut)
kel = D["lhp_kel"]
fig, ax = plt.subplots(figsize=(3.9, 3.4))
w, _, at = ax.pie([k["vol"] for k in kel], labels=[k["kel"] for k in kel],
                  colors=[TEAL, AMBER, BLUE][:len(kel)], autopct="%1.1f%%",
                  startangle=90, pctdistance=.76,
                  wedgeprops=dict(width=.42, edgecolor="white", linewidth=2),
                  textprops=dict(fontsize=8.5))
for t in at:
    t.set_color("#0f172a"); t.set_fontsize(8)
tot = sum(k["vol"] for k in kel)
ax.text(0, 0, f"{rid(tot)}\nm³", ha="center", va="center", fontsize=10, color=NAVY, weight="bold")
save(fig, "c_lhp_kel.png")

# 3) Penjualan per bulan
mj = {r["bln"]: r for r in D["jual_bulan"]}
jv = [mj.get(i, {}).get("vol", 0) or 0 for i in xs]
jb = [mj.get(i, {}).get("btg", 0) or 0 for i in xs]
fig, ax = plt.subplots(figsize=(7.6, 3.5))
b = ax.bar([BLN[i] for i in xs], jv, color=BLUE, width=.62)
for r, v, n in zip(b, jv, jb):
    if v:
        ax.text(r.get_x() + r.get_width() / 2, v, f"{rid(v)}\n({rid(n)} btg)",
                ha="center", va="bottom", fontsize=7.2, color="#0f172a")
ax.set_ylabel("Volume (m³)")
ax.set_ylim(0, max(jv + [1]) * 1.32)
style(ax)
save(fig, "c_jual_bulan.png")

# 4) Penjualan per pembeli (barh)
pb = sorted(D["jual_pembeli"], key=lambda x: x["vol"])
fig, ax = plt.subplots(figsize=(7.4, 3.5))
names = [p["pembeli"][:34] for p in pb]
vals = [p["vol"] for p in pb]
bars = ax.barh(names, vals, color=AMBER, height=.6)
for r, v in zip(bars, vals):
    ax.text(v, r.get_y() + r.get_height() / 2, f"  {rid(v)} m³",
            va="center", fontsize=8, color="#0f172a")
ax.set_xlim(0, max(vals) * 1.22)
ax.grid(axis="x", color="#e2e8f0", lw=.6); ax.set_axisbelow(True)
for s in ("top", "right"):
    ax.spines[s].set_visible(False)
ax.xaxis.set_major_formatter(FuncFormatter(lambda v, p: rid(v)))
ax.tick_params(labelsize=8)
save(fig, "c_jual_pembeli.png")

# 5) Penyiapan lahan (TEMPLATE, data sementara)
target = [120, 120, 130, 130, 140, 140, 150, 150, 150, 160, 160, 160]
real = [118, 125, 121, 136, 128, 145, 152, 141, 0, 0, 0, 0]
fig, ax = plt.subplots(figsize=(7.8, 3.5))
x = range(12)
ax.bar([i - .2 for i in x], target, width=.4, label="Target (Ha)", color="#cbd5e1")
ax.bar([i + .2 for i in x], real, width=.4, label="Realisasi (Ha)", color=TEAL)
ax.set_xticks(list(x)); ax.set_xticklabels([BLN[i + 1] for i in x])
ax.set_ylabel("Luas (Ha)")
ax.legend(fontsize=8, frameon=False, ncol=2, loc="upper left")
style(ax)
save(fig, "c_lahan.png")
print("charts done")
