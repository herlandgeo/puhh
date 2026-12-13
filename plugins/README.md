# Plugin Aplikasi PUHH&IN

Paket siap pasang ada di folder **`plugins/paket/`**. Plugin = satu berkas **`.puhhplugin`** yang dipasang superadmin di **Pengaturan → Plugin Aplikasi →
Tambah dari berkas**, lalu diberi izin per user (**Izin user**). Menu **Plugin** hanya tampil untuk
user berizin (dan superadmin).

## Isi paket

Paket adalah ZIP berisi dua berkas:

| Berkas | Isi |
|---|---|
| `manifest.json` | `id` (huruf kecil/angka/-), `nama`, `versi`, `pembuat`, `deskripsi`, `layanan` |
| `index.html` | Seluruh tampilan & logika plugin dalam SATU berkas (JS/CSS disisipkan) |

Contoh `manifest.json`:

```json
{
  "id": "data-ukur",
  "nama": "Data Ukur Kayu Bulat",
  "versi": "1.0.0",
  "pembuat": "Tim PUHH",
  "deskripsi": "…",
  "layanan": ["penyimpanan", "lhc", "master", "pengajuan:pengukuran", "info"]
}
```

Memasang paket dengan `id` yang sama = memperbarui plugin itu (izin user tetap).

## Keamanan — apa yang bisa & tidak bisa dilakukan plugin

Plugin berjalan di iframe ter-sandbox: tidak bisa membaca token/cookie aplikasi, tidak bisa memakai
jaringan (`fetch` diblokir CSP), dan tidak membawa kode server. Satu-satunya jalan ke data adalah
**layanan bawaan** lewat SDK `src/puhh.ts`, dan hanya layanan yang tercantum di `manifest.layanan`
(ditampilkan ke superadmin sebelum memasang).

| Layanan | Metode SDK | Keterangan |
|---|---|---|
| `info` | `puhh.info.pengguna()`, `puhh.info.status()` | nama & role user; status online + LHC tersimpan |
| `penyimpanan` | `puhh.simpan.daftar/ambil/tulis/hapus(koleksi, …)` | dokumen JSON di perangkat (SQLite), per plugin & per user, **bisa offline** |
| `lhc` | `puhh.lhc.blok()`, `.sinkron(blok[])`, `.cari({cari,petak,blok})`, `.ambil(barcode)` | sinkron butuh online; cari/ambil dari salinan di perangkat (offline) |
| `master` | `puhh.master.jenis()`, `.tpn()` | dari salinan sinkron |
| `pengajuan:pengukuran` | `puhh.pengajuan.kirim('pengukuran', baris, ref)`, `.daftar()`, `.tarik(id)` | data **tidak** langsung masuk: superadmin Periksa → Setujui/Tolak di menu Plugin |
| `kayu` | `panggil('kayu.cari', {ids:[…]})` (≤ 500), `('kayu.sinkron')`, `('kayu.status')`, `('kayu.qr', {ids})` | batang Pengukuran & pohon LHC menurut ID batang atau barcode (barcode pohon = semua batangnya); offline memakai salinan di perangkat dari `kayu.sinkron`; `kayu.qr` = gambar QR (data URL) untuk pratinjau |
| `printer` | `panggil('printer.daftar')`, `('printer.kirim', {device, data})`, `('printer.baca', {device})` | ZPL ke Zebra Browser Print `127.0.0.1:9100` di laptop itu; **aplikasi desktop saja** (web = 404). Contoh: `plugins/printer-label` (HTML biasa, `node build.mjs`) |

Plugin **tidak bisa** menambah, mengubah, atau menghapus data utama secara langsung. Kebutuhan baru
(mis. membaca data penjualan, atau tujuan pengajuan lain) = tambah layanan di aplikasi
(`backend-rs/src/plugin_host.rs` + daftar `LAYANAN` di `plugin_app.rs`).

Baris `pengajuan:pengukuran` memakai kolom templat unggah Pengukuran: `id_batang, tanggal_pengukuran,
blok_rkt, petak, kode_tpn, jenis, id_barcode, no_pohon, panjang, diameter_pangkal, diameter_ujung,
diameter_rata, volume, keterangan, kontraktor, gr, pct_gr, vol_gr` — dan diperiksa dengan aturan yang
sama persis dengan unggah Pengukuran.

## Membuat plugin baru

1. Salin folder `data-ukur` (mis. jadi `plugins/nama-plugin`), ubah `manifest.json`.
2. Tulis tampilan di `src/main.tsx` (TypeScript + React; React diambil dari `frontend/node_modules`).
   `src/puhh.ts` (SDK) disalin apa adanya.
3. Periksa tipe: `node ../../frontend/node_modules/typescript/bin/tsc -p .`
4. Bangun: `node build.mjs` → `plugins/paket/<id>-<versi>.puhhplugin`
5. Pasang lewat Pengaturan → Plugin Aplikasi → Tambah dari berkas, lalu atur Izin user.

Pakai `confirm()`/`alert()` bawaan boleh di dalam plugin (iframe diberi `allow-modals`); unduh berkas
lewat `unduhTeks()` di SDK.
