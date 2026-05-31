"""Test utils/auth_helper.py — hashing password & hierarki role."""
from utils.auth_helper import hash_password, check_password, ROLE_LEVEL


def test_hash_roundtrip_correct_password():
    h = hash_password("Rahasia123!")
    assert check_password("Rahasia123!", h) is True


def test_hash_rejects_wrong_password():
    h = hash_password("Rahasia123!")
    assert check_password("salah", h) is False


def test_hash_is_salted_unique():
    # bcrypt pakai salt acak → dua hash dari plaintext sama harus beda.
    assert hash_password("sama") != hash_password("sama")


def test_check_password_on_garbage_hash_returns_false():
    # Hash rusak tidak boleh melempar exception (lihat try/except di helper).
    assert check_password("apa pun", "bukan-hash-bcrypt") is False


def test_role_level_ordering():
    assert ROLE_LEVEL["viewer"] < ROLE_LEVEL["operator"] < ROLE_LEVEL["admin"] < ROLE_LEVEL["superadmin"]


def test_role_level_values():
    assert ROLE_LEVEL == {"viewer": 1, "operator": 2, "admin": 3, "superadmin": 4}
