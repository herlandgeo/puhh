"""
Test utils/diameter.py — single source of truth kelas diameter & sortimen.
Aturan: <=19 -> '10-19 cm'/KBK · 20-29 -> '20-29 cm'/KBS ·
30-39/40-49/50-59 -> KB · >=60 -> '60 cm Up'/KB.
"""
import pytest

from utils.diameter import (
    kelas_from_diameter,
    sortimen_from_kelas,
    sortimen_from_diameter,
    enrich_row,
)


@pytest.mark.parametrize("d,expected", [
    (0, "10-19 cm"),
    (10, "10-19 cm"),
    (19, "10-19 cm"),      # batas atas inklusif
    (19.0, "10-19 cm"),
    (19.5, "20-29 cm"),    # >19 sudah naik kelas
    (20, "20-29 cm"),
    (29, "20-29 cm"),
    (30, "30-39 cm"),
    (39, "30-39 cm"),
    (40, "40-49 cm"),
    (49, "40-49 cm"),
    (50, "50-59 cm"),
    (59, "50-59 cm"),
    (59.9, "60 cm Up"),   # ambang integer: >59 sudah '60 cm Up' (kontrak helper)
    (60, "60 cm Up"),
    (120, "60 cm Up"),
])
def test_kelas_boundaries(d, expected):
    assert kelas_from_diameter(d) == expected


@pytest.mark.parametrize("bad", [None, "", "abc", object()])
def test_kelas_invalid_returns_empty(bad):
    assert kelas_from_diameter(bad) == ""


def test_kelas_accepts_numeric_string():
    assert kelas_from_diameter("45") == "40-49 cm"


@pytest.mark.parametrize("kelas,sortimen", [
    ("10-19 cm", "KBK"),
    ("20-29 cm", "KBS"),
    ("30-39 cm", "KB"),
    ("40-49 cm", "KB"),
    ("50-59 cm", "KB"),
    ("60 cm Up", "KB"),
    ("", ""),
    ("ngawur", ""),
])
def test_sortimen_from_kelas(kelas, sortimen):
    assert sortimen_from_kelas(kelas) == sortimen


@pytest.mark.parametrize("d,sortimen", [
    (15, "KBK"),
    (25, "KBS"),
    (35, "KB"),
    (70, "KB"),
])
def test_sortimen_from_diameter(d, sortimen):
    assert sortimen_from_diameter(d) == sortimen


def test_enrich_row_overwrites_stale_labels():
    # Kolom tersimpan sengaja salah → harus ditimpa dari diameter aktual.
    row = {"diameter_rata_cm": 45, "kelompok_diameter": "10-19 cm", "sortimen": "KBK"}
    out = enrich_row(row)
    assert out is row  # in-place
    assert out["kelompok_diameter"] == "40-49 cm"
    assert out["sortimen"] == "KB"


def test_enrich_row_none_is_safe():
    assert enrich_row(None) is None


def test_enrich_row_custom_keys():
    row = {"d": 25}
    enrich_row(row, diam_key="d", kelas_key="kd", sortimen_key="sf")
    assert row["kd"] == "20-29 cm"
    assert row["sf"] == "KBS"
