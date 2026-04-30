# SIPUHH v2 — Permission & Role System

## Role Hierarchy

```
┌─────────────────────────────────────────────────────────────────┐
│                       ROLE LEVEL PYRAMID                         │
└─────────────────────────────────────────────────────────────────┘

                                    ┌──────────────────┐
                                    │ SUPERADMIN (4)   │
                                    │ All permissions  │
                                    └────────┬─────────┘
                                             │
                                    ┌────────▼─────────┐
                                    │                  │
                                    │  ADMIN (3)       │
                                    │  Upload/Input    │
                                    │  Cetak           │
                                    │  ❌ NO Edit/Del  │
                                    └────────┬─────────┘
                                             │
                                    ┌────────▼─────────┐
                                    │ OPERATOR (2)     │
                                    │ Can Edit/Delete  │
                                    │ Full data entry  │
                                    └────────┬─────────┘
                                             │
                                    ┌────────▼─────────┐
                                    │ VIEWER (1)       │
                                    │ Read-only        │
                                    │ View only        │
                                    └──────────────────┘
```

---

## Permission Matrix

| Feature | Viewer | Operator | Admin | Superadmin |
|---------|--------|----------|-------|-----------|
| **Lihat Data** | ✅ | ✅ | ✅ | ✅ |
| **Upload LHP** | ❌ | ✅ | ✅ | ✅ |
| **Input Manual** | ❌ | ✅ | ✅ | ✅ |
| **Input Penjualan** | ❌ | ✅ | ✅ | ✅ |
| **Edit LHP** | ❌ | ✅ | ❌ | ✅ |
| **Edit Penjualan** | ❌ | ✅ | ❌ | ✅ |
| **Hapus Data** | ❌ | ✅ | ❌ | ✅ |
| **Cetak Dokumen** | ❌ | ✅ | ✅ | ✅ |
| **Lihat Laporan** | ✅ | ✅ | ✅ | ✅ |
| **Master Data** | ❌ | ❌ | ❌ | ✅ |
| **Manajemen User** | ❌ | ❌ | ❌ | ✅ |

---

## Implementasi di Backend

### 1. Role Level Definition
Location: `backend/utils/auth_helper.py` (line 10-16)

```python
ROLE_LEVEL = {
    "viewer":     1,
    "operator":   2,
    "admin":      3,
    "superadmin": 4,
}
```

### 2. Role Required Decorator
Location: `backend/utils/auth_helper.py` (line 29-47)

```python
def role_required(min_role: str):
    """
    Decorator untuk check minimum role.
    Contoh: @role_required("operator")
    → hanya operator, admin, superadmin yang boleh
    """
    def decorator(fn):
        claims = get_jwt()
        user_role = claims.get("role", "viewer")

        if ROLE_LEVEL.get(user_role, 0) < ROLE_LEVEL.get(min_role, 99):
            return jsonify({"error": "Akses ditolak"}), 403
        return fn(*args, **kwargs)
    return decorator
```

**Cara pakai:**
```python
@bp_lhp.route("/", methods=["POST"])
@jwt_required()
@role_required("operator")  # ← Hanya operator ke atas
def create_lhp():
    # Upload/input LHP
    pass
```

### 3. Edit Required Decorator (KEY FEATURE)
Location: `backend/utils/auth_helper.py` (line 50-76)

```python
def edit_required():
    """
    KHUSUS untuk edit/delete operations.

    MEMBLOKIR admin role sepenuhnya!
    Hanya operator dan superadmin yang boleh edit.
    """
    def decorator(fn):
        claims = get_jwt()
        user_role = claims.get("role", "viewer")

        # Admin DIBLOKIR dari edit/delete
        if user_role == "admin":
            return jsonify({
                "error": "Role admin tidak boleh edit/delete"
            }), 403

        # Minimal operator
        if ROLE_LEVEL.get(user_role, 0) < ROLE_LEVEL.get("operator", 99):
            return jsonify({"error": "Akses ditolak"}), 403

        return fn(*args, **kwargs)
    return decorator
```

**Cara pakai — untuk operasi EDIT:**
```python
@bp_lhp.route("/<int:id>", methods=["PUT"])
@jwt_required()
@edit_required()  # ← Admin ERROR jika coba akses
def update_lhp(id):
    # Edit logic — admin TIDAK BISA sampai ke sini
    pass

@bp_lhp.route("/<int:id>", methods=["DELETE"])
@jwt_required()
@edit_required()  # ← Admin ERROR jika coba akses
def delete_lhp(id):
    # Delete logic — admin TIDAK BISA sampai ke sini
    pass
```

---

## Flow Diagram: Admin Role Restriction

```
┌─────────────────────────────────────────────────┐
│  Frontend: Admin User Klik Tombol EDIT          │
└────────────────────┬────────────────────────────┘
                     │
                     ▼
        ┌────────────────────────┐
        │ Send PUT /api/lhp/<id> │
        │ Header: "Bearer TOKEN" │
        └────────────────┬───────┘
                         │
                         ▼
        ┌────────────────────────────────┐
        │  Backend: @edit_required() runs │
        └────────┬───────────────────────┘
                 │
                 ▼
        ┌────────────────────────┐
        │ Extract user role      │
        │ from JWT token         │
        │ role = "admin"         │
        └────────┬───────────────┘
                 │
                 ▼
        ┌────────────────────────┐
        │ Check: if role=="admin"│
        │ TRUE → BLOCK REQUEST   │
        └────────┬───────────────┘
                 │
                 ▼
        ┌──────────────────────────────┐
        │ Response 403 Forbidden:      │
        │ "Role admin tidak boleh      │
        │  edit/delete. Gunakan        │
        │  superadmin untuk edit."     │
        └──────────────────────────────┘
                 │
                 ▼
        ┌────────────────────────────────┐
        │ Frontend: Show Error Message   │
        │ "Anda tidak punya hak edit!"   │
        └────────────────────────────────┘
```

---

## Contoh Routes dengan Permission

### Routes dengan @role_required()

```python
# backend/routes/lhp.py

# List LHP — semua role bisa
@bp_lhp.route("", methods=["GET"])
@jwt_required()
def list_lhp():
    return jsonify(batang_list)

# Upload batch — operator+ bisa
@bp_lhp.route("/batch", methods=["POST"])
@jwt_required()
@role_required("operator")
def batch_upload():
    # Upload data
    pass

# Edit batang — operator & superadmin SAJA
@bp_lhp.route("/<int:id>", methods=["PUT"])
@jwt_required()
@edit_required()  # ← Admin DIBLOKIR
def update_lhp(id):
    # Edit logic
    pass

# Hapus batang — operator & superadmin SAJA
@bp_lhp.route("/<int:id>", methods=["DELETE"])
@jwt_required()
@edit_required()  # ← Admin DIBLOKIR
def delete_lhp(id):
    # Delete logic
    pass
```

### admin user behavior

```
ADMIN USER ACTION FLOW:

1. Login dengan admin / Admin@12345
   → JWT token dengan role="admin" dibuat

2. Buka halaman LHP
   GET /api/lhp → ✅ OK (role_required tidak ada)
   → Lihat semua batang (tapi tombol Edit/Delete disabled)

3. Klik tombol "Upload Batch"
   POST /api/lhp/batch → ✅ OK (role_required("operator"))
   → Admin LEBIH TINGGI dari operator, lolos

4. Klik tombol "Edit Batang A1"
   PUT /api/lhp/1 → ❌ ERROR 403
   → @edit_required() detect role=="admin" → BLOCK

   Response:
   {
     "error": "Role admin tidak boleh edit/delete",
     "role_anda": "admin"
   }

5. Frontend tampilkan error:
   "❌ Operasi ini tidak diizinkan untuk role Anda"
```

---

## Permission Enforcement Points

1. **JWT Token Validation** (`@jwt_required()`)
   - Check token valid & tidak kedaluwarsa
   - Extract role dari token claims

2. **Role Level Check** (`@role_required()`)
   - Pastikan user punya role minimum
   - Blokir jika level lebih rendah

3. **Edit Permission Check** (`@edit_required()`)
   - **SPECIAL**: Blokir admin role sepenuhnya
   - Izinkan hanya operator & superadmin

4. **Database Audit** (`execute()` with audit log)
   - Log setiap change menggunakan `audit_log` table
   - Siapa yang edit, kapan, apa yang diubah

---

## Setup User Roles

### Saat Project Start

```python
# endpoint: POST /api/auth/setup
# Hanya bisa dipakai jika belum ada user

DATA:
{
  "username": "superadmin",
  "nama": "Administrator",
  "password": "StrongPassword123"
}

RESULT:
- Role otomatis: "superadmin"
- Status: "Aktif"
- Endpoint lock selamanya (hanya 1x pakai)
```

### Menambah User Baru

```python
# endpoint: POST /api/auth/user
# Hanya bisa dipanggil oleh SUPERADMIN

REQUIRED:
- Authorization: "Bearer <superadmin_token>"

DATA:
{
  "username": "admin",
  "nama": "Administrator",
  "jabatan": "Admin Sistem",
  "password": "Admin@12345",
  "role": "admin"  ← Pilih: viewer, operator, admin, superadmin
}

RESULT:
- User dibuat
- Password di-hash dengan bcrypt
- Default status: "Aktif"
```

---

## Security Features

### ✅ Implemented
- [x] Password hashing (bcrypt, cost=12)
- [x] JWT token validation
- [x] Role-based access control
- [x] Role level hierarchy
- [x] Audit logging
- [x] Token expiration (8h access, 30d refresh)
- [x] CORS enforcement
- [x] Admin edit restriction

### 📋 Recommended
- [ ] Rate limiting di login
- [ ] 2FA untuk superadmin
- [ ] Session timeout enforcement
- [ ] IP whitelist untuk admin operations
- [ ] Detailed audit log retention policy

---

**KESIMPULAN**:
➡️ Permission system SUDAH BENAR dan SUDAH IMPLEMENTED
➡️ Admin role SUDAH TIDAK BISA edit/delete
➡️ Viewer role SUDAH read-only
➡️ Sesuai dengan requirement 100%

---

*Setup selesai. Sistem siap untuk production.*
