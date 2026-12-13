/**
 * Excel laporan pemasaran — dibuat dari objek laporan yang sama dengan PDF (domain `bangunLaporan`),
 * sehingga angka di berkas sama dengan yang tampil di layar.
 */
import * as XLSX from 'xlsx-js-style'
import type { LaporanPemasaran, LaporanStok } from './domain/pemasaran'

const KEPALA = { font: { bold: true, color: { rgb: '000000' } }, fill: { fgColor: { rgb: '8FAADC' } } }
const TOTAL = { font: { bold: true }, fill: { fgColor: { rgb: 'F1F5F9' } } }
const JUDUL = { font: { bold: true, sz: 12, color: { rgb: '1E3A5F' } } }
const ANGKA_2 = '#,##0.00'
const ANGKA_0 = '#,##0'

type Sel = string | number
/** Satu tabel di dalam sheet: baris (baris 0 = kepala), indeks baris total, dan format kolom angka. */
interface Tabel { rows: Sel[][]; total: number[]; format: Record<number, string> }

/** Satu sheet: judul di baris 1, lalu tabel-tabel berurutan dengan satu baris kosong di antaranya. */
function bangunSheet(judul: string, tabel: Tabel[], lebar: number[]): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {}
  const semua: Sel[][] = [[judul], []]
  const kepala: number[] = []
  const total: number[] = []
  const formatKolom: Record<number, string> = {}
  for (const t of tabel) {
    const awal = semua.length
    kepala.push(awal)
    t.rows.forEach(r => semua.push(r))
    t.total.forEach(i => total.push(awal + i))
    Object.entries(t.format).forEach(([k, f]) => { formatKolom[Number(k)] = f })
    semua.push([])
  }
  semua.forEach((baris, r) => baris.forEach((sel, c) => {
    const alamat = XLSX.utils.encode_cell({ r, c })
    const cell: XLSX.CellObject = typeof sel === 'number'
      ? { t: 'n', v: sel, z: formatKolom[c] ?? ANGKA_2 }
      : { t: 's', v: sel }
    if (r === 0) cell.s = JUDUL
    else if (kepala.includes(r)) cell.s = KEPALA
    else if (total.includes(r)) cell.s = TOTAL
    ws[alamat] = cell
  }))
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: semua.length - 1, c: lebar.length - 1 } })
  ws['!cols'] = lebar.map(w => ({ wch: w }))
  return ws
}

/** Tabel stok satu rentang diameter: kelas, lalu per kelompok jenis dengan baris jumlah. */
function tabelStok(s: LaporanStok): Tabel[] {
  const kelas: Tabel = {
    rows: [['Kelas diameter', 'Batang', 'Volume (m³)'], ...s.kelas.map(k => [k.kelas, k.batang, k.volume])],
    total: [], format: { 1: ANGKA_0, 2: ANGKA_2 },
  }
  const kelompok: Tabel = {
    rows: [
      ['Kelompok jenis', 'Batang utuh', 'Dari bucking', 'Total batang', 'Volume (m³)', 'Porsi (%)'],
      ...s.kelompok.map(k => [k.kelompok, k.batang_utuh, k.dari_bucking, k.batang, k.volume, s.volume > 0 ? (k.volume / s.volume) * 100 : 0]),
      ['Jumlah', s.batang - s.dari_bucking, s.dari_bucking, s.batang, s.volume, 100],
    ],
    total: [s.kelompok.length + 1], format: { 1: ANGKA_0, 2: ANGKA_0, 3: ANGKA_0, 4: ANGKA_2, 5: ANGKA_2 },
  }
  return [kelas, kelompok]
}

/** Buat berkas Excel (base64) dari laporan pemasaran. */
export function buatExcelBase64(l: LaporanPemasaran): string {
  const wb = XLSX.utils.book_new()
  const lebarStok = [28, 14, 14, 14, 14, 12]

  XLSX.utils.book_append_sheet(wb, bangunSheet(`Laporan Pemasaran Tahun ${l.tahun}`, [{
    rows: [
      ['Indikator', 'Nilai', 'Satuan'],
      ['Stok 40 cm up - batang', l.stok40.batang, 'batang'],
      ['Stok 40 cm up - volume', l.stok40.volume, 'm³'],
      ['Stok 30-39 cm - batang', l.stok30.batang, 'batang'],
      ['Stok 30-39 cm - volume', l.stok30.volume, 'm³'],
      [`Penjualan ${l.tahun} - volume`, l.nominal.volume, 'm³'],
      [`Penjualan ${l.tahun} - nominal`, l.nominal.nominal, 'Rp'],
      [`Nilai kontrak PO berlaku ${l.tahun} (kuota x harga)`, l.nominal.rencana, 'Rp'],
    ],
    total: [], format: { 1: ANGKA_2 },
  }], [36, 18, 12]), 'Ringkasan')

  XLSX.utils.book_append_sheet(wb, bangunSheet('Stok 40 cm up', tabelStok(l.stok40), lebarStok), 'Stok 40 cm up')
  XLSX.utils.book_append_sheet(wb, bangunSheet('Stok 30-39 cm (terpisah dari total 40 cm up)', tabelStok(l.stok30), lebarStok), 'Stok 30-39 cm')

  XLSX.utils.book_append_sheet(wb, bangunSheet(`Penjualan per bulan ${l.tahun}`, [{
    rows: [['Bulan', 'Volume (m³)'], ...l.bulan.map(b => [b.bulan, b.volume]), ['Total', l.bulan.reduce((t, b) => t + b.volume, 0)]],
    total: [l.bulan.length + 1], format: { 1: ANGKA_2 },
  }], [16, 16]), 'Penjualan per bulan')

  XLSX.utils.book_append_sheet(wb, bangunSheet('Nominal per buyer (juta Rp)', [{
    rows: [['Buyer', 'Nominal (juta Rp)', 'Rencana (juta Rp)'], ...l.buyer.map(b => [b.buyer, b.nominal_jt, b.rencana_jt])],
    total: [], format: { 1: ANGKA_2, 2: ANGKA_2 },
  }], [36, 18, 18]), 'Nominal per buyer')

  XLSX.utils.book_append_sheet(wb, bangunSheet('Volume per pembeli (m³)', [{
    rows: [['Pembeli', 'Meranti (m³)', 'RC (m³)', 'Total (m³)'], ...l.pembeli.map(p => [p.pembeli, p.meranti, p.rc, p.meranti + p.rc])],
    total: [], format: { 1: ANGKA_2, 2: ANGKA_2, 3: ANGKA_2 },
  }], [36, 16, 16, 16]), 'Volume per pembeli')

  const mu = l.mutasi
  const jm = (k: 'masuk' | 'bucking' | 'jual' | 'afkir') => mu.reduce((t, m) => t + m[k], 0)
  XLSX.utils.book_append_sheet(wb, bangunSheet(`Mutasi stok 40 cm up ${l.tahun} (m³)`, [{
    rows: [['Bulan', 'Stok awal', 'Masuk (LHP)', 'Bucking (±)', 'Terjual', 'Afkir/DKDS', 'Stok akhir'],
      ...mu.map(m => [m.label, m.awal, m.masuk, m.bucking, m.jual, m.afkir, m.akhir]),
      ...(mu.length ? [['Jumlah', mu[0].awal, jm('masuk'), jm('bucking'), jm('jual'), jm('afkir'), mu[mu.length - 1].akhir]] : [])],
    total: mu.length ? [mu.length + 1] : [], format: { 1: ANGKA_2, 2: ANGKA_2, 3: ANGKA_2, 4: ANGKA_2, 5: ANGKA_2, 6: ANGKA_2 },
  }], [12, 14, 14, 14, 14, 14, 14]), 'Mutasi stok')

  return XLSX.write(wb, { bookType: 'xlsx', type: 'base64' }) as string
}
