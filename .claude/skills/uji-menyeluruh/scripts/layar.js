// Jalankan lewat javascript_tool di halaman aplikasi yang SUDAH masuk (server uji, DB uji).
// Hanya membuka layar (tidak menekan tombol tulis). Hasil: window.__uji = {selesai, baris[]}.
(() => {
  const TAB = {
    '/dashboard': [''], '/lhc': ['data', 'rekap'], '/pengukuran': ['data', 'rekap', 'buku_ukur', 'stapel'],
    '/lhp': ['data', 'rekap', 'stok', 'stapel_lhp', 'bucking'], '/penjualan': ['data', 'rekap', 'rekap_skshhk', 'stapel_jual'],
    '/stapel': [''], '/penarikan': ['data', 'perpetak', 'klaim', 'neraca', 'rekap', 'tracking'],
    '/laporan': ['lmkb', 'sipashut', 'psdh', 'bap', 'ba_so', 'ba_skshhk', 'rekap', 'nominal', 'rekap_bulanan', 'rencana',
      'monev', 'sasaran_mutu', 'harian', 'stapel', 'email'],
    '/master': ['blok', 'jenis', 'tarif', 'luaspetak', 'batespetak', 'rencanaop', 'tpk', 'tpn', 'kontraktor', 'dokiso',
      'petugas', 'bagian', 'template', 'persetujuan'],
    '/customer': [''], '/scan': [''], '/map': [''], '/users': [''], '/audit-log': [''], '/query-editor': [''],
    '/landing-settings': [''], '/pengaturan': [''], '/plugin': [''], '/persetujuan': [''], '/lacak-kayu': [''], '/afkir-kb': [''],
  }
  const layar = Object.entries(TAB).flatMap(([p, t]) => t.map(x => (x ? `${p}?tab=${x}` : p)))
  const PORTAL = ['Monitoring', 'Kayu Masuk', 'Produksi', 'Penjualan', 'Rekap', 'DKDS Olahan', 'LMKB', 'BAP Olahan', 'Trend']
  layar.push('/industri', ...PORTAL.map(n => `portal:${n}`))
  const DIHARAPKAN = /404 GET \S*\/api\/sistem\/aktivasi/ // fitur desktop saja
  let jalan = 0, galat = [], akhir = 0
  if (!window.__pasang) {
    window.__pasang = true
    const O = XMLHttpRequest.prototype.open
    XMLHttpRequest.prototype.open = function (m, u) {
      this.addEventListener('loadstart', () => window.__ev({ mulai: 1 }))
      this.addEventListener('loadend', () => window.__ev({ usai: 1, http: this.status >= 400 || this.status === 0 ? `${this.status} ${m} ${u}` : '' }))
      return O.apply(this, arguments)
    }
    const E = console.error
    console.error = (...a) => { window.__ev({ galat: a.map(String).join(' ').slice(0, 200) }); E(...a) }
    window.addEventListener('error', e => window.__ev({ galat: String(e.message).slice(0, 200) }))
    window.addEventListener('unhandledrejection', e => window.__ev({ galat: String(e.reason).slice(0, 200) }))
  }
  window.__ev = e => {
    if (e.mulai) jalan++
    if (e.usai) { jalan = Math.max(0, jalan - 1); akhir = performance.now() }
    if (e.http && !DIHARAPKAN.test(e.http)) galat.push(e.http)
    if (e.galat) galat.push(e.galat)
  }
  const tidur = ms => new Promise(r => setTimeout(r, ms))
  window.__uji = { selesai: false, total: layar.length, baris: [] }
  ;(async () => {
    for (const p of layar) {
      galat = []
      const t0 = performance.now()
      akhir = t0
      if (p.startsWith('portal:')) {
        const t = [...document.querySelectorAll('[role=tab]')].find(b => b.textContent.trim() === p.slice(7))
        if (t) t.click(); else galat.push('tab tidak ditemukan')
      } else {
        history.pushState({}, '', p)
        dispatchEvent(new PopStateEvent('popstate'))
      }
      let tenang = t0
      await tidur(300)
      while (performance.now() - t0 < 45000 && performance.now() - tenang < 1200) {
        if (jalan > 0 || document.querySelector('.ld-cincin, .ld-baris')) tenang = performance.now()
        await tidur(200)
      }
      const isi = (document.querySelector('.app-main, .wd-kertas') || document.body).innerText.trim()
      window.__uji.baris.push({
        layar: p,
        ms: Math.round(akhir - t0),
        pindah: p.startsWith('portal:') || location.pathname + location.search === p ? '' : location.pathname + location.search,
        macet: performance.now() - t0 >= 45000,
        rusak: /Terjadi Kesalahan/.test(document.body.innerText) || (isi.length < 20 && p !== '/lacak-kayu'),
        panjang: isi.length,
        galat: [...new Set(galat)].slice(0, 5),
      })
    }
    window.__uji.selesai = true
  })()
  return `${layar.length} layar dimulai`
})()
