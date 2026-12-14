import { describe, expect, it } from 'vitest'
import {
  angka, badanPerpanjangan, badanPo, bangunLaporan, poKeInput, ppKeInput, validasiPerpanjangan, tglInput, fmtTgl, lengkapiKelas, nominalPerBuyer, pecahKontrak, persenTercapai, poBerlaku, rencanaBaris, rencanaBuyer, realisasiPo, ringkasKontrak, ringkasPerKelompok, saringBatang,
  sisaKontrak, validasiBuyer, validasiHarga, validasiPo,
  type PoInput, type PoRealisasi, type StokBatang, type StokData,
} from '../../../../plugins/pemasaran/src/domain/pemasaran'

const PO_KOSONG: PoInput = {
  no_po_kontrak: 'PO-1', tgl_mulai: '2026-01-01', tgl_berakhir: '2026-12-31',
  volume_meranti_m3: '100', volume_rc_m3: '50', harga_meranti_rp: '2500000', harga_rc_rp: '1800000', harga_ki_rp: '',
}

describe('stok ≥ 40 cm', () => {
  it('kelas diameter selalu tiga baris (40-49, 50-59, 60 up), kelas kosong = nol', () => {
    expect(lengkapiKelas([{ kelas: '60 cm up', batang: 5, volume: '7.5' }])).toEqual([
      { kelas: '40-49 cm', batang: 0, volume: 0 },
      { kelas: '50-59 cm', batang: 0, volume: 0 },
      { kelas: '60 cm up', batang: 5, volume: 7.5 },
    ])
  })
  it('menggabungkan batang utuh dan bucking per kelompok jenis', () => {
    const hasil = ringkasPerKelompok([
      { kelompok_jenis: 'Meranti', asal: 'batang', batang: 4, volume: '10.5' },
      { kelompok_jenis: 'Meranti', asal: 'bucking', batang: 2, volume: 3 },
      { kelompok_jenis: 'RC', asal: 'batang', batang: 1, volume: 2 },
    ])
    expect(hasil).toEqual([
      { kelompok: 'Meranti', batang: 6, batangUtuh: 4, dariBucking: 2, volume: 13.5 },
      { kelompok: 'RC', batang: 1, batangUtuh: 1, dariBucking: 0, volume: 2 },
    ])
  })

  it('menyaring batang tanpa membedakan huruf, dan kosong = semua', () => {
    const rows: StokBatang[] = [
      { id: 'A1', asal: 'batang', kelompok_jenis: 'Meranti', no_lhp: 'LHP-9', id_barcode: 'BC-77', diameter: 45, volume: 1 },
      { id: 'B2', asal: 'bucking', kelompok_jenis: 'RC', no_lhp: null, id_barcode: null, diameter: 40, volume: 1 },
    ]
    expect(saringBatang(rows, '')).toHaveLength(2)
    expect(saringBatang(rows, 'bc-7')).toEqual([rows[0]])
    expect(saringBatang(rows, 'lhp-9')).toEqual([rows[0]])
    expect(saringBatang(rows, 'tidakada')).toEqual([])
  })
})

describe('validasi buyer & kontrak', () => {
  it('buyer wajib kode dan nama', () => {
    expect(validasiBuyer({ kode_customer: ' ', nama_customer: '' })).toEqual({
      kode_customer: 'Kode buyer wajib diisi', nama_customer: 'Nama buyer wajib diisi',
    })
    expect(validasiBuyer({ kode_customer: 'PB-9', nama_customer: 'PT X' })).toEqual({})
  })

  it('PO valid tanpa galat (harga KI kosong dianggap 0)', () => {
    expect(validasiPo(PO_KOSONG)).toEqual({})
  })

  it('PO menolak nomor kosong, harga negatif, dan berakhir sebelum mulai', () => {
    const g = validasiPo({ ...PO_KOSONG, no_po_kontrak: '', harga_rc_rp: '-1', tgl_berakhir: '2025-06-01' })
    expect(g.no_po_kontrak).toBeDefined()
    expect(g.harga_rc_rp).toBe('Harus angka ≥ 0')
    expect(g.tgl_berakhir).toBe('Tanggal berakhir sebelum tanggal mulai')
  })

  it('perubahan harga harus angka ≥ 0 dan tidak boleh kosong', () => {
    expect(validasiHarga({ harga_meranti_rp: '1000', harga_rc_rp: '0', harga_ki_rp: '500,5' })).toEqual({})
    const g = validasiHarga({ harga_meranti_rp: '', harga_rc_rp: '-3', harga_ki_rp: 'abc' })
    expect(Object.keys(g).sort()).toEqual(['harga_ki_rp', 'harga_meranti_rp', 'harga_rc_rp'])
  })

  it('badan PO: kosong jadi 0, koma jadi titik, keterangan kosong jadi null', () => {
    expect(badanPo({ ...PO_KOSONG, volume_rc_m3: '12,5', harga_ki_rp: '' })).toEqual({
      no_po_kontrak: 'PO-1', tgl_mulai: '2026-01-01', tgl_berakhir: '2026-12-31',
      volume_meranti_m3: 100, volume_rc_m3: 12.5, harga_meranti_rp: 2500000, harga_rc_rp: 1800000, harga_ki_rp: 0,
      keterangan: null,
    })
  })
})

describe('format', () => {
  it('angka dari teks dan tanggal', () => {
    expect(angka('12,75')).toBe(12.75)
    expect(angka(null)).toBe(0)
    expect(angka('bukan')).toBe(0)
    expect(fmtTgl('2026-03-10')).toBe('10 Mar 2026')
    expect(fmtTgl('2026-03-10T08:00:00Z')).toBe('10 Mar 2026')
    expect(fmtTgl(null)).toBe('—')
    expect(fmtTgl('Tue, 27 Oct 2026 00:00:00 GMT')).toBe('27 Okt 2026')
  })
})

describe('realisasi & rencana kontrak', () => {
  const po: PoRealisasi = {
    id: 1, no_po_kontrak: 'PO-1', tgl_mulai: null, tgl_berakhir: null, status_po: 'Aktif',
    volume_kontrak_meranti: 100, volume_meranti: 40, volume_kontrak_rc: 50, volume_rc: 60,
    harga_meranti_rp: 2000, harga_rc_rp: 1000, pemasukan_blok: '150000',
  }

  it('sisa tidak pernah negatif dan persen dibatasi 0–100', () => {
    expect(sisaKontrak(100, 40)).toBe(60)
    expect(sisaKontrak(50, 60)).toBe(0)
    expect(persenTercapai(40, 100)).toBe(40)
    expect(persenTercapai(150, 100)).toBe(100)
    expect(persenTercapai(10, 0)).toBe(0)
  })

  it('tanpa perpanjangan: satu baris, rencana = sisa × harga (RC sudah lewat kontrak → 0)', () => {
    const b = pecahKontrak({ ...po, volume_kontrak_meranti_awal: 100, volume_kontrak_rc_awal: 50 }, [])
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ kontrak_meranti: 100, realisasi_meranti: 40, kontrak_rc: 50, realisasi_rc: 60 })
    expect(rencanaBaris(b[0])).toBe(60 * 2000)
  })

  it('mutasi masuk/keluar ikut tahapnya: kontrak awal atau perpanjangan', () => {
    // 50 keluar dari kontrak awal (mutasi PO −50, perpanjangan tanpa mutasi)
    const pp = [{ id: 4, id_po: 1, judul: 'Addendum I', tgl_mulai: null, tgl_berakhir: null, volume_meranti_m3: 30, volume_rc_m3: 0, keterangan: null }]
    const keluar = pecahKontrak({ ...po, volume_kontrak_meranti_awal: 100, volume_kontrak_rc_awal: 0, volume_meranti: 40, volume_rc: 0, mutasi_meranti: -50 }, pp)
    expect(keluar.map(x => x.kontrak_meranti)).toEqual([50, 30])
    expect(ringkasKontrak(keluar, 0).sisa).toBe(40)
    // 25 dari kontrak awal pindah ke addendum baru (kuota kepala 0) di PO yang sama: bersih PO 0
    const addendum = [{ id: 7, id_po: 1, judul: 'Addendum II', tgl_mulai: null, tgl_berakhir: null, volume_meranti_m3: 0, volume_rc_m3: 0, keterangan: null, harga_meranti_rp: 3000, mutasi_meranti: 25 }]
    const pindah = pecahKontrak({ ...po, volume_kontrak_meranti_awal: 100, volume_kontrak_rc_awal: 0, volume_meranti: 90, volume_rc: 0, mutasi_meranti: 0 }, addendum)
    expect(pindah.map(x => x.kontrak_meranti)).toEqual([75, 25])
    expect(pindah.map(x => x.realisasi_meranti)).toEqual([75, 15])
    expect(rencanaBaris(pindah[1])).toBe(10 * 3000)
  })

  it('awal + perpanjangan dipisah seperti daftar Kontrak; realisasi diisi berurutan, lebih masuk baris terakhir', () => {
    // kuota rekap 1185 (blok khusus perpanjangan) tetapi daftar = awal 100 + kepala perpanjangan 30 + 0
    const b = pecahKontrak({ ...po, volume_kontrak_meranti: 1185, volume_kontrak_meranti_awal: 100, volume_kontrak_rc_awal: 50, volume_meranti: 140, volume_rc: 20 }, [
      { id: 9, id_po: 1, judul: 'Addendum II', tgl_mulai: null, tgl_berakhir: null, volume_meranti_m3: null, volume_rc_m3: null, keterangan: null },
      { id: 4, id_po: 1, judul: 'Addendum I', tgl_mulai: null, tgl_berakhir: null, volume_meranti_m3: 30, volume_rc_m3: '10', keterangan: null, harga_meranti_rp: 3000 },
    ])
    expect(b.map(x => x.label)).toEqual(['PO-1', '↳ Addendum I', '↳ Addendum II'])
    expect(b.map(x => x.realisasi_meranti)).toEqual([100, 30, 10])
    expect(b.map(x => x.realisasi_rc)).toEqual([20, 0, 0])
    expect(b.map(x => x.harga_meranti)).toEqual([2000, 3000, 2000])
    const r = ringkasKontrak(b, 150000)
    expect(r.kontrak).toBe(100 + 50 + 30 + 10)
    expect(r.realisasi).toBe(160)
    expect(r.sisa).toBe(30 + 10)
    expect(r.rencana).toBe(30 * 1000 + 10 * 1000)
    expect(r.pemasukan).toBe(150000)
  })

  it('nilai kontrak per tahun = PO yang masa berlakunya beririsan dengan tahun itu', () => {
    expect(poBerlaku({ tgl_mulai: '2025-06-25', tgl_berakhir: '2026-05-31' }, 2026)).toBe(true)
    expect(poBerlaku({ tgl_mulai: '2024-11-01', tgl_berakhir: '2024-12-31' }, 2026)).toBe(false)
    expect(poBerlaku({ tgl_mulai: null, tgl_berakhir: null }, 2026)).toBe(true)
    const c = { pos: [
      { tgl_mulai: '2026-04-20', tgl_berakhir: '2027-01-20', total_rencana_nominal: 5e6 },
      { tgl_mulai: '2024-11-01', tgl_berakhir: '2024-12-31', total_rencana_nominal: 9e6 },
    ] }
    expect(rencanaBuyer(c, 2026)).toBe(5e6)
    expect(nominalPerBuyer([{ customer: 'X', total_nominal: 0, pos: [] }, { customer: 'Y', total_nominal: 1e6, ...c }], 2026))
      .toEqual([{ buyer: 'Y', nominal_jt: 1, rencana_jt: 5 }])
  })

})

describe('ubah PO & perpanjangan', () => {
  it('PO tersimpan jadi isian formulir lalu badan yang sama', () => {
    const i = poKeInput({ no_po_kontrak: 'PO-9', tgl_mulai: '2026-01-01T00:00:00', tgl_berakhir: null,
      volume_meranti_m3: '100.50', volume_rc_m3: null, harga_meranti_rp: 2500000, harga_rc_rp: '0', harga_ki_rp: null, keterangan: null })
    expect(i.tgl_mulai).toBe('2026-01-01')
    expect(i.volume_rc_m3).toBe('')
    expect(badanPo(i)).toMatchObject({ volume_meranti_m3: 100.5, volume_rc_m3: 0, harga_meranti_rp: 2500000, tgl_berakhir: null })
  })
  it('perpanjangan: judul wajib, volume ≥ 0, tanggal urut; badan membawa blok', () => {
    const g = validasiPerpanjangan({ ...ppKeInput(), volume_rc_m3: '-1', tgl_mulai: '2026-05-01', tgl_berakhir: '2026-04-01' })
    expect(Object.keys(g).sort()).toEqual(['judul', 'tgl_berakhir', 'volume_rc_m3'])
    const b = badanPerpanjangan({ ...ppKeInput(), judul: ' Addendum I ', volume_meranti_m3: '50,5' })
    expect(b).toEqual({ judul: 'Addendum I', tgl_mulai: null, tgl_berakhir: null, volume_meranti_m3: 50.5, volume_rc_m3: 0, keterangan: null, harga_meranti_rp: null, harga_rc_rp: null, blok: [] })
  })
  it('tanggal server (RFC) jadi isian tanggal; harga baru butuh volume tambahan', () => {
    expect(tglInput('Fri, 05 Dec 2025 00:00:00 GMT')).toBe('2025-12-05')
    expect(tglInput('2025-12-05T00:00:00')).toBe('2025-12-05')
    expect(tglInput(null)).toBe('')
    const i = { ...ppKeInput(), judul: 'A', harga_meranti_rp: '748000' }
    expect(Object.keys(validasiPerpanjangan(i))).toEqual(['harga_meranti_rp'])
    expect(badanPerpanjangan({ ...i, volume_meranti_m3: '10' }).harga_meranti_rp).toBe(748000)
  })
  it('tarif per blok: dibaca, divalidasi, dikirim', () => {
    const i = ppKeInput({
      id: 1, id_po: 2, judul: 'A', tgl_mulai: null, tgl_berakhir: null, volume_meranti_m3: '100.0000', volume_rc_m3: null, keterangan: null,
      blok: [{ kode_blok: 'TPTJ', volume_meranti_m3: '60.0000', harga_meranti_rp: '2500000', harga_rc_rp: null }],
    })
    expect(validasiPerpanjangan(i)).toEqual({})
    expect(badanPerpanjangan(i).blok).toEqual([{
      kode_blok: 'TPTJ', keterangan: null, volume_meranti_m3: 60, volume_rc_m3: null, volume_ki_m3: null,
      harga_meranti_rp: 2500000, harga_rc_rp: null, harga_ki_rp: null,
    }])
    i.blok[0].volume_meranti_m3 = '101'
    expect(validasiPerpanjangan(i).blok).toContain('Meranti')
  })
})

describe('blok khusus perpanjangan', () => {
  it('sudah termasuk PO (tidak dipecah); harga efektif & pemasukan PO dipakai', () => {
    const po: PoRealisasi = {
      id: 18, no_po_kontrak: 'K-1', tgl_mulai: null, tgl_berakhir: null, status_po: 'Aktif',
      volume_kontrak_meranti: 1185, volume_meranti: 1114.88, volume_kontrak_rc: 0, volume_rc: 0,
      harga_meranti_rp: 100, harga_rc_rp: 50, pemasukan_blok: 1000, pemasukan: 1200, harga_meranti_efektif: 120,
      blok: [
        { kode_blok: 'A', ada_di_po: true, volume_meranti_m3: 1000, terjual_meranti: 1000, volume_rc_m3: null, terjual_rc: 0, harga_meranti_rp: 0, harga_rc_rp: 0, pemasukan: 900 },
        { kode_blok: 'TPTJ', ada_di_po: false, volume_meranti_m3: 185, terjual_meranti: 114.88, volume_rc_m3: null, terjual_rc: 0, harga_meranti_rp: 0, harga_rc_rp: 0, pemasukan: 100 },
      ],
    }
    const hasil = realisasiPo([po])
    expect(hasil).toHaveLength(1)
    expect(sisaKontrak(hasil[0].volume_kontrak_meranti, hasil[0].volume_meranti)).toBeCloseTo(70.12, 6)
    expect(hasil[0].harga_meranti_rp).toBe(120)
    expect(hasil[0].pemasukan_blok).toBe(1200)
  })
})

describe('laporan pemasaran (PDF & Excel dari data yang tampil)', () => {
  const stok = {
    diameter_min: 40, total: { batang: 10, volume: '100', dari_bucking: 2 },
    per_kelompok: [{ kelompok_jenis: 'RC', asal: 'batang', batang: 10, volume: 100 }],
    per_kelas: [{ kelas: '40-49 cm', batang: 10, volume: 100 }],
    batang: [], batas: 500,
    kelas_30: { total: { batang: 0, volume: 0, dari_bucking: 0 }, per_kelompok: [], per_kelas: [] },
  } as unknown as StokData

  it('bulan hanya tahun terpilih (12 bulan, nol bila kosong) dan buyer top 8 urut nominal', () => {
    const l = bangunLaporan({
      tahun: 2026, dibuat: 'x', stok,
      bulan: [{ bulan: '2026-03', volume: 5 }, { bulan: '2025-03', volume: 99 }],
      nominal: {
        grand_total_vol: 5, grand_total_nominal: 1000000,
        customers: [
          { customer: 'B', total_nominal: 1000000, pos: [{ tgl_mulai: '2026-01-01', tgl_berakhir: null, total_rencana_nominal: 500000 }] },
          { customer: 'A', total_nominal: 3000000 },
        ],
      },
      pembeli: [{ pembeli: 'A', meranti_volume: 1, rc_volume: 2, volume: 3 }],
    })
    expect(l.bulan).toHaveLength(12)
    expect(l.bulan[2]).toEqual({ bulan: 'Mar', volume: 5 })
    expect(l.bulan[0].volume).toBe(0)
    expect(l.buyer[0]).toEqual({ buyer: 'A', nominal_jt: 3, rencana_jt: 0 })
    expect(l.buyer[1]).toEqual({ buyer: 'B', nominal_jt: 1, rencana_jt: 0.5 })
    expect(l.nominal.nominal).toBe(1000000)
    expect(l.nominal.rencana).toBe(500000)
    expect(l.pembeli[0]).toEqual({ pembeli: 'A', meranti: 1, rc: 2 })
  })

  it('stok 40 cm up dan 30-39 cm dipisah; 30-39 tetap ada walau kosong', () => {
    const l = bangunLaporan({ tahun: 2026, dibuat: 'x', stok, bulan: [], nominal: { grand_total_vol: 0, grand_total_nominal: 0, customers: [] }, pembeli: [] })
    expect(l.stok40.batang).toBe(10)
    expect(l.stok40.dari_bucking).toBe(2)
    expect(l.stok30.kelas).toEqual([{ kelas: '30-39 cm', batang: 0, volume: 0 }])
    expect(l.stok40.kelompok[0]).toEqual({ kelompok: 'RC', batang_utuh: 10, dari_bucking: 0, batang: 10, volume: 100 })
  })
})

import { buatExcelBase64 } from '../../../../plugins/pemasaran/src/ekspor'

describe('Excel laporan pemasaran', () => {
  it('menghasilkan berkas xlsx (zip) dengan enam sheet', async () => {
    const l = bangunLaporan({
      tahun: 2026, dibuat: 'x',
      stok: { diameter_min: 40, total: { batang: 1, volume: 2, dari_bucking: 0 }, per_kelompok: [], per_kelas: [], batang: [], batas: 1,
        kelas_30: { total: { batang: 0, volume: 0, dari_bucking: 0 }, per_kelompok: [], per_kelas: [] } } as unknown as StokData,
      bulan: [], nominal: { grand_total_vol: 0, grand_total_nominal: 0, customers: [] }, pembeli: [],
    })
    const b64 = buatExcelBase64(l)
    expect(b64.startsWith('UEsD')).toBe(true)
    const isi = atob(b64)
    for (const nama of ['Ringkasan', 'Stok 40 cm up', 'Stok 30-39 cm', 'Penjualan per bulan', 'Nominal per buyer', 'Volume per pembeli']) {
      expect(isi.includes(nama)).toBe(true)
    }
  })
})

