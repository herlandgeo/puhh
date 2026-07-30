"""
routes/gis.py - WebGIS SIPUHH v2
"""
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required
import io, json

bp_gis = Blueprint("gis", __name__, url_prefix="/api/gis")


@bp_gis.route("/points", methods=["GET"])
@jwt_required()
def gis_points():
    blok  = request.args.get("blok", "")
    limit = min(10000, int(request.args.get("limit", 5000)))

    where_parts = [
        "l.koordinat_x IS NOT NULL", "l.koordinat_y IS NOT NULL",
        "l.koordinat_x != 0", "l.koordinat_y != 0",
    ]
    params = []
    if blok:
        where_parts.append("l.kode_blok = %s")
        params.append(blok)
    where = " AND ".join(where_parts)

    rows = query(f"""
        SELECT
            l.id, l.no_pohon, l.jenis, l.kelompok_jenis, l.kode_blok,
            COALESCE(m.nama_blok, l.kode_blok) AS nama_blok,
            ROUND(l.volume_m3::numeric, 4) AS volume,
            l.koordinat_x::float AS lng,
            l.koordinat_y::float AS lat,
            CASE
                WHEN pk.status_lhp = 'SUDAH_LHP' AND EXISTS (
                    SELECT 1 FROM t_penjualan p WHERE p.id_kayu = pk.id_lhp_kayu
                ) THEN 'dijual'
                WHEN pk.status_lhp = 'SUDAH_LHP' THEN 'lhp'
                WHEN pk.id_kayu IS NOT NULL       THEN 'ukur'
                ELSE 'lhc'
            END AS status_gis
        FROM t_lhc l
        LEFT JOIN t_lhc_pengukuran pk ON pk.id_barcode = l.id_barcode
        LEFT JOIN m_blok_rkt m ON m.kode_blok = l.kode_blok
        WHERE {where}
        ORDER BY l.kode_blok, l.no_pohon
        LIMIT %s
    """, params + [limit])

    blok_list = query("""
        SELECT DISTINCT l.kode_blok,
               COALESCE(m.nama_blok, l.kode_blok) AS nama_blok
        FROM t_lhc l
        LEFT JOIN m_blok_rkt m ON m.kode_blok = l.kode_blok
        WHERE l.koordinat_x IS NOT NULL AND l.koordinat_y IS NOT NULL
          AND l.koordinat_x != 0 AND l.koordinat_y != 0
        ORDER BY l.kode_blok
    """)

    summary = query("""
        SELECT
            COUNT(*) AS total,
            COUNT(*) FILTER(WHERE pk.status_lhp = 'SUDAH_LHP'
                AND EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = pk.id_lhp_kayu)
            ) AS dijual,
            COUNT(*) FILTER(WHERE pk.status_lhp = 'SUDAH_LHP') AS lhp,
            COUNT(*) FILTER(WHERE pk.id_kayu IS NOT NULL AND COALESCE(pk.status_lhp,'') != 'SUDAH_LHP') AS ukur,
            COUNT(*) FILTER(WHERE pk.id_kayu IS NULL) AS lhc_only
        FROM t_lhc l
        LEFT JOIN t_lhc_pengukuran pk ON pk.id_barcode = l.id_barcode
        WHERE l.koordinat_x IS NOT NULL AND l.koordinat_y IS NOT NULL
          AND l.koordinat_x != 0 AND l.koordinat_y != 0
    """, one=True)

    return jsonify({"points": rows, "total": len(rows), "blok_list": blok_list, "summary": summary})


@bp_gis.route("/save-koordinat", methods=["POST"])
@jwt_required()
def save_koordinat():
    data   = request.get_json() or {}
    points = data.get("points", [])
    if not points:
        return jsonify({"error": "Data kosong"}), 400

    updated = 0
    skipped = 0
    errors  = []
    for p in points:
        id_val = str(p.get("id_barcode") or p.get("no_pohon") or "").strip()
        lat = p.get("lat")
        lng = p.get("lng")
        if not id_val or lat is None or lng is None:
            skipped += 1
            continue
        try:
            rc = execute(
                "UPDATE t_lhc SET koordinat_x=%s, koordinat_y=%s "
                "WHERE id_barcode=%s OR no_pohon::text=%s",
                (float(lng), float(lat), id_val, id_val)
            )
            if rc and rc > 0:
                updated += 1
            else:
                skipped += 1
        except Exception as e:
            errors.append({"id": id_val, "error": str(e)})

    return jsonify({
        "ok": True,
        "updated": updated,
        "skipped": skipped,
        "errors":  len(errors),
        "error_detail": errors[:20],
    })


@bp_gis.route("/parse-shp", methods=["POST"])
@jwt_required()
def parse_shp():
    """Terima upload .shp, parse, simpan ke DB, kembalikan GeoJSON + id layer."""
    if 'file' not in request.files:
        return jsonify({"error": "File tidak ditemukan"}), 400
    f    = request.files['file']
    raw  = f.read()
    name = (request.form.get("name") or f.filename or "layer").replace(".shp", "").strip() or "Layer SHP"

    try:
        import shapefile as pyshp
        sf      = pyshp.Reader(shp=io.BytesIO(raw))
        features = []
        has_dbf  = sf.dbf is not None

        if has_dbf:
            field_names = [field[0] for field in sf.fields[1:]]

        shapes  = list(sf.shapes())
        records = list(sf.records()) if has_dbf else [[] for _ in shapes]

        for shape, record in zip(shapes, records):
            try:
                geom = shape.__geo_interface__
            except Exception:
                continue
            props = {}
            if has_dbf and record:
                raw_props = dict(zip(field_names, record))
                props = {k: (str(v) if not isinstance(v, (int, float, type(None))) else v)
                         for k, v in raw_props.items()}
            features.append({"type": "Feature", "geometry": geom, "properties": props})

        geojson = {"type": "FeatureCollection", "features": features}

        uid     = get_jwt_identity()
        default_style = {"color": "#8b5cf6", "fillColor": "#8b5cf6",
                         "weight": 2, "fillOpacity": 0.12, "pointRadius": 5}
        row = execute_returning(
            "INSERT INTO t_gis_layers (name, geojson, style, created_by) VALUES (%s,%s,%s,%s) RETURNING id",
            (name, json.dumps(geojson), json.dumps(default_style), uid)
        )

        return jsonify({"ok": True, "geojson": geojson, "count": len(features), "id": row["id"]})
    except ImportError:
        return jsonify({"error": "Library pyshp belum tersedia di server"}), 500
    except Exception as e:
        return jsonify({"error": f"Gagal membaca SHP: {str(e)}"}), 400


# ── GIS Layer CRUD ──────────────────────────────────────────

@bp_gis.route("/layers", methods=["GET"])
@jwt_required()
def list_gis_layers():
    rows = query("""
        SELECT id, name, geojson, style, created_by, created_at
        FROM t_gis_layers ORDER BY created_at ASC
    """)
    return jsonify({"layers": rows})


@bp_gis.route("/layers/<int:lid>/style", methods=["PUT"])
@jwt_required()
def update_layer_style(lid):
    d     = request.get_json() or {}
    style = d.get("style", {})
    if not query("SELECT 1 FROM t_gis_layers WHERE id=%s", (lid,), one=True):
        return jsonify({"error": "Layer tidak ditemukan"}), 404
    execute("UPDATE t_gis_layers SET style=%s, updated_at=NOW() WHERE id=%s",
            (json.dumps(style), lid))
    return jsonify({"ok": True})


@bp_gis.route("/layers/<int:lid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_gis_layer(lid):
    if not query("SELECT 1 FROM t_gis_layers WHERE id=%s", (lid,), one=True):
        return jsonify({"error": "Layer tidak ditemukan"}), 404
    execute("DELETE FROM t_gis_layers WHERE id=%s", (lid,))
    return jsonify({"ok": True})


# ══════════════════════════════════════════════════════════════════════════════
# MONITORING per PETAK (realisasi Pengukuran / LHP / Penjualan) + Batas Petak
# ══════════════════════════════════════════════════════════════════════════════

_PETAK_LAYER = "batas_petak"
_PETAK_PROP_CANDIDATES = ["petak", "no_petak", "nama_petak", "nama", "kode_petak",
                          "id_petak", "blok_petak", "label"]


def _norm_petak(s):
    return (str(s or "").strip().upper().replace(" ", ""))


@bp_gis.route("/petak-geojson", methods=["GET"])
@jwt_required()
def get_petak_geojson():
    row = query("SELECT geojson, style FROM t_gis_layers WHERE name=%s ORDER BY id DESC LIMIT 1",
                (_PETAK_LAYER,), one=True)
    if not row:
        return jsonify({"geojson": None, "petak_key": None, "count": 0})
    gj = row["geojson"] if isinstance(row["geojson"], dict) else json.loads(row["geojson"])
    st = row["style"] if isinstance(row["style"], dict) else json.loads(row["style"] or "{}")
    feats = gj.get("features", []) if isinstance(gj, dict) else []
    return jsonify({"geojson": gj, "petak_key": st.get("petak_key"), "count": len(feats)})


@bp_gis.route("/petak-geojson", methods=["POST"])
@jwt_required()
@role_required("admin")
def upload_petak_geojson():
    """Upload GeoJSON batas petak. Terima file (multipart 'file') atau JSON body."""
    uid = get_jwt_identity()
    try:
        if "file" in request.files:
            gj = json.loads(request.files["file"].read().decode("utf-8"))
        else:
            body = request.get_json(silent=True) or {}
            gj = body.get("geojson") or body
    except Exception:
        return jsonify({"error": "File bukan JSON/GeoJSON valid"}), 400

    if not isinstance(gj, dict) or gj.get("type") != "FeatureCollection" \
            or not isinstance(gj.get("features"), list) or not gj["features"]:
        return jsonify({"error": "GeoJSON harus FeatureCollection dengan minimal 1 feature"}), 400

    # Deteksi property key untuk nama petak.
    props = gj["features"][0].get("properties", {}) or {}
    prop_lower = {k.lower(): k for k in props.keys()}
    petak_key = None
    for cand in _PETAK_PROP_CANDIDATES:
        if cand in prop_lower:
            petak_key = prop_lower[cand]; break
    if not petak_key and props:
        petak_key = list(props.keys())[0]   # fallback: property pertama

    style = {"petak_key": petak_key}
    # Singleton: hapus lama, simpan baru.
    execute("DELETE FROM t_gis_layers WHERE name=%s", (_PETAK_LAYER,))
    execute_returning(
        "INSERT INTO t_gis_layers (name, geojson, style, created_by) VALUES (%s,%s,%s,%s) RETURNING id",
        (_PETAK_LAYER, json.dumps(gj), json.dumps(style), uid))
    return jsonify({"ok": True, "count": len(gj["features"]), "petak_key": petak_key})


@bp_gis.route("/petak-geojson", methods=["DELETE"])
@jwt_required()
@role_required("admin")
def delete_petak_geojson():
    execute("DELETE FROM t_gis_layers WHERE name=%s", (_PETAK_LAYER,))
    return jsonify({"ok": True})


@bp_gis.route("/monitoring", methods=["GET"])
@jwt_required()
def gis_monitoring():
    """Agregat realisasi per petak: Pengukuran, LHP, Penjualan (vol + batang)."""
    tahun = request.args.get("tahun")
    tahun = int(tahun) if tahun else None

    def _yr(kol):
        return (f" AND EXTRACT(YEAR FROM {kol})=%s", [tahun]) if tahun else ("", [])

    y1, p1 = _yr("tanggal_pengukuran")
    ukur = query(f"""SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                     ROUND(SUM(volume_m3)::numeric,2)::float AS vol, COUNT(*)::int AS btg
                     FROM t_lhc_pengukuran WHERE petak IS NOT NULL{y1}
                     GROUP BY 1,2""", p1)
    y2, p2 = _yr("tanggal_lhp")
    lhp = query(f"""SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                    ROUND(SUM(volume_m3)::numeric,2)::float AS vol, COUNT(*)::int AS btg
                    FROM t_lhp_batang WHERE petak IS NOT NULL{y2}
                    GROUP BY 1,2""", p2)
    # Penjualan per petak: batang + potongan bucking -> petak dari batang induk.
    y3, p3 = _yr("p.tanggal_skshhk")
    y4, p4 = _yr("p.tanggal_skshhk")
    jual = query(f"""
        WITH j AS (
            SELECT l.petak AS petak, l.kode_blok AS kode_blok, p.volume_jual AS vol
            FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
            WHERE p.is_bucking=FALSE AND l.petak IS NOT NULL{y3}
            UNION ALL
            SELECT l.petak, l.kode_blok, p.volume_jual
            FROM t_penjualan p JOIN t_bucking b ON b.id_potongan=p.id_kayu
                 JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
            WHERE p.is_bucking=TRUE AND l.petak IS NOT NULL{y4}
        )
        SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
               ROUND(SUM(vol)::numeric,2)::float AS vol, COUNT(*)::int AS btg
        FROM j GROUP BY 1,2""", p3 + p4)

    out = {}
    def _merge(rows, pref):
        for r in rows:
            k = _norm_petak(r["petak"])
            o = out.setdefault(k, {"petak": r["petak"], "kode_blok": r["kode_blok"],
                                   "ukur_vol": 0.0, "ukur_btg": 0, "lhp_vol": 0.0,
                                   "lhp_btg": 0, "jual_vol": 0.0, "jual_btg": 0})
            o[f"{pref}_vol"] = r["vol"] or 0.0
            o[f"{pref}_btg"] = r["btg"] or 0
            if not o.get("kode_blok") or o["kode_blok"] == "-":
                o["kode_blok"] = r["kode_blok"]
    _merge(ukur, "ukur"); _merge(lhp, "lhp"); _merge(jual, "jual")
    return jsonify({"tahun": tahun, "petak": out})
