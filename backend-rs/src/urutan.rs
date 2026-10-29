//! Padanan `utils/urutan.py`: urutan tampil baku blok RKT & nomor LHP per sortimen.
//! Teks SQL harus identik dengan versi Python supaya urutan layar sama.

/// Ekspresi ORDER BY: KB (1) → KBS (2) → KBK (3) → lainnya (4), dari teks nomor LHP.
pub fn sql_urut_sortimen_lhp(col_no_lhp: &str) -> String {
    let c = format!("COALESCE({col_no_lhp}, '')");
    format!(
        "CASE WHEN {c} ~* 'LHP-KB/' THEN 1 WHEN {c} ~* 'LHP-KBS' THEN 2 \
         WHEN {c} ~* 'LHP-KBK' THEN 3 WHEN {c} ~* 'LHP-KB' THEN 1 ELSE 4 END"
    )
}

/// Klausa ORDER BY (tanpa kata 'ORDER BY') untuk daftar blok RKT: tahun RKT terbaru dulu,
/// lalu jenis hutan, blok biasa sebelum CO, lalu kode.
pub fn sql_urut_blok(col_kode: &str, col_tahun: Option<&str>) -> String {
    let co = format!("upper({col_kode}) ~ '(^|[-[:space:]])CO([-[:space:]]|$)'");
    let dari_kode = format!(
        "COALESCE(substring({col_kode} from '([0-9]{{4}})[^0-9]*$')::int, 0) \
         + CASE WHEN {co} THEN 1 ELSE 0 END"
    );
    let tahun = match col_tahun {
        Some(t) => format!(
            "COALESCE(NULLIF(regexp_replace({t}::text, '[^0-9]', '', 'g'), '')::int, {dari_kode})"
        ),
        None => dari_kode,
    };
    format!(
        "{tahun} DESC, substring({col_kode} from '^[A-Za-z]+') ASC NULLS LAST, \
         CASE WHEN {co} THEN 1 ELSE 0 END, {col_kode} COLLATE \"C\""
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sama_dengan_python() {
        // python -c "from utils.urutan import sql_urut_blok; print(sql_urut_blok('b.kode_blok','b.tahun_rkt'))"
        let py = "COALESCE(NULLIF(regexp_replace(b.tahun_rkt::text, '[^0-9]', '', 'g'), '')::int, \
COALESCE(substring(b.kode_blok from '([0-9]{4})[^0-9]*$')::int, 0) + CASE WHEN upper(b.kode_blok) ~ \
'(^|[-[:space:]])CO([-[:space:]]|$)' THEN 1 ELSE 0 END) DESC, substring(b.kode_blok from '^[A-Za-z]+') \
ASC NULLS LAST, CASE WHEN upper(b.kode_blok) ~ '(^|[-[:space:]])CO([-[:space:]]|$)' THEN 1 ELSE 0 END, \
b.kode_blok COLLATE \"C\"";
        assert_eq!(sql_urut_blok("b.kode_blok", Some("b.tahun_rkt")), py);
    }
}
