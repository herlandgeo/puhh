"""
routes/gis.py - WebGIS SIPUHH v2
"""
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required
import io, json, math, re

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
    # Ringkas file sumber + daftar field.
    files_map, fieldset = {}, set()
    for f in feats:
        props = f.get("properties") or {}
        src = props.get("_src") or "(tanpa nama)"
        files_map[src] = files_map.get(src, 0) + 1
        for k in props:
            if k != "_src":
                fieldset.add(k)
    files = [{"name": n, "count": c} for n, c in sorted(files_map.items())]
    return jsonify({"geojson": gj, "petak_key": st.get("petak_key"),
                    "luas_key": st.get("luas_key"), "count": len(feats),
                    "files": files, "fields": sorted(fieldset)})


def _merc_inv(x, y):
    """Inverse Web Mercator (EPSG:3857/102100) -> [lng, lat] WGS84."""
    R = 6378137.0
    lng = (x / R) * (180.0 / math.pi)
    lat = (2.0 * math.atan(math.exp(y / R)) - math.pi / 2.0) * (180.0 / math.pi)
    return [round(lng, 7), round(lat, 7)]


def _walk_coords(coords, fn):
    """Terapkan fn([x,y]) rekursif ke seluruh koordinat (nested list)."""
    if not isinstance(coords, list):
        return coords
    if coords and isinstance(coords[0], (int, float)):
        return fn(coords)
    return [_walk_coords(c, fn) for c in coords]


def _first_xy(coords):
    while isinstance(coords, list) and coords and isinstance(coords[0], list):
        coords = coords[0]
    return coords if (isinstance(coords, list) and len(coords) >= 2) else None


def _esri_feature_to_geojson(f):
    """Konversi 1 feature Esri JSON -> GeoJSON Feature."""
    g = f.get("geometry") or {}
    props = f.get("attributes") or f.get("properties") or {}
    geom = None
    if "rings" in g:
        geom = {"type": "Polygon", "coordinates": g["rings"]}
    elif "paths" in g:
        geom = {"type": "LineString" if len(g["paths"]) == 1 else "MultiLineString",
                "coordinates": g["paths"][0] if len(g["paths"]) == 1 else g["paths"]}
    elif "x" in g and "y" in g:
        geom = {"type": "Point", "coordinates": [g["x"], g["y"]]}
    return {"type": "Feature", "properties": props, "geometry": geom}


def _normalize_fc(gj):
    """Ubah berbagai bentuk (GeoJSON Feature/Geometry, Esri JSON, list) -> FeatureCollection."""
    if isinstance(gj, list):
        gj = {"type": "FeatureCollection", "features": gj}
    if not isinstance(gj, dict):
        return None
    t = gj.get("type")
    # Esri JSON: punya 'features' dgn 'attributes'/'geometry.rings', atau 'geometryType'
    is_esri = ("geometryType" in gj) or (
        isinstance(gj.get("features"), list) and gj["features"]
        and (("attributes" in gj["features"][0]) or
             (isinstance(gj["features"][0].get("geometry"), dict) and
              any(k in gj["features"][0]["geometry"] for k in ("rings", "paths", "x")))))
    if is_esri:
        feats = [_esri_feature_to_geojson(f) for f in gj.get("features", [])]
        return {"type": "FeatureCollection", "features": [f for f in feats if f.get("geometry")]}
    if t == "FeatureCollection":
        return gj
    if t == "Feature":
        return {"type": "FeatureCollection", "features": [gj]}
    if t in ("Polygon", "MultiPolygon", "LineString", "MultiLineString", "Point", "MultiPoint"):
        return {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": gj}]}
    if t == "GeometryCollection":
        return {"type": "FeatureCollection",
                "features": [{"type": "Feature", "properties": {}, "geometry": g}
                             for g in gj.get("geometries", [])]}
    return None


def _utm_inv(easting, northing, zone, south):
    """Inverse UTM (WGS84) -> [lng, lat]. zone 1-60, south=hemisphere selatan."""
    a = 6378137.0; f = 1 / 298.257223563; e2 = f * (2 - f); k0 = 0.9996
    x = easting - 500000.0
    y = northing - (10000000.0 if south else 0.0)
    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    fp = (mu + (3*e1/2 - 27*e1**3/32) * math.sin(2*mu)
             + (21*e1**2/16 - 55*e1**4/32) * math.sin(4*mu)
             + (151*e1**3/96) * math.sin(6*mu)
             + (1097*e1**4/512) * math.sin(8*mu))
    e2p = e2 / (1 - e2)
    C1 = e2p * math.cos(fp)**2
    T1 = math.tan(fp)**2
    R1 = a * (1 - e2) / (1 - e2 * math.sin(fp)**2)**1.5
    N1 = a / math.sqrt(1 - e2 * math.sin(fp)**2)
    D = x / (N1 * k0)
    lat = fp - (N1 * math.tan(fp) / R1) * (D**2/2 - (5 + 3*T1 + 10*C1 - 4*C1**2 - 9*e2p)*D**4/24
              + (61 + 90*T1 + 298*C1 + 45*T1**2 - 252*e2p - 3*C1**2)*D**6/720)
    lon0 = math.radians((zone - 1) * 6 - 180 + 3)
    lon = lon0 + (D - (1 + 2*T1 + C1)*D**3/6
              + (5 - 2*C1 + 28*T1 - 3*C1**2 + 8*e2p + 24*T1**2)*D**5/120) / math.cos(fp)
    return [round(math.degrees(lon), 7), round(math.degrees(lat), 7)]


# Pilihan CRS -> fungsi transform titik [x,y] -> [lng,lat] WGS84 (None = identitas).
def _crs_fn(crs):
    crs = (crs or "auto").strip().lower()
    if crs in ("", "auto"):        return "auto"
    if crs in ("4326", "geographic", "wgs84"):  return None
    if crs in ("3857", "web_mercator", "webmercator", "mercator"):
        return lambda p: _merc_inv(p[0], p[1])
    m = re.match(r"^utm[ _-]?(\d{1,2})\s*([ns])$", crs)
    if m:
        zone = int(m.group(1)); south = m.group(2) == "s"
        return lambda p: _utm_inv(p[0], p[1], zone, south)
    return None   # tak dikenali -> anggap sudah WGS84


def _apply_crs(fc, crs):
    """Reproject seluruh fitur ke WGS84 sesuai CRS pilihan. 'auto' = deteksi Web Mercator."""
    fn = _crs_fn(crs)
    if fn == "auto":
        xy = None
        for f in fc["features"]:
            xy = _first_xy((f.get("geometry") or {}).get("coordinates"))
            if xy: break
        if xy and (abs(xy[0]) > 180 or abs(xy[1]) > 90):
            fn = lambda p: _merc_inv(p[0], p[1]); crs = "web_mercator"
        else:
            return None
    if fn is None:
        return "wgs84"
    for f in fc["features"]:
        g = f.get("geometry")
        if g and "coordinates" in g:
            g["coordinates"] = _walk_coords(g["coordinates"], fn)
    return crs


@bp_gis.route("/petak-geojson", methods=["POST"])
@jwt_required()
@role_required("admin")
def upload_petak_geojson():
    """Upload batas petak. Terima GeoJSON standar, Esri JSON (ArcGIS), atau Feature
    tunggal; auto-reproject Web Mercator -> WGS84. File (multipart 'file') / JSON body."""
    uid = get_jwt_identity()
    # Bisa banyak file (getlist) atau JSON body. Semua fitur digabung.
    feats = []
    try:
        files = request.files.getlist("file") if request.files else []
        if files:
            for fs in files:
                raw = fs.read().decode("utf-8-sig")      # buang BOM
                fcx = _normalize_fc(json.loads(raw))
                if fcx:
                    for f in fcx["features"]:
                        if f.get("geometry"):
                            f.setdefault("properties", {})
                            f["properties"]["_src"] = fs.filename   # jejak nama file
                            feats.append(f)
        else:
            body = request.get_json(silent=True) or {}
            fcx = _normalize_fc(body.get("geojson") or body)
            if fcx:
                feats += [f for f in fcx["features"] if f.get("geometry")]
    except Exception:
        return jsonify({"error": "File bukan JSON valid (cek format / encoding)"}), 400

    if not feats:
        return jsonify({"error": "Format tak dikenali. Pakai GeoJSON FeatureCollection atau Esri JSON (ArcGIS) dgn minimal 1 feature."}), 400

    gj = {"type": "FeatureCollection", "features": feats}

    crs = request.form.get("crs") if request.form else None
    if not crs and not request.files:
        crs = (request.get_json(silent=True) or {}).get("crs")
    reproj = _apply_crs(gj, crs or "auto")

    mode = (request.form.get("mode") if request.form else None) or "append"

    # Ambil layer existing (untuk mode append + jaga petak_key).
    prev = query("SELECT geojson, style FROM t_gis_layers WHERE name=%s ORDER BY id DESC LIMIT 1",
                 (_PETAK_LAYER,), one=True)
    prev_key = prev_luas = None
    if prev:
        st = prev["style"] if isinstance(prev["style"], dict) else json.loads(prev["style"] or "{}")
        prev_key = st.get("petak_key"); prev_luas = st.get("luas_key")
        if mode == "append":
            pg = prev["geojson"] if isinstance(prev["geojson"], dict) else json.loads(prev["geojson"])
            gj["features"] = (pg.get("features", []) if isinstance(pg, dict) else []) + gj["features"]

    # Field dipilih user (opsional). Kalau kosong: pertahankan existing / auto-deteksi.
    req_petak = (request.form.get("petak_key") or "").strip() if request.form else ""
    req_luas  = (request.form.get("luas_key") or "").strip() if request.form else ""

    petak_key = req_petak or (prev_key if (mode == "append" and prev_key) else None)
    if not petak_key:
        props = feats[0].get("properties", {}) or {}
        prop_lower = {k.lower(): k for k in props.keys()}
        for cand in _PETAK_PROP_CANDIDATES:
            if cand in prop_lower:
                petak_key = prop_lower[cand]; break
        if not petak_key and props:
            petak_key = list(props.keys())[0]

    luas_key = req_luas or (prev_luas if (mode == "append" and prev_luas) else None)
    if not luas_key:
        props = feats[0].get("properties", {}) or {}
        prop_lower = {k.lower(): k for k in props.keys()}
        for cand in ("luas", "luas_ha", "luas_m2", "area", "area_ha", "shape_area",
                     "shape__area", "st_area", "hektar", "ha"):
            if cand in prop_lower:
                luas_key = prop_lower[cand]; break

    execute("DELETE FROM t_gis_layers WHERE name=%s", (_PETAK_LAYER,))
    execute_returning(
        "INSERT INTO t_gis_layers (name, geojson, style, created_by) VALUES (%s,%s,%s,%s) RETURNING id",
        (_PETAK_LAYER, json.dumps(gj), json.dumps({"petak_key": petak_key, "luas_key": luas_key}), uid))
    return jsonify({"ok": True, "count": len(gj["features"]), "added": len(feats),
                    "petak_key": petak_key, "luas_key": luas_key, "reprojected": reproj, "mode": mode})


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
