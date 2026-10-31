from services.excel_print import seragamkan_font
"""
services/nominal_penjualan_service.py
Rekap NOMINAL penjualan per Customer & per PO/Kontrak.

Nominal = volume terjual (per kelompok jenis) x harga PO (per kelompok).
- Customer: match t_penjualan.pembeli -> m_customer.nama_customer (case/trim).
- PO      : match t_penjualan.po_perjanjian -> m_customer_po.no_po_kontrak
            via normalisasi (buang non-alnum + prefix 'no'/'nomor').
- Kelompok: dari t_lhp_batang (batang utuh / induk bucking): Meranti / RC / KI.
- Penjualan yang PO-nya tak cocok -> baris "(PO tidak terdaftar)" (harga 0).
"""
import re
from datetime import date
from database import query

_KEL_ORDER = ["Meranti", "RC", "KI"]
_HARGA_KEY = {"Meranti": "hm", "RC": "hr", "KI": "hk"}


def _norm(s):
    """Normalisasi nomor PO agar cocok walau beda spasi/titik/prefix 'No.'."""
    s = re.sub(r"[^a-z0-9]+", "", (s or "").lower())
    s = re.sub(r"^(no|nomor)", "", s)
    return s


def susun_tahap_berlabel(kel, harga_po, blok_awal, perpanjangan):
    """Tahap harga berurutan untuk satu blok dan kelompok: [(kapasitas|None, harga, label)].

    label = "awal" untuk kontrak awal blok; selain itu `id` perpanjangan (e.get("id")).
    - Tanpa tambahan volume dari perpanjangan: satu tahap tak terbatas (harga blok di PO, atau harga PO).
    - Dengan tambahan: tahap awal (kapasitas = volume awal blok), lalu satu tahap per perpanjangan menurut
      urutan pembuatannya (kapasitas = tambahannya; harga kosong = harga awal). Blok yang hanya ada di
      perpanjangan tidak punya tahap awal.
    """
    harga_awal = ((blok_awal or {}).get("harga", {}).get(kel) or 0) or harga_po
    tambahan = [e for e in (perpanjangan or []) if (e["vol"].get(kel) or 0) > 0]
    if not tambahan:
        return [(None, harga_awal, "awal")]
    tahap = []
    vol_awal = (blok_awal or {}).get("vol", {}).get(kel) or 0
    if vol_awal > 0:
        tahap.append((vol_awal, harga_awal, "awal"))
    for e in tambahan:
        tahap.append((e["vol"][kel], e["harga"].get(kel) or harga_awal, e.get("id")))
    return tahap


def susun_tahap(kel, harga_po, blok_awal, perpanjangan):
    """Seperti susun_tahap_berlabel tanpa label: [(kapasitas|None, harga)]."""
    return [(k, h) for k, h, _ in susun_tahap_berlabel(kel, harga_po, blok_awal, perpanjangan)]


def alokasi_berurutan(sebelum, volume, tahap):
    """Pecah `volume` yang dijual setelah `sebelum` m3 ke tahap harga berurutan.

    tahap = [(kapasitas|None, harga, label)] (label boleh tidak ada). Mengembalikan
    [{"label", "vol", "nominal"}] per bagian yang kebagian volume. Volume di atas seluruh kapasitas
    masuk ke tahap terakhir dengan harga tahap terakhir (label tahap terakhir).
    """
    volume = float(volume or 0)
    if volume <= 0 or not tahap:
        return []
    mulai = float(sebelum or 0)
    akhir = mulai + volume
    hasil, bawah = [], 0.0
    for t in tahap:
        kapasitas, harga = t[0], t[1]
        label = t[2] if len(t) > 2 else None
        atas = float("inf") if kapasitas is None else bawah + float(kapasitas)
        tumpang = min(akhir, atas) - max(mulai, bawah)
        if tumpang > 0:
            hasil.append({"label": label, "vol": tumpang, "nominal": tumpang * harga})
        bawah = atas
        if kapasitas is None:
            return hasil
    dari = max(mulai, bawah)
    if akhir > dari:                                        # melebihi seluruh kapasitas kontrak
        t = tahap[-1]
        hasil.append({"label": t[2] if len(t) > 2 else None, "vol": akhir - dari, "nominal": (akhir - dari) * t[1]})
    return hasil


def hitung_nominal_berjenjang(sebelum, volume, tahap):
    """Nominal `volume` yang dijual setelah `sebelum` m3 terjual lebih dulu pada blok/PO yang sama.

    `tahap` = [(kapasitas|None, harga)] berurutan (None = tak terbatas). Volume diisi dari tahap
    pertama sampai kapasitasnya habis, lalu tahap berikutnya. Volume di atas seluruh kapasitas memakai
    harga tahap terakhir. Dengan `sebelum` (volume sebelum periode laporan), jumlah nominal per bulan
    sama dengan nominal seluruh waktu.
    """
    t3 = [(t[0], t[1], None) for t in tahap]
    return round(sum(x["nominal"] for x in alokasi_berurutan(sebelum, volume, t3)), 2)


def _periode_sql(kolom, tahun, bulan):
    if not tahun:
        return "TRUE", []                      # tanpa filter tahun = semua tahun
    if bulan:
        return f"DATE_TRUNC('month',{kolom})=make_date(%s,%s,1)", [tahun, bulan]
    return f"EXTRACT(YEAR FROM {kolom})=%s", [tahun]


def fetch_nominal(tahun=None, bulan=None):
    # ── 1) SEMUA PO/Kontrak (semua status: Aktif/Nonaktif/Selesai) ──
    po_rows = query("""
        SELECT c.id AS id_customer, c.nama_customer AS cust,
               po.no_po_kontrak, COALESCE(po.status,'-') AS status,
               COALESCE(po.harga_meranti_rp,0)::float AS hm,
               COALESCE(po.harga_rc_rp,0)::float      AS hr,
               COALESCE(po.harga_ki_rp,0)::float      AS hk,
               -- volume kontrak efektif = volume awal + seluruh perpanjangan
               (COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM(pp.volume_meranti_m3)
                   FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS rm,
               (COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM(pp.volume_rc_m3)
                   FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS rr
        FROM m_customer_po po
        JOIN m_customer c ON c.id = po.id_customer
        ORDER BY c.nama_customer, po.no_po_kontrak
    """)

    # ── 2) Penjualan teragregasi (batang + bucking) per cust/po/kelompok ──
    # Penjualan seluruh waktu per (customer, PO, kelompok, blok), dipisah: volume DALAM periode dan volume
    # SEBELUM periode. Volume sebelumnya menentukan sudah sampai tahap harga mana (lihat susun_tahap).
    per_f, p3 = _periode_sql("tgl", tahun, bulan)
    mulai = date(int(tahun), int(bulan or 1), 1) if tahun else date(1, 1, 1)
    sale_rows = query(f"""
        WITH jual AS (
            SELECT p.pembeli AS cust, p.po_perjanjian AS po_raw,
                   l.kelompok_jenis AS kel, l.kode_blok AS blok, p.volume_jual AS vol,
                   p.tanggal_skshhk AS tgl
            FROM t_penjualan p
            JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
            WHERE p.is_bucking = FALSE
            UNION ALL
            SELECT p.pembeli, p.po_perjanjian, l.kelompok_jenis, l.kode_blok, p.volume_jual, p.tanggal_skshhk
            FROM t_penjualan p
            JOIN t_bucking b    ON b.id_potongan = p.id_kayu
            JOIN t_lhp_batang l ON l.id_kayu     = b.id_batang_induk
            WHERE p.is_bucking = TRUE
        )
        SELECT cust, po_raw, kel, blok,
               COALESCE(ROUND(SUM(vol) FILTER (WHERE {per_f})::numeric, 2), 0)::float AS vol,
               COALESCE(ROUND(SUM(vol) FILTER (WHERE tgl < %s)::numeric, 4), 0)::float AS sebelum
        FROM jual GROUP BY cust, po_raw, kel, blok
        HAVING COALESCE(SUM(vol) FILTER (WHERE {per_f}), 0) > 0
    """, p3 + [mulai] + p3)

    # Tahap harga per blok: kontrak awal blok (m_customer_po_blok), lalu tiap perpanjangan
    # (m_customer_perpanjangan_blok) menurut urutan pembuatannya.
    def _kunci_blok(r):
        return ((r["cust"] or "").strip().lower(), _norm(r["no_po_kontrak"]), r["kode_blok"])

    def _per_kel(r, awalan, akhiran):
        return {"Meranti": float(r[f"{awalan}_meranti_{akhiran}"] or 0),
                "RC":      float(r[f"{awalan}_rc_{akhiran}"] or 0),
                "KI":      float(r[f"{awalan}_ki_{akhiran}"] or 0)}

    awal_blok, ext_blok = {}, {}
    for b in query("""
            SELECT c.nama_customer AS cust, po.no_po_kontrak, b.kode_blok,
                   b.volume_meranti_m3, b.volume_rc_m3, b.volume_ki_m3,
                   b.harga_meranti_rp, b.harga_rc_rp, b.harga_ki_rp
            FROM m_customer_po_blok b
            JOIN m_customer_po po ON po.id = b.id_po
            JOIN m_customer c ON c.id = po.id_customer""") or []:
        awal_blok[_kunci_blok(b)] = {"vol": _per_kel(b, "volume", "m3"), "harga": _per_kel(b, "harga", "rp")}
    for b in query("""
            SELECT c.nama_customer AS cust, po.no_po_kontrak, eb.kode_blok,
                   eb.volume_meranti_m3, eb.volume_rc_m3, eb.volume_ki_m3,
                   eb.harga_meranti_rp, eb.harga_rc_rp, eb.harga_ki_rp
            FROM m_customer_perpanjangan_blok eb
            JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
            JOIN m_customer_po po ON po.id = pp.id_po
            JOIN m_customer c ON c.id = po.id_customer
            ORDER BY pp.id, eb.id""") or []:
        ext_blok.setdefault(_kunci_blok(b), []).append(
            {"vol": _per_kel(b, "volume", "m3"), "harga": _per_kel(b, "harga", "rp")})

    def _blank_items():
        return {k: {"kelompok": k, "rencana": 0.0, "volume": 0.0, "harga": 0.0, "nominal": 0.0,
                    "harga_beragam": False}
                for k in _KEL_ORDER}

    # customers keyed by lower(nama)
    customers = {}

    def _get_cust(name, cid=None):
        key = (name or "(Tanpa Pembeli)").strip().lower()
        c = customers.get(key)
        if not c:
            c = {"customer": name or "(Tanpa Pembeli)", "id_customer": cid,
                 "pos": {}, "_po_by_norm": {},
                 "total_rencana": 0.0, "total_vol": 0.0, "total_nominal": 0.0}
            customers[key] = c
        if cid and not c["id_customer"]:
            c["id_customer"] = cid
        return c

    # Seed semua PO (walau tanpa penjualan)
    for r in po_rows:
        c = _get_cust(r["cust"], r["id_customer"])
        harga = {"Meranti": r["hm"], "RC": r["hr"], "KI": r["hk"]}
        rencana = {"Meranti": r["rm"], "RC": r["rr"], "KI": 0.0}
        po = {"no_po": r["no_po_kontrak"] or "(Tanpa No)", "status": r["status"],
              "matched": True, "harga": harga, "items": _blank_items(),
              "total_rencana": 0.0, "total_vol": 0.0, "total_nominal": 0.0}
        for k in _KEL_ORDER:
            po["items"][k]["harga"]   = harga[k]
            po["items"][k]["rencana"] = rencana[k]
            po["total_rencana"] += rencana[k]
        c["pos"][po["no_po"]] = po
        c["_po_by_norm"][_norm(r["no_po_kontrak"])] = po

    # Satukan penjualan per (customer, PO ternormalisasi, blok, kelompok): nomor PO bisa ditulis beda-beda
    # (spasi/titik/prefix) tetapi harus menjadi SATU antrean volume, karena tahap harga dikonsumsi berurutan.
    antrean = {}
    for s_ in sale_rows:
        kel = s_["kel"] if s_["kel"] in _KEL_ORDER else "RC"
        kunci = ((s_["cust"] or "").strip().lower(), _norm(s_["po_raw"]), s_.get("blok"), kel)
        a = antrean.setdefault(kunci, {"cust": s_["cust"], "vol": 0.0, "sebelum": 0.0})
        a["vol"] += s_["vol"] or 0.0
        a["sebelum"] += s_.get("sebelum") or 0.0

    # Distribusi penjualan ke PO (match by norm), sisanya -> (PO tidak terdaftar)
    for (ckey, pnorm, blok, kel), a in antrean.items():
        c = _get_cust(a["cust"])
        vol = a["vol"]
        po = c["_po_by_norm"].get(pnorm)
        if po is None:
            po = c["pos"].get("(PO tidak terdaftar)")
            if po is None:
                po = {"no_po": "(PO tidak terdaftar)", "status": "-", "matched": False,
                      "harga": {k: 0.0 for k in _KEL_ORDER}, "items": _blank_items(),
                      "total_rencana": 0.0, "total_vol": 0.0, "total_nominal": 0.0}
                c["pos"]["(PO tidak terdaftar)"] = po
        it = po["items"][kel]
        it["volume"] += vol
        tahap = susun_tahap(kel, it["harga"], awal_blok.get((ckey, pnorm, blok)), ext_blok.get((ckey, pnorm, blok)))
        nominal = hitung_nominal_berjenjang(a["sebelum"], vol, tahap)
        if vol > 0 and abs(nominal / vol - it["harga"]) > 0.005:
            it["harga_beragam"] = True
        it["nominal"] += nominal
        po["total_vol"] += vol; po["total_nominal"] += nominal
        c["total_vol"] += vol;  c["total_nominal"] += nominal

    # Finalisasi -> list; buang item kelompok yg rencana/volume/harga semuanya 0
    out = []
    grand_ren = grand_vol = grand_nom = 0.0
    for c in sorted(customers.values(), key=lambda x: x["customer"].lower()):
        pos = []
        c_ren = 0.0
        for po in c["pos"].values():
            items = [po["items"][k] for k in _KEL_ORDER
                     if po["items"][k]["volume"] > 0 or po["items"][k]["harga"] > 0
                     or po["items"][k]["rencana"] > 0]
            for it in items:
                # harga berbeda per blok -> tampilkan harga rata-rata tertimbang (nominal / volume)
                if it["harga_beragam"] and it["volume"] > 0:
                    it["harga"] = round(it["nominal"] / it["volume"], 2)
                it["rencana"] = round(it["rencana"], 2)
                it["volume"]  = round(it["volume"], 2)
                it["nominal"] = round(it["nominal"], 2)
            po["items"] = items
            po.pop("harga", None)
            po["total_rencana"] = round(po["total_rencana"], 2)
            po["total_vol"]     = round(po["total_vol"], 2)
            po["total_nominal"] = round(po["total_nominal"], 2)
            c_ren += po["total_rencana"]
            pos.append(po)
        pos.sort(key=lambda p: (not p["matched"], p["no_po"].lower()))
        c.pop("_po_by_norm", None)
        c["pos"] = pos
        c["total_rencana"] = round(c_ren, 2)
        c["total_vol"] = round(c["total_vol"], 2)
        c["total_nominal"] = round(c["total_nominal"], 2)
        grand_ren += c["total_rencana"]; grand_vol += c["total_vol"]; grand_nom += c["total_nominal"]
        out.append(c)

    return {"customers": out,
            "grand_total_rencana": round(grand_ren, 2),
            "grand_total_vol": round(grand_vol, 2),
            "grand_total_nominal": round(grand_nom, 2)}


def build_xlsx(tahun: int, bulan, data) -> bytes:
    import io
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side

    wb = Workbook(); ws = wb.active; ws.title = "Nominal Penjualan"
    navy  = PatternFill("solid", fgColor="1E3A5F")
    navy2 = PatternFill("solid", fgColor="2D6A9F")
    cfill = PatternFill("solid", fgColor="E8F0FE")
    pfill = PatternFill("solid", fgColor="F5F7FA")
    gfill = PatternFill("solid", fgColor="E0F2F1")
    white = Font(name="DIN Light", color="FFFFFF", bold=True, size=10)
    bold  = Font(name="DIN Light", bold=True, size=10)
    thin  = Side(style="thin", color="B0B8C4")
    brd   = Border(left=thin, right=thin, top=thin, bottom=thin)
    money = '#,##0'
    vol_f = '#,##0.00'

    BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus',
             'September','Oktober','November','Desember']
    if not tahun:      periode = "Semua Periode"
    elif bulan:        periode = f"{BULAN[bulan]} {tahun}"
    else:              periode = f"Tahun {tahun}"
    ws["A1"] = "REKAP NOMINAL PENJUALAN PER CUSTOMER & PO/KONTRAK"; ws["A1"].font = Font(name="DIN Light", bold=True, size=12)
    ws["A2"] = f"Periode: {periode}"; ws["A2"].font = Font(name="DIN Light", size=10)

    # Kolom: A Customer/PO | B Kelompok | C Rencana | D Realisasi | E Harga | F Nominal
    NCOL = 6
    hdr = ["Customer / PO", "Kelompok", "Vol Rencana (m3)", "Vol Realisasi (m3)",
           "Harga (Rp/m3)", "Nominal (Rp)"]
    hr = 4
    for i, h in enumerate(hdr, 1):
        c = ws.cell(row=hr, column=i, value=h); c.fill = navy; c.font = white
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True); c.border = brd

    r = hr + 1
    for cust in data["customers"]:
        c0 = ws.cell(row=r, column=1, value=cust["customer"]); c0.font = bold; c0.fill = cfill
        for col in range(2, NCOL + 1): ws.cell(row=r, column=col).fill = cfill
        ws.cell(row=r, column=3, value=cust["total_rencana"]).number_format = vol_f
        ws.cell(row=r, column=4, value=cust["total_vol"]).number_format = vol_f
        ws.cell(row=r, column=6, value=cust["total_nominal"]).number_format = money
        for col in (3, 4, 6): ws.cell(row=r, column=col).font = bold
        for col in range(1, NCOL + 1): ws.cell(row=r, column=col).border = brd
        r += 1
        for po in cust["pos"]:
            _st = po.get("status", "-")
            _lbl = f"   {po['no_po']}" + (f"  [{_st}]" if _st and _st != "-" else "")
            pc = ws.cell(row=r, column=1, value=_lbl); pc.font = Font(name="DIN Light", italic=True, size=9); pc.fill = pfill
            for col in range(2, NCOL + 1): ws.cell(row=r, column=col).fill = pfill
            ws.cell(row=r, column=3, value=po["total_rencana"]).number_format = vol_f
            ws.cell(row=r, column=4, value=po["total_vol"]).number_format = vol_f
            ws.cell(row=r, column=6, value=po["total_nominal"]).number_format = money
            for col in range(1, NCOL + 1): ws.cell(row=r, column=col).border = brd
            r += 1
            for it in po["items"]:
                ws.cell(row=r, column=1, value=f"      - {it['kelompok']}")
                ws.cell(row=r, column=2, value=it["kelompok"])
                ws.cell(row=r, column=3, value=it["rencana"]).number_format = vol_f
                ws.cell(row=r, column=4, value=it["volume"]).number_format = vol_f
                ws.cell(row=r, column=5, value=it["harga"]).number_format = money
                ws.cell(row=r, column=6, value=it["nominal"]).number_format = money
                for col in range(1, NCOL + 1): ws.cell(row=r, column=col).border = brd
                r += 1

    gc = ws.cell(row=r, column=1, value="GRAND TOTAL"); gc.font = Font(name="DIN Light", bold=True, size=11)
    for col in range(1, NCOL + 1): ws.cell(row=r, column=col).fill = gfill; ws.cell(row=r, column=col).border = brd
    ws.cell(row=r, column=3, value=data["grand_total_rencana"]).number_format = vol_f
    ws.cell(row=r, column=4, value=data["grand_total_vol"]).number_format = vol_f
    ws.cell(row=r, column=6, value=data["grand_total_nominal"]).number_format = money
    for col in (3, 4, 6): ws.cell(row=r, column=col).font = Font(name="DIN Light", bold=True, size=9)

    for col, w in zip("ABCDEF", [40, 12, 16, 16, 15, 20]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A5"

    seragamkan_font(wb)          # semua sel memakai DIN Light
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()
