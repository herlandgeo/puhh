// Suara umpan balik (WebAudio, tanpa berkas aset):
//   sukses    — input/simpan/unggah/unduh/ekspor berhasil (dua nada naik)
//   gagal     — input/ekspor gagal (dua nada turun, lebih rendah)
//   tertunda  — input dikirim untuk persetujuan (satu nada tengah)
//   notifikasi — ada notifikasi baru di lonceng (tiga nada lembut)
// Bisa dimatikan pengguna (tombol speaker di panel notifikasi): localStorage['sipuhh_suara']='mati'.
// AudioContext dibuat on-demand & ditutup setelah main supaya hemat resource.

const KUNCI = 'sipuhh_suara'

export function suaraAktif(): boolean {
  try { return localStorage.getItem(KUNCI) !== 'mati' } catch { return true }
}

export function aturSuara(aktif: boolean) {
  try { localStorage.setItem(KUNCI, aktif ? 'hidup' : 'mati') } catch { /* abaikan */ }
}

type Nada = [frekuensi: number, mulai: number, lama?: number, bentuk?: OscillatorType]

// beberapa permintaan yang selesai bersamaan cukup berbunyi sekali
let _terakhir = { jenis: '', at: 0 }

function mainkan(jenis: string, nada: Nada[], keras = 0.16) {
  if (!suaraAktif()) return
  const now0 = Date.now()
  if (_terakhir.jenis === jenis && now0 - _terakhir.at < 700) return
  _terakhir = { jenis, at: now0 }
  try {
    // Safari lama hanya punya webkitAudioContext
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    const ctx = new AC()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    const now = ctx.currentTime
    let akhir = 0
    nada.forEach(([freq, t, lama = 0.2, bentuk = 'sine']) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = bentuk
      osc.frequency.value = freq
      osc.connect(gain); gain.connect(ctx.destination)
      gain.gain.setValueAtTime(0.0001, now + t)
      gain.gain.exponentialRampToValueAtTime(keras, now + t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t + lama)
      osc.start(now + t)
      osc.stop(now + t + lama + 0.02)
      akhir = Math.max(akhir, t + lama)
    })
    setTimeout(() => { try { ctx.close() } catch {} }, (akhir + 0.4) * 1000)
  } catch { /* audio tak tersedia - abaikan */ }
}

/** A5 → D6 ("ting-ting" lembut). */
export function playSuccessSound() {
  mainkan('sukses', [[880, 0], [1174.66, 0.10]])
}

/** E4 → C4, gelombang segitiga (terdengar "salah" tanpa mengagetkan). */
export function playErrorSound() {
  mainkan('gagal', [[329.63, 0, 0.18, 'triangle'], [261.63, 0.16, 0.28, 'triangle']], 0.2)
}

/** Satu nada G5: data terkirim, menunggu persetujuan. */
export function playPendingSound() {
  mainkan('tertunda', [[783.99, 0, 0.3]])
}

/** C6 – E6 – G6 lembut: notifikasi baru. */
export function playNotifSound() {
  mainkan('notifikasi', [[1046.5, 0, 0.16], [1318.51, 0.12, 0.16], [1567.98, 0.24, 0.26]], 0.12)
}
