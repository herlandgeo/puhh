/**
 * Tipe data bersama halaman.
 *
 * `Rec` = satu baris/objek dari API Flask apa adanya. Sengaja longgar (`any`
 * per kolom): skema jawaban API belum diketik satu per satu, dan halaman lama
 * membaca kolomnya langsung. Ganti dengan interface khusus saat sebuah layar
 * dirapikan — mulailah dari yang paling sering salah.
 */
export type Rec = Record<string, any>
