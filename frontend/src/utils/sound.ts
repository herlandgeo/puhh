// Suara notifikasi sukses (upload / download / export).
// Pakai WebAudio (tanpa file aset). Dua nada naik pendek yang lembut.
// AudioContext dibuat on-demand & ditutup setelah main supaya hemat resource.
export function playSuccessSound() {
  try {
    // Safari lama hanya punya webkitAudioContext
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    const ctx = new AC()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    const now = ctx.currentTime
    // A5 → D6 (nada "ting-ting" lembut)
    const notes = [[880, 0], [1174.66, 0.10]]
    notes.forEach(([freq, t]) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      osc.connect(gain); gain.connect(ctx.destination)
      gain.gain.setValueAtTime(0.0001, now + t)
      gain.gain.exponentialRampToValueAtTime(0.16, now + t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.20)
      osc.start(now + t)
      osc.stop(now + t + 0.22)
    })
    setTimeout(() => { try { ctx.close() } catch {} }, 600)
  } catch { /* audio tak tersedia - abaikan */ }
}
