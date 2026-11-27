/**
 * Isi lonceng bar judul: `GET /api/notifikasi` (pengajuan plugin, pengukuran lama belum LHP,
 * LHP tanpa tarif PSDH/DR, kontraktor di luar master) diambil saat mulai lalu tiap 2 menit selama
 * tab terlihat. "Dibaca" = id notifikasi disimpan di localStorage (`sipuhh_notif_dibaca`), jadi
 * lencana hanya menghitung yang belum dibuka. Peringatan Kontrak/PO tetap di Layout.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import api from '../utils/api'
import { fmtNum, fmtVol } from '../utils/fmt'
import { playNotifSound } from '../utils/sound'
import { NAMA_MODUL } from '../config/persetujuan'

export interface Notif {
  id: string
  judul: string
  isi: string
  level: 'info' | 'warning' | 'danger' | 'success'
  ke: string
  waktu?: string
}

interface JawabanNotif {
  menunggu: { id: number; no_pengajuan: string; status: string; jumlah: number; volume: number; diajukan_nama?: string; diajukan_pada: string; plugin_nama: string; tujuan: string }[]
  diputus: { id: number; no_pengajuan: string; status: string; jumlah: number; volume: number; diputus_pada: string; plugin_id: string; plugin_nama: string; catatan?: string }[]
  ukur_lama: number | null
  lhp_tanpa_tarif: number | null
  kontraktor_asing: string[]
  setuju_tugas?: { id: number; modul: string; ringkasan: string; status: string; diajukan_nama?: string; diajukan_pada: string }[]
  setuju_diputus?: { id: number; modul: string; ringkasan: string; status: string; diputus_nama?: string; diputus_pada: string; catatan?: string }[]
}

const KUNCI = 'sipuhh_notif_dibaca'
const bacaDibaca = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(KUNCI) || '[]')) } catch { return new Set() }
}

export function susunNotif(d: JawabanNotif): Notif[] {
  const n: Notif[] = []
  for (const p of d.setuju_tugas || []) {
    const lbl = p.status === 'menunggu' ? 'Perlu ditinjau/disetujui' : p.status === 'ditinjau' ? 'Sudah ditinjau — perlu persetujuan' : 'Gagal dimasukkan — perlu tindakan'
    n.push({
      id: `ps-${p.id}-${p.status}`, level: p.status === 'gagal' ? 'danger' : 'info', ke: `/persetujuan?id=${p.id}`, waktu: p.diajukan_pada,
      judul: `${lbl}: ${NAMA_MODUL[p.modul] || p.modul} No. ${p.id}`,
      isi: `${p.ringkasan}${p.diajukan_nama ? ` · oleh ${p.diajukan_nama}` : ''}`,
    })
  }
  for (const p of d.setuju_diputus || []) {
    const ok = p.status === 'disetujui'
    n.push({
      id: `ps-${p.id}-${p.status}`, level: ok ? 'success' : 'danger', ke: `/persetujuan?tab=saya&id=${p.id}`, waktu: p.diputus_pada,
      judul: `Pengajuan No. ${p.id} ${ok ? 'disetujui' : p.status === 'gagal' ? 'gagal dimasukkan' : 'ditolak'}${p.diputus_nama ? ` oleh ${p.diputus_nama}` : ''}`,
      isi: ok ? p.ringkasan : `Catatan: ${p.catatan || '-'} · ${p.ringkasan}`,
    })
  }
  for (const p of d.menunggu || []) {
    n.push({
      id: `pj-${p.id}-${p.status}`, level: 'info', ke: '/plugin?tab=review', waktu: p.diajukan_pada,
      judul: p.status === 'ditinjau' ? `Pengajuan ${p.no_pengajuan} sudah diperiksa — tunggu keputusan` : `Pengajuan baru ${p.no_pengajuan}`,
      isi: `${p.plugin_nama} → ${p.tujuan} · ${fmtNum(p.jumlah, 0)} baris · ${fmtVol(p.volume)} m³${p.diajukan_nama ? ` · oleh ${p.diajukan_nama}` : ''}`,
    })
  }
  for (const p of d.diputus || []) {
    const ok = p.status === 'disetujui'
    n.push({
      id: `pj-${p.id}-${p.status}`, level: ok ? 'success' : 'danger', ke: `/plugin/${p.plugin_id}`, waktu: p.diputus_pada,
      judul: `Pengajuan ${p.no_pengajuan} ${ok ? 'disetujui' : 'ditolak'}`,
      isi: ok ? `${fmtNum(p.jumlah, 0)} baris sudah masuk ${p.plugin_nama}` : `Catatan: ${p.catatan || '-'}`,
    })
  }
  if (d.ukur_lama) n.push({
    // tanggal ≤ hari ini − 31 (WIB) = kriteria hitungan server (`< hari ini − 30`); tanpa batas ini batang
    // lama tenggelam di bawah batang baru yang juga belum LHP
    id: `ukur-lama-${d.ukur_lama}`, level: 'warning',
    ke: `/pengukuran?belum_lhp=1&tgl_sampai=${new Date(Date.now() + 7 * 3600e3 - 31 * 864e5).toISOString().slice(0, 10)}`,
    judul: `${fmtNum(d.ukur_lama, 0)} batang Pengukuran > 30 hari belum masuk LHP`, isi: 'Periksa dan buat LHP-nya.',
  })
  if (d.lhp_tanpa_tarif) n.push({
    id: `tarif-${d.lhp_tanpa_tarif}`, level: 'warning', ke: '/master?tab=tarif',
    judul: `${fmtNum(d.lhp_tanpa_tarif, 0)} No. LHP belum punya tarif PSDH/DR`, isi: 'Estimasi PSDH/DR LHP itu kosong sampai tarifnya diisi.',
  })
  if (d.kontraktor_asing?.length) n.push({
    id: `ktr-${d.kontraktor_asing.join('|')}`, level: 'warning', ke: '/master?tab=kontraktor',
    judul: `${d.kontraktor_asing.length} nama kontraktor di Pengukuran tidak ada di master`,
    isi: `${d.kontraktor_asing.slice(0, 3).join(', ')}${d.kontraktor_asing.length > 3 ? ', …' : ''} — daftarkan di Master → Kontraktor supaya rekap tidak terpecah.`,
  })
  return n
}

export function useNotifikasi(aktif: boolean) {
  const [daftar, setDaftar] = useState<Notif[]>([])
  const [dibaca, setDibaca] = useState<Set<string>>(bacaDibaca)
  // jumlah pengajuan yang menunggu tindakan Anda (lencana di menu Persetujuan); tak ikut "dibaca"
  const [tugas, setTugas] = useState(0)

  const muat = useCallback(() => {
    if (document.visibilityState === 'hidden') return
    api.get<JawabanNotif>('/notifikasi', { silent: true }).then(r => {
      setDaftar(susunNotif(r.data))
      // + pengajuan plugin yang menunggu peninjau (daftar `menunggu` sudah disaring backend per peran)
      setTugas((r.data.setuju_tugas?.length || 0) + (r.data.menunggu?.length || 0))
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!aktif) return
    muat()
    const t = window.setInterval(muat, 120_000)
    document.addEventListener('visibilitychange', muat)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', muat) }
  }, [aktif, muat])

  const tandaiDibaca = useCallback((ids: string[]) => {
    setDibaca(prev => {
      const n = new Set(prev)
      ids.forEach(i => n.add(i))
      // simpan secukupnya: hanya id yang masih ada + yang baru ditandai (maks. 300)
      const simpan = [...n].slice(-300)
      try { localStorage.setItem(KUNCI, JSON.stringify(simpan)) } catch { /* abaikan */ }
      return new Set(simpan)
    })
  }, [])

  const belum = daftar.filter(x => !dibaca.has(x.id)).length
  // bunyi saat ada notifikasi baru yang belum dibaca (bukan saat pertama memuat)
  const sebelum = useRef<Set<string> | null>(null)
  useEffect(() => {
    const ids = new Set(daftar.filter(x => !dibaca.has(x.id)).map(x => x.id))
    if (sebelum.current && [...ids].some(i => !sebelum.current!.has(i))) playNotifSound()
    sebelum.current = ids
  }, [daftar, dibaca])
  return { daftar, dibaca, belum, tandaiDibaca, muat, tugas }
}
