# Rencana Migrasi Backend Flask → Rust

Keputusan 2026-10-30: backend API penuh pindah ke Rust (`backend-rs/`, axum + sqlx).
UI tetap TypeScript. Container memakai Podman.

## Ruang lingkup

| | Ukuran saat mulai |
|---|---|
| Endpoint Flask | ±397 (`backend/routes/*.py` + `app.py`) |
| Kode routes | ±21,6 rb baris |
| Kode services | ±16 rb baris (59 impor `openpyxl`, 20 impor `docx`) |
| Sudah di Rust | auth (login/refresh/logout/me), guard role/edit/industri, token & CSRF kompatibel |

## Prinsip

1. **Bertahap, aplikasi tetap jalan.** Rust menjadi *pintu depan*: rute yang sudah
   diporting dilayani Rust, sisanya diteruskan apa adanya ke Flask (proxy cadangan).
   Pemindahan per **endpoint**, bukan per berkas — endpoint berat (unggah/unduh Excel)
   boleh tertinggal di Flask sementara saudaranya sudah pindah.
2. **Paritas jawaban.** Frontend tidak diubah. JSON Rust harus sama dengan Flask setelah
   di-parse:
   - `NUMERIC` → **string** (Flask mengirim `Decimal` sebagai `str`, mis. `"12.3400"`).
   - `DATE`/`TIMESTAMP` → format HTTP Flask: `"Fri, 30 Oct 2026 00:00:00 GMT"`.
   - `TIMESTAMPTZ` → diubah ke UTC lalu format yang sama.
   - `JSON/JSONB` → objek; enum Postgres → teks; `NULL` → `null`.
   - Pesan galat (`{"error": ...}`) dan kode status sama persis.
3. **Perilaku sampingan ikut.** Setiap koneksi menyetel `sipuhh.user_id` (trigger audit
   migrasi 0046); permintaan tulis yang berhasil dicatat ke `audit_log` (`tabel='api'`)
   seperti `catat_aktivitas`; singgahan `@singgah` dibuang setelah tulis berhasil.
4. **Skema tetap milik Alembic** sampai Flask mati. Rust tidak membuat migrasi sendiri.
5. **Uji paritas wajib** sebelum sebuah endpoint dialihkan di produksi: skrip memanggil
   endpoint yang sama di Flask (5000) dan Rust (5001) dengan token yang sama, lalu
   membandingkan JSON hasil parse (`backend-rs/tests/paritas.py`).

## Dokumen baku tetap Python (opsi b)

Pratinjau dan unduhan yang **wajib sesuai templat baku** tidak ditulis ulang di Rust.
Pustaka Rust tidak bisa membuka lalu mengisi berkas `.xlsx`/`.docx` templat dengan
setia (gaya, sel gabung, cetak, gambar kop), jadi risikonya tidak sepadan.

Tetap di **layanan dokumen Python** (Flask yang menyusut, hanya rute ini):

| Keluaran | Berkas |
|---|---|
| LMKB Excel + pratinjau (perusahaan & industri) | `lmkb_excel_service.py`, `lmkb_industri_service.py` |
| BAP / Lampiran BAPB Excel + pratinjau | `bap_excel_service.py`, `bap_preview_service.py`, `routes/bap.py` |
| Rekap SKSHHK (memuat templat) | `rekap_excel_service.py` |
| Cetak HTML dari templat | `cetak_html_service.py` |
| Word/.docx + editor templat | `template_renderer.py`, `template_generator.py`, `docx_service.py`, `routes/template.py` |
| Konversi PDF (office) | `office_pdf_service.py`, `routes/preview.py` |
| Formulir industri ITCI.FRM.* | `industri_form_service.py` |

Laporan Excel **tanpa templat** (dibangun dari kode, mis. Sipashut, pemanenan, trend
mingguan, rekap bulanan 11 sheet, ekspor daftar) boleh pindah ke Rust
(`rust_xlsxwriter`) di Fase 5, **setelah** hasilnya dibandingkan sel per sel dengan
keluaran Python. Bila ada keraguan sebuah laporan dianggap baku, laporan itu tetap Python.

## Fase

| Fase | Isi | Selesai bila |
|---|---|---|
| **1** | Pintu depan Rust + proxy cadangan ke Flask · lapisan DB generik (baris → JSON ala Flask, `sipuhh.user_id`) · catat aktivitas · `permission_required` · modul **master** (JSON CRUD) | Vite diarahkan ke Rust, semua layar jalan, uji paritas master lulus |
| 2 | customer/PO (termasuk `validasi_blok`, nominal berjenjang), dashboard, audit, admin/user, auth sisa (quick-login, ping/online, setup) | paritas lulus |
| 3 | Transaksi: LHC, pengukuran, LHP, bucking, stapel, penarikan, penjualan (`resolve_stok`, `SELECT FOR UPDATE`, unique index) | uji race penjualan di DB uji |
| 4 | Portal Industri (JSON), QR/scan, GIS, mobile, laporan JSON (LMKB layar, PSDH, rekap) | paritas lulus |
| 5 | Excel tanpa templat → `rust_xlsxwriter` | banding sel per sel lulus |
| 6 | Flask dipangkas jadi layanan dokumen saja; produksi (Podman compose + nginx) menunjuk Rust | Flask tidak melayani rute non-dokumen |
| 7 | Tauri: Rust backend tertanam di proses aplikasi; sidecar Python hanya untuk dokumen | installer baru diuji |

## Kemajuan

| Tanggal | Hasil |
|---|---|
| 2026-10-30 | Fase 1 bagian baca: pintu depan Rust + proxy cadangan ke Flask (termasuk metode yang belum diporting), baris→JSON ala Flask (NUMERIC persis `str(Decimal)`, tanggal `http_date`), 13 GET `/api/master/*` pindah. `tests/paritas.py` 24/24 sama terhadap Flask. `/api/master/dropdown` 1,14 s → 0,13 s (6 kueri serentak). Ditemukan & diperbaiki: `/api/master/blok-terpakai` selalu 500 di Flask (`SELECT DISTINCT` + `ORDER BY` berekspresi). |
| 2026-10-30 | Fase 1 tulis: 25 POST/PUT/DELETE `/api/master/*` pindah (`master_tulis.rs`) + `permission_required` (`izin.rs`) + `sipuhh.user_id` per koneksi/transaksi + catat aktivitas `audit_log` (`aktivitas.rs`, jawaban proxy dilewati supaya tak ganda). `tests/paritas_tulis.py` di DB uji: **56/56 sama** (jawaban, isi tabel, audit_log api + trigger, sinkron blok/jenis/kelompok). |
| 2026-10-30 | Fase 2 (sebagian): `/api/audit/*` JSON (daftar, detail, tabel, statistik, riwayat dokumen) + `/api/dashboard/*` JSON (overview 14 kueri serentak, alert, search, trend mingguan). `tests/paritas.py` **52/52 sama**. Ekspor Excel/PDF keduanya tetap Flask. Pelajaran: rute statis (`/audit/export`) harus didaftarkan eksplisit ke proxy bila Rust punya `/{id}` di jalur yang sama — Flask `<int:>` tidak cocok dengan teks, axum `{id}` cocok. |
| 2026-10-30 | Fase 2: `/api/customer/*` penuh — baca (`customer.rs`: daftar, detail, rekap PO + pelacakan tahap harga perpanjangan, blok, perpanjangan, dropdown, lokasi, peringatan PO; kueri per PO serentak) dan tulis (`customer_tulis.rs`: customer, PO, rincian blok + `validasi_blok`, perpanjangan, lokasi). Paritas: baca **69/69**, tulis **96/96** (termasuk rekap PO nyata 890 penjualan dengan 2 perpanjangan: 8 baris tahap, pemasukan Rp 1.065.747 identik). |
| 2026-10-30 | Fase 2: manajemen user (`user.rs`: `/api/auth/users`, `user` POST/PUT/DELETE, `user/{id}/password`, `ping`, `online`, `setup`) + admin JSON (`admin.rs`: `landing-config`, `landing-audio-toggle`, `rekap-ttd-signature` GET, `config/github`, `tables`, `permissions` GET/PUT). `/api/auth/me` Rust diperbaiki: `last_login` kini `http_date` (sebelumnya teks Postgres). Paritas: baca **82/82**, tulis **133/133** (termasuk bcrypt silang Flask↔Rust untuk ganti password sendiri, matriks izin & `t_app_config` dikembalikan setelah uji). Tetap Flask: unggah berkas admin, query editor, backup ZIP, quick-login/token perangkat. `_pastikan_kolom_online` (ALTER TABLE) sengaja tidak ditiru — kolom dari migrasi 0051. |
| 2026-10-30 | Fase 2: auth lengkap & **aktif bawaan** (`RS_AUTH=0` untuk kembali ke Flask): login kini menerbitkan token perangkat, `quick-login` (rotasi validator, sliding 90 hari, hapus bila kedaluwarsa/akun nonaktif), `forget-device`; batas laju per rute (login 10, quick-login 20 per 5 menit). `tests/paritas_auth.py` **semua sama**, termasuk pemakaian silang (token perangkat/cookie refresh/access terbitan Flask dipakai di Rust dan sebaliknya). Ditemukan & diperbaiki di Rust: galat CSRF harus "Token tidak ada" (flask-jwt-extended → `unauthorized_loader`), cookie logout `Expires` 1970 + `HttpOnly` tanpa `Max-Age`, tulis tanpa token memakai `sipuhh.user_id` kosong (koneksi pool bisa membawa milik pemakai sebelumnya). Paritas baca 82/82, tulis 133/133. |
| 2026-10-30 | **Fase 3 dimulai — LHC** (`lhc.rs`, `diameter.rs`): `GET /api/lhc` (berhalaman + filter kelas/sortimen hasil hitung), `/rekap` (7 kueri serentak), `/blok-list`, `DELETE /api/lhc/{id}` (+ `audit_log` manual ala `json.dumps(default=str)`: `db::baris_ke_json_str_py`), `DELETE /api/lhc/hapus-blok`. Impor/templat tetap Flask. Paritas baca **95/95**, tulis **145/145** (hapus per id/blok, hak akses admin/viewer, isi `t_lhc`, jejak audit). Stack dev Podman kini memuat Rust sebagai pintu depan. |
| 2026-10-30 | **Insiden uji tulis ke produksi** (lihat CLAUDE.md → *Testing*): Rust lokal gagal bind :5001 karena container dev memakai port itu dan tersambung ke Supabase produksi; skenario tulis jalur Rust mendarat di produksi. Dibersihkan (data uji dihapus, `github_repo` dipulihkan; satu user uji Nonaktif tersisa karena FK `audit_log`). Pencegahan: `pastikan_db_uji()` di `paritas_tulis.py`/`paritas_auth.py` menolak jalan kecuali Flask **dan** Rust terbukti membaca DB uji; stack dev Podman bawaan memakai DB uji (`SIPUHH_PROD=1` untuk produksi). |
| 2026-10-30 | **Fase 3 — stapel meter** (`stapel.rs`, `py.rs` bertambah `arg_int`/`bulat2`/`ada`/`strip_atau_kosong`): pengukuran, LHP, penjualan, stok-petak, rekap, ringkasan (CRUD penuh; `/template` & `/upload` tetap Flask). `bulat2` = `round(x,2)` Python (seri → genap). Paritas baca **117/117**, tulis **183/183**, auth semua sama, `cargo test` hijau. Dev lokal pindah ke task VS Code (`scripts/jalan.ps1`) + DB uji di PostgreSQL 18 Windows (container Podman/Rancher ditinggalkan; lihat CLAUDE.md → *Dev*). |
| 2026-10-30 | **Fase 3 — bucking** (`bucking.rs`, `galat.rs` = padanan `ramah()`): daftar, detail batang induk, rekap (5 kueri serentak), statistik, simpan (POST per potongan **tanpa transaksi** seperti Flask: tiap potongan INSERT sendiri, galat dilaporkan per potongan dengan kalimat `ramah`, `vol_akumulasi` tetap bertambah walau INSERT gagal, bypass batas volume untuk superadmin, `audit_log` manual + trigger), hapus potongan (transaksi; induk kembali `AKTIF` bila potongan habis). `/template`, `/export`, `/upload` tetap Flask. Paritas baca **138/138**, tulis **212/212** (27 langkah bucking: 6 jenis galat per potongan, batas volume, bypass superadmin, hapus bertahap, isi `t_bucking`/`t_lhp_batang`, jejak audit). Perubahan Flask yang ditiru termasuk `per_kelompok` rekap yang dihitung tapi tak pernah dikirim (tidak dikerjakan di Rust). |
| 2026-10-31 | **Fase 3 — LHP (sebagian)** (`lhp.rs`): baca — daftar (filter, urut, kelas diameter berganda), `stats`, `rekap` (8 kueri serentak), detail, `next-id`, `lhc-pending`; tulis — tambah, ubah (volume/`vol_gr` dihitung ulang), void (mengembalikan status pengukuran LHC), `batch`. Tetap Flask: `stok` (±300 baris), ekspor/templat/unggah, `generate-dari-lhc`, `generate-dari-pengukuran` (transaksi + `SELECT FOR UPDATE`); rute statis itu didaftarkan eksplisit ke proxy supaya `GET /{id}` tidak menelannya. Paritas baca **194/194**, tulis **253/253**. Temuan: (1) `audit()` manual di `routes/lhp.py` tak pernah menulis apa pun (`json.dumps(Decimal/datetime)` gagal dan ditelan) → Rust tidak menulis audit manual; jejak hanya dari trigger. (2) Ringkasan `audit_log` Flask dibuat SESUDAH view dan memakai objek JSON yang sudah dimutasi view → handler Rust melaporkan kunci tambahan lewat `aktivitas::KolomTambahan`. (3) sqlx selalu membuka sesi `TimeZone=UTC`; DB uji Windows memakai zona OS (UTC+8) → `ALTER DATABASE sipuhh_uji SET timezone TO 'UTC'` (ada di `restore_db_uji.ps1`), seperti produksi (Supabase = UTC). Beda yang disengaja: `detail` galat INSERT di `batch` = pesan server saja (Flask: `str(e)` psycopg2 memuat potongan SQL). |
| 2026-10-31 | **LHP — stok** (`lhp.rs::stok`): batang utuh AKTIF + potongan bucking AKTIF, per blok, per kontraktor, per kontraktor × kelas diameter, paginasi terpisah (`page_b`/`page_p`), daftar no LHP. Setiap kueri membawa `Param`-nya sendiri (urutan parameter `pb + pp` di Flask rawan salah urut, jadi tiap SQL hanya memakai parameter yang dirujuknya). Paritas baca **206/206**, tulis **253/253**. Sisa LHP di Flask: ekspor/templat/unggah dan `generate-dari-lhc` / `generate-dari-pengukuran`. Perbedaan yang disengaja tercatat: galat server 500 (Flask HTML, Rust JSON) — `paritas.py` membandingkan statusnya saja, seperti `paritas_tulis.py`. |
| 2026-10-31 | **LHP — generate** (`lhp.rs::generate`): `generate-dari-lhc` dan `generate-dari-pengukuran` (transaksi, nomor urut dari baris berprefiks terakhir `FOR UPDATE`, savepoint per item, status pengukuran, galat per item `ramah`). Paritas tulis **270/270** (termasuk barcode ganda → savepoint, batas 500, nomor lanjutan). **Uji balapan** (`tests/balapan_gen.py`: dua permintaan bersamaan, prefiks baru): Flask dan Rust sama-sama **kehilangan satu item per putaran** (23 dari 24 berhasil). Sebab: `FOR UPDATE` tidak mengunci apa pun bila belum ada baris berprefiks itu, sehingga dua transaksi mengambil nomor yang sama; PK mencegah data ganda, tetapi satu batang gagal dengan "Data yang sama sudah ada". Rust diperbaiki dengan `pg_advisory_xact_lock(hashtext(prefix))` → **24/24** di setiap putaran. **Flask juga diperbaiki** (`routes/lhp.py`, `generate_dari_lhc` dan `generate_dari_pengukuran`, kunci yang sama): 24/24. Perbedaan yang disengaja: hasil balapan Rust vs Flask. |
| 2026-10-31 | **Penarikan — tahap 1** (`penarikan.rs`): daftar (filter petak/blok/tanggal/bulan/tahun, berhalaman), `petak-list`, `lhc-summary`, `kelas-diameter`, tulis `t_penarikan_kayu` (buat dengan pengisian dari Rencana Operasional dan pemetaan kontraktor, ubah, hapus), `history`. Audit manual + trigger seperti Flask; konverter audit `baris_ke_json_iso` (isoformat, NUMERIC → float). Paritas tulis **291/291**, baca **206/206**. **Flask diperbaiki lebih dulu**: `_audit` gagal pada `Decimal` → PUT/DELETE tersimpan di DB tetapi menjawab 500 dan tanpa jejak audit (`routes/penarikan.py::_serialize`). Belum: `rekap-pengukuran` (+download), `neraca` (+download), `klaim/*`, `tidak-diukur/*`, `rencana-petak`, `petak-rencana`, seluruh Excel/unggah, `bap-excel`, `belum-klaim`. |
| 2026-10-31 | **Penarikan — tahap 2 (sebagian)**: `petak-rencana` (rencana operasional, cadangan data lapangan) dan `rencana-petak` (detail satu petak). Paritas baca **215/215**, tulis **291/291**. Sisa di Flask: `klaim/*`, `neraca` (+unduh), `tidak-diukur/*`, `rekap-pengukuran` (+unduh), `belum-klaim`, seluruh Excel/unggah, `bap-excel`. |
| 2026-10-31 | **Penarikan — klaim** (`penarikan.rs`): `klaim/resolve`, daftar `klaim` (filter petak/blok/tanggal/kelas/cari, total), buat `klaim` (dilewati bila tidak ditemukan atau sudah diklaim, default tanggal dan periode), hapus `klaim/{id}`. `resolve` memakai `tanggal_klaim::text` (format `str(date)` Python, bukan HTTP). Paritas tulis **308/308**, baca **215/215**. Sisa di Flask: `klaim/export` (Excel), `neraca` (+unduh), `tidak-diukur/*`, `rekap-pengukuran` (+unduh), `belum-klaim`, seluruh Excel/unggah, `bap-excel`. |
| 2026-10-31 | **Penarikan — neraca** (`penarikan.rs::neraca`): satu SQL dengan empat CTE dan satu `Param` (placeholder dipakai ulang, tidak perlu disusun dua kali seperti Flask), `nilai_selisih` diterjemahkan termasuk perlakuan `None`/nol, total dibulatkan 2 desimal. Paritas baca **223/223** (109 petak nyata pada 2025), tulis **308/308**. Sisa di Flask: `neraca/download` (Excel), `klaim/export`, `tidak-diukur/*`, `rekap-pengukuran` (+unduh), `belum-klaim`, seluruh Excel/unggah, `bap-excel`. |
| 2026-10-31 | **Penarikan — tidak-diukur** (`penarikan.rs`): daftar (filter tahun/blok/petak, total pohon), buat (blok default dari Rencana Operasional, validasi petak/tanggal/jumlah), ubah, hapus. Tanpa audit manual (seperti Flask; trigger DB yang mencatat). Paritas tulis **328/328**, baca **223/223**. Sisa di Flask: `tidak-diukur/template` dan `/upload` (Excel), `rekap-pengukuran` (+unduh), `belum-klaim`, `klaim/export`, `neraca/download`, seluruh Excel/unggah, `bap-excel`. |
| 2026-10-31 | **Penarikan — rekap-pengukuran (JSON)** (`penarikan.rs::rekap_klaim`): satu fungsi dengan CTE `dasar`/`tr`/`grup`, selisih kumulatif per periode via subquery, daftar periode tanpa filter, total dibulatkan. Dipisah dari handler agar unduhan Excel bisa memakai ulang. Paritas baca **230/230** (32 petak nyata), tulis **328/328**. Sisa di Flask: `rekap-pengukuran/download` (Excel), `belum-klaim` (hanya Excel, sudah diteruskan), `klaim/export`, `neraca/download`, `tidak-diukur/template|upload`, seluruh Excel/unggah, `bap-excel`. |
| 2026-10-31 | **Pengukuran — tahap 1** (`pengukuran.rs`): daftar berhalaman (filter blok/kelompok/diameter/kontraktor/TPn/tanggal/belum LHP/belum buku ukur/cari), `options`, `set-tpn`, `cari-bulk`, `hapus-bulk` (terhapus = jumlah ID dikirim, seperti Flask), `hapus-blok` (admin), `hapus/{id}` dengan audit seperti `audit_log` helper (data lama `str()`, galat audit ditelan). Paritas tulis **351/351** (termasuk uji peran admin). Sisa di Flask: `template`, `upload`, `export` (Excel), `rekap`, seluruh `buku-ukur/*`. |
| 2026-10-31 | **Pengukuran — rekap (JSON)** (`pengukuran.rs::rekap`): tujuh agregat dengan satu `Param` dan filter bersama (`saring_dasar`, juga dipakai daftar). Paritas baca **235/235**, tulis **351/351**. Sisa di Flask: `template`, `upload`, `export` (Excel), seluruh `buku-ukur/*`. |
| 2026-10-31 | **Pengukuran — buku ukur** (`pengukuran.rs`): daftar (DISTINCT ON per ID, berhalaman, batas 2000), rekap, lookup (akhiran `.NN` dibuang), buat (409 duplikat, tanggal lewat `parse_tgl` port: format teks + serial Excel), batch (dilewati bila sudah ada, galat per baris maks 10), ubah (tanggal tak terbaca → NULL, tanpa galat seperti Flask), hapus. Paritas tulis **376/376**; rekap diverifikasi back-to-back (identik). Tanpa rekap di harness karena membaca seluruh tabel. Sisa pengukuran di Flask: `template`, `upload`, `export` (Excel). |
| 2026-10-31 | **Excel — klaim/export** (`laporan_xlsx.rs`, crate `rust_xlsxwriter`): padanan `klaim_excel_service.py`, satu sheet per blok+petak, logo, sel gabung, nomor urut dan total tetap RUMUS. Paritas per sel lewat `tests/paritas_xlsx.py` (5 kasus: semua, blok, cari, diameter, kosong): **SEMUA SAMA** (nilai/rumus, format angka, font, latar, sel gabung, cetak, gambar). Toleransi konversi piksel: lebar ≤0,8 karakter, tinggi ≤0,3 pt. Sisa Excel di Flask: lainnya (rekap, neraca, template, unggah, export pengukuran, `bap-excel`). |
| 2026-10-31 | **Excel — rekap-pengukuran/download** (`laporan_xlsx.rs::rekap_xlsx`): padanan `penarikan_rekap_service.py` (kop dan logo 2,22 cm, header bertingkat, selisih sebagai RUMUS `=IF(H-I)`, total SUM, catatan, tanda tangan dari `m_petugas`). Paritas per sel 11 kasus (klaim 5 + rekap 6): **SEMUA SAMA**. Logo dipasang lewat helper `pasang_logo` (kompensasi DPI gambar). Sisa Excel di Flask: neraca (+unduh), belum-klaim, template/unggah, export pengukuran, LMKB, BAP, SKSHHK, dan lainnya; Word dan PDF belum ada di Rust. |
| 2026-10-31 | **Excel — neraca/download** (`laporan_xlsx.rs::neraca_xlsx`): padanan `neraca_excel_service.py` (19 kolom berkelompok, status berwarna, 4 kolom selisih dan baris total sebagai RUMUS, 4 keterangan). Data neraca dipakai bersama JSON lewat `ambil_neraca`. Paritas per sel 19 kasus (klaim 5, rekap 6, neraca 8): **SEMUA SAMA** (109 petak pada 2025). Excel di Rust: `klaim/export`, `rekap-pengukuran/download`, `neraca/download`. Sisa di Flask: belum-klaim, template/unggah, export pengukuran, LMKB, BAP, SKSHHK, dll.; Word dan PDF belum ada di Rust. |
| 2026-10-31 | **Excel — rekap-pengukuran/belum-klaim** (`penarikan.rs::belum_klaim_export`): batang pengukuran yang belum diklaim, memakai penulis klaim dengan judul berbeda (`klaim_xlsx` kini menerima judul). Paritas per sel 25 kasus (klaim 5, rekap 6, neraca 8, belum klaim 6): **SEMUA SAMA** (berkas penuh 212 sheet). Excel di Rust: `klaim/export`, `rekap-pengukuran/download`, `rekap-pengukuran/belum-klaim`, `neraca/download`. |
| 2026-10-31 | **Excel — pengukuran/export** (`laporan_xlsx.rs::pengukuran_xlsx`, handler di `pengukuran.rs`): daftar kayu bulat pengukuran, 20 kolom, kop 4 baris, filter sama dengan daftar. **TOTAL volume kini rumus `=SUM(O6:O…)`** (sebelumnya angka mati) di Flask dan Rust. Paritas per sel 32 kasus: **SEMUA SAMA** (10.744 baris). Excel di Rust: klaim/export, rekap-pengukuran/download, belum-klaim, neraca/download, pengukuran/export. |
| 2026-10-31 | **Excel — tiga templat unggah** (`templat_xlsx.rs`): `penarikan/template` (+ lembar Daftar Petak, Daftar Kontraktor, Petunjuk), `penarikan/tidak-diukur/template` (+ Daftar Jenis), `pengukuran/template` (tanggal contoh sebagai tanggal Excel, area isi 30 baris). Paritas per sel 35 kasus: **SEMUA SAMA**. Judul templat pengukuran digabung A1:Q1 padahal 18 kolom (perilaku Flask ditiru). Pembanding menormalkan orientasi bawaan (portrait). Sisa di Flask: unggah (penarikan, tidak-diukur, pengukuran: baca Excel/CSV), `bap-excel`, LMKB, BAP, SKSHHK, Excel modul lain, Word, PDF. |
| 2026-10-31 | **Unggah Excel/CSV — tiga endpoint** (`unggah.rs`, `unggah_pengukuran.rs`, `penarikan.rs`): `penarikan/upload`, `penarikan/tidak-diukur/upload`, `pengukuran/upload` (xlsx dan csv). Pembaca xlsx memakai `calamine` tetapi meniru openpyxl: tipe sel Python (bilangan bulat vs desimal, `str()`), tanggal (6 format), `int(float())`, sheet aktif (`activeTab`), dan `max_row` dibaca dari XML sheet supaya baris kosong ber-gaya ikut dihitung dilewati seperti Flask. Pengukuran: `repr()` Python di pesan galat, `hitung_vol` dengan aritmetika bulat eksak (setara `Decimal` ROUND_HALF_UP), CSV (BOM, latin-1, pemisah otomatis, kutip, kolom ekstra → 500 seperti Flask), pencocokan LHC dan pembatalan seluruh unggahan, `str(e)` psycopg2 dengan DETAIL/HINT. `ON CONFLICT DO NOTHING` tetap dihitung berhasil. Paritas `tests/paritas_unggah.py`: **64/64 sama** (penarikan 17, tidak-diukur 15, pengukuran 32): jawaban JSON + isi tabel sesudah tiap unggahan. Tersisa sedikit: pesan galat Python untuk berkas zip rusak selain "bukan zip" tidak identik. Excel/Word/PDF lain tetap di Flask. |

DB uji: PostgreSQL 18 Windows `sipuhh_uji` (127.0.0.1:5433), backup 28 Okt + Alembic 0055 (lihat CLAUDE.md → *DB uji lokal*).

Sisa Fase 1: unggah/templat Excel master (tetap Flask sampai Fase 5), lalu Vite/nginx default ke Rust setelah dicoba di layar.

Perbedaan yang disengaja: batas laju login terlampaui → Rust menjawab JSON `{"error": ...}` 429, Flask halaman HTML 429; galat basis data (mis. bentrok unik) → Rust menjawab JSON `{"error": ...}` 500, Flask halaman HTML 500. `sync-kelompok` 8 UPDATE berbasis himpunan, bukan N×8.

## Peta pustaka

| Python | Rust |
|---|---|
| Flask / blueprint | axum `Router` |
| psycopg2 pool + RealDictCursor | sqlx `PgPool` + `db::baris_ke_json` |
| flask-jwt-extended | `jwt.rs` + `guard.rs` (sudah) |
| flask-limiter | `auth::Limiter` (sudah, login) |
| bcrypt | `bcrypt` (sudah) |
| openpyxl (tanpa templat) | `rust_xlsxwriter` (tulis) · `calamine` (baca unggahan) |
| openpyxl/docxtpl (templat) | **tetap Python** |
| smtplib (email) | `lettre` |
| urllib (GitHub, Fonnte) | `reqwest` |

## Jalan berdampingan (pengembangan)

```bash
# Flask tetap di 5000
cd backend && python run_server.py
# Rust pintu depan di 5001, meneruskan yang belum diporting ke FLASK_URL
cd backend-rs && cargo run
# Vite memakai Rust
cd frontend && set VITE_API_TARGET=http://localhost:5001 && npm run dev
```

## Risiko

- **Singgahan dua proses**: tulis lewat Rust tidak membuang singgahan Flask (dan
  sebaliknya). Umur singgahan 20 detik; diterima selama transisi (gunicorn 2 worker pun
  sudah tidak berbagi singgahan).
- **Format angka**: bila sebuah route Flask memakai `::float` di SQL, Rust otomatis ikut
  (FLOAT8 → angka JSON). Jangan "merapikan" tipe di Rust — itu mengubah kontrak frontend.
- **Unggahan Excel** (template/unggah TPn, tarif, rencana operasional) tetap Flask sampai
  Fase 5.
