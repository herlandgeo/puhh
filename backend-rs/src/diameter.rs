//! Padanan `utils/diameter.py` (sumber tunggal kelas diameter & sortimen).
//! Kelas/sortimen selalu diturunkan dari diameter aktual, bukan kolom tersimpan yang bisa basi.

/// `sql_kelas_expr(col)`: kelas diameter dari kolom numerik.
pub fn sql_kelas_expr(col: &str) -> String {
    format!(
        "CASE
        WHEN {col} IS NULL THEN ''
        WHEN {col} <= 19 THEN '10-19 cm'
        WHEN {col} <= 29 THEN '20-29 cm'
        WHEN {col} <= 39 THEN '30-39 cm'
        WHEN {col} <= 49 THEN '40-49 cm'
        WHEN {col} <= 59 THEN '50-59 cm'
        ELSE '60 cm Up'
    END"
    )
}

/// `sql_sortimen_expr(col)`: KBK (≤19) / KBS (20-29) / KB (≥30).
pub fn sql_sortimen_expr(col: &str) -> String {
    format!(
        "CASE
        WHEN {col} IS NULL THEN ''
        WHEN {col} <= 19 THEN 'KBK'
        WHEN {col} <= 29 THEN 'KBS'
        ELSE 'KB'
    END"
    )
}
