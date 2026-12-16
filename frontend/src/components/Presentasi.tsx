import { useCallback, useEffect, useRef, useState, type PointerEvent as PE, type WheelEvent as WE } from 'react'
import { Circle, Eraser, Highlighter, Minus, MousePointer2, MoveUpRight, Pencil, Plus, Slash, Square, Trash2, Type, Undo2, X, type LucideIcon } from 'lucide-react'
import { ZOOM_MAX, ZOOM_MIN } from '../hooks/useZoom'

/** Zoom bawaan saat presentasi: tabel padat tetap terbaca dari belakang ruangan. */
const ZOOM_PRESENTASI = 125

const layarPenuh = () => document.fullscreenElement != null
const batasi = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z)))
const sedangMengetik = (t: EventTarget | null) => {
  const tag = (t as HTMLElement | null)?.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t as HTMLElement | null)?.isContentEditable
}

/**
 * Mode presentasi: kerangka aplikasi (pita, panel penyaring, bar status) disembunyikan,
 * layar penuh, dan isi diperbesar. Penyaring halaman tetap berlaku karena keadaannya
 * tidak disentuh. F5 masuk/keluar, Esc keluar. Zoom presentasi tidak disimpan supaya
 * zoom kerja pengguna tidak berubah.
 */
export function usePresentasi() {
  const [aktif, setAktif] = useState(false)
  const [zoom, setZoomState] = useState(ZOOM_PRESENTASI)
  // layar penuh yang kita minta; keluar layar penuh (Esc peramban) = keluar presentasi
  const kitaPenuh = useRef(false)

  const keluar = useCallback(() => {
    setAktif(false)
    if (kitaPenuh.current && layarPenuh()) document.exitFullscreen().catch(() => {})
    kitaPenuh.current = false
  }, [])

  const mulai = useCallback(() => {
    setZoomState(ZOOM_PRESENTASI)
    setAktif(true)
    // layar penuh opsional: bila ditolak, presentasi tetap jalan di dalam jendela
    if (!layarPenuh() && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen()
        .then(() => { kitaPenuh.current = true })
        .catch(() => {})
    }
  }, [])

  useEffect(() => {
    const tombol = (e: KeyboardEvent) => {
      // Ctrl/Shift+F5 tetap memuat ulang halaman
      if (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        e.preventDefault()
        if (aktif) keluar()
        else mulai()
      } else if (e.key === 'Escape' && aktif && !layarPenuh() && !sedangMengetik(e.target)) {
        keluar()
      } else if (aktif && e.ctrlKey && (e.key === '=' || e.key === '+' || e.key === '-')) {
        e.preventDefault()
        setZoomState(z => batasi(z + (e.key === '-' ? -10 : 10)))
      }
    }
    const berubah = () => {
      if (kitaPenuh.current && !layarPenuh()) { kitaPenuh.current = false; setAktif(false) }
    }
    // Ctrl + roda selama presentasi = zoom presentasi (bukan zoom peramban / zoom kerja
    // tersembunyi); fase tangkap di window supaya mendahului pendengar useZoom di area isi
    const roda = (e: WheelEvent) => {
      if (!aktif || !e.ctrlKey) return
      e.preventDefault(); e.stopPropagation()
      setZoomState(z => batasi(z + (e.deltaY < 0 ? 10 : -10)))
    }
    window.addEventListener('keydown', tombol)
    window.addEventListener('wheel', roda, { capture: true, passive: false })
    document.addEventListener('fullscreenchange', berubah)
    return () => {
      window.removeEventListener('keydown', tombol)
      window.removeEventListener('wheel', roda, { capture: true })
      document.removeEventListener('fullscreenchange', berubah)
    }
  }, [aktif, mulai, keluar])

  const setZoom = useCallback((z: number) => setZoomState(batasi(z)), [])
  return { aktif, mulai, keluar, zoom, setZoom }
}

// ── Coretan di atas layar ────────────────────────────────────────────

type Alat = 'kursor' | 'pena' | 'stabilo' | 'teks' | 'garis' | 'panah' | 'kotak' | 'elips' | 'hapus'
type Bentuk = 'garis' | 'panah' | 'kotak' | 'elips'
/** Warna tinta = token tema, dibaca saat menggambar supaya ikut terang/gelap. */
const WARNA = [
  { token: '--c-danger', nama: 'Merah' },
  { token: '--c-blue', nama: 'Biru' },
  { token: '--c-success', nama: 'Hijau' },
  { token: '--c-text', nama: 'Hitam/putih' },
] as const

/**
 * Tambatan coretan: kotak isi halaman (`.app-main` / `.wd-kertas`, yang di-zoom) + posisi
 * dan zoom-nya saat digambar, ditambah area gulir DI DALAM isi itu (mis. tabel ber-gulir).
 * Coretan disimpan dalam koordinat layar saat digambar; saat isi bergeser (gulir halaman
 * atas-bawah/kiri-kanan) atau di-zoom, coretan dipetakan ulang mengikuti kotak isi.
 */
type Gulir = {
  /** elemen di bawah titik awal coretan + posisinya saat itu: tambatan utama (ikut gulir, susunan, zoom) */
  el: Element | null; ex: number; ey: number
  isi: Element | null; kiri: number; atas: number; z: number; dalam: Element[]; sx: number; sy: number
}
type Coret = { gulir?: Gulir } & (
  | { jenis: 'garis'; stabilo: boolean; token: string; titik: [number, number][] }
  | { jenis: 'teks'; token: string; x: number; y: number; isi: string }
  | { jenis: 'bentuk'; bentuk: Bentuk; token: string; x1: number; y1: number; x2: number; y2: number }
)

const UKURAN_TEKS = 22
const RADIUS_HAPUS = 14

export const ALAT: { id: Alat; label: string; ikon: LucideIcon; kunci: string }[] = [
  { id: 'kursor', label: 'Kursor', ikon: MousePointer2, kunci: 'V' },
  { id: 'pena', label: 'Pena', ikon: Pencil, kunci: 'P' },
  { id: 'stabilo', label: 'Stabilo', ikon: Highlighter, kunci: 'H' },
  { id: 'teks', label: 'Teks', ikon: Type, kunci: 'T' },
  { id: 'garis', label: 'Garis lurus', ikon: Slash, kunci: 'L' },
  { id: 'panah', label: 'Panah', ikon: MoveUpRight, kunci: 'A' },
  { id: 'kotak', label: 'Kotak', ikon: Square, kunci: 'R' },
  { id: 'elips', label: 'Elips', ikon: Circle, kunci: 'O' },
  { id: 'hapus', label: 'Penghapus', ikon: Eraser, kunci: 'E' },
]
const BENTUK: Alat[] = ['garis', 'panah', 'kotak', 'elips']

/** Jarak kuadrat titik (x, y) ke ruas (a)–(b). */
function jarak2Ruas(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay
  const t = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0
  return (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2
}

/**
 * Coretan mana yang tersentuh titik (x, y)? Dipakai penghapus (hapus per coretan).
 * (x, y) dalam koordinat simpanan coretan (sudah dikoreksi gulir oleh pemanggil).
 */
export function kenaHapus(c: Coret, x: number, y: number, lebarTeks: (s: string) => number): boolean {
  const r = RADIUS_HAPUS
  if (c.jenis === 'teks') {
    return x >= c.x - r && x <= c.x + lebarTeks(c.isi) + r && y >= c.y - UKURAN_TEKS - r / 2 && y <= c.y + r / 2
  }
  if (c.jenis === 'bentuk') {
    const { x1, y1, x2, y2 } = c
    if (c.bentuk === 'garis' || c.bentuk === 'panah') return jarak2Ruas(x, y, x1, y1, x2, y2) <= r * r
    if (c.bentuk === 'kotak') {
      const sisi: [number, number, number, number][] = [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]]
      return sisi.some(s => jarak2Ruas(x, y, ...s) <= r * r)
    }
    // elips: kena bila dekat kelilingnya (perkiraan lewat jarak ternormalisasi)
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2
    const rx = Math.max(Math.abs(x2 - x1) / 2, 1), ry = Math.max(Math.abs(y2 - y1) / 2, 1)
    const d = Math.hypot((x - cx) / rx, (y - cy) / ry)
    return Math.abs(d - 1) * Math.min(rx, ry) <= r
  }
  const rr = r + (c.stabilo ? 8 : 0)
  // jarak ke ruas garis, bukan hanya ke titiknya: gerakan cepat menghasilkan titik yang berjauhan
  return c.titik.some(([ax, ay], i) => {
    const [bx, by] = c.titik[i + 1] ?? [ax, ay]
    return jarak2Ruas(x, y, ax, ay, bx, by) <= rr * rr
  })
}

function warnaToken(token: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '#dc2626'
}

/** Jumlah posisi gulir semua wadah (halaman + area gulir di dalamnya). */
function posisiGulir(wadah: Element[]) {
  let x = 0, y = 0
  for (const w of wadah) { x += w.scrollLeft; y += w.scrollTop }
  return { x, y }
}

/** Elemen halaman di bawah titik layar (abaikan lapisan presentasi sendiri). */
const elemenDi = (x: number, y: number) => document.elementsFromPoint(x, y).find(e => !e.closest('[data-presentasi]'))

/** Wadah gulir di bawah titik layar. */
function wadahDi(x: number, y: number): Element[] {
  const el = elemenDi(x, y)
  const hasil: Element[] = []
  for (let n: Element | null = el ?? null; n; n = n.parentElement) {
    const s = getComputedStyle(n)
    const bisaY = /(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight
    const bisaX = /(auto|scroll)/.test(s.overflowX) && n.scrollWidth > n.clientWidth
    if (bisaX || bisaY) hasil.push(n)
  }
  const akar = document.scrollingElement
  if (akar && !hasil.includes(akar)) hasil.push(akar)
  return hasil
}

const ISI = '.app-main, .wd-kertas'

type Kotak = { left: number; top: number; right: number; bottom: number }
/** Irisan ÷ gabungan dua kotak (0–1): seberapa pas sebuah elemen dengan kotak batas coretan. */
export function iou(a: Kotak, b: Kotak) {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  const i = w * h
  const luas = (k: Kotak) => (k.right - k.left) * (k.bottom - k.top)
  return i ? i / (luas(a) + luas(b) - i) : 0
}

/**
 * Elemen tambatan untuk coretan berkotak batas `bb`: dari elemen di beberapa titik contoh
 * beserta induknya (sampai kotak isi), ambil yang paling pas dengan kotak batas. Lingkaran
 * di sekitar angka menempel ke angka/kartunya, bukan ke wadah besar yang susunannya
 * berubah saat di-zoom (mis. jalur KPI) atau ke kartu tetangga yang hanya tersentuh tepinya.
 */
function elemenTambat(titik: [number, number][], bb: Kotak): Element | null {
  const isi = document.querySelector(ISI)
  if (!isi) return null
  let terbaik: Element | null = null, skor = 0
  const dilihat = new Set<Element>()
  for (const [x, y] of titik) {
    for (let e: Element | null = elemenDi(x, y) ?? null; e && e !== isi && isi.contains(e); e = e.parentElement) {
      if (dilihat.has(e)) continue
      dilihat.add(e)
      const n = iou(e.getBoundingClientRect(), bb)
      if (n > skor) { skor = n; terbaik = e }
    }
  }
  return terbaik
}

/**
 * Titik di area kosong grafik (svg) atau kartu besar: susunan di dalamnya berubah saat zoom
 * (Recharts menggambar ulang menurut lebar), jadi tambat ke anak terdekat (batang, label).
 */
function anakTerdekat(e: Element, x: number, y: number): Element {
  if (e.tagName.toLowerCase() !== 'svg') return e
  let terbaik = e, jarak = Infinity
  for (const a of Array.from(e.querySelectorAll('rect,path,text,circle')).slice(0, 3000)) {
    const r = a.getBoundingClientRect()
    if (!r.width && !r.height) continue
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom)
    const d = dx * dx + dy * dy + r.width * r.height * 1e-4 // seri: pilih yang kecil
    if (d < jarak) { jarak = d; terbaik = a }
  }
  return terbaik
}

function ikatGulir(x: number, y: number, z: number, pilih?: Element | null): Gulir {
  const wadah = wadahDi(x, y)
  const isi = document.querySelector(ISI)
  const r = isi?.getBoundingClientRect()
  // gulir di luar isi (halaman, .wd-kerja) sudah tercermin di posisi kotak isi
  const dalam = isi ? wadah.filter(w => w !== isi && isi.contains(w)) : wadah
  const p = posisiGulir(dalam)
  // tambatan hanya elemen di dalam isi halaman (bukan latar/kerangka)
  const kena = pilih !== undefined ? pilih : elemenDi(x, y)
  const hit = kena ? anakTerdekat(kena, x, y) : kena
  const el = hit && isi && hit !== isi && isi.contains(hit) ? hit : null
  const re = el?.getBoundingClientRect()
  return { el, ex: re?.left ?? 0, ey: re?.top ?? 0,
           isi, kiri: r?.left ?? 0, atas: r?.top ?? 0, z, dalam, sx: p.x, sy: p.y }
}

/**
 * Pemetaan koordinat simpanan → layar sekarang: layar = t + k × simpanan.
 * `null` = isi tempat coretan digambar sudah tidak ada (pindah layar): jangan digambar.
 */
export function petaCoret(g: Gulir | undefined, z: number, rect: { left: number; top: number } | null,
  gulir: { x: number; y: number }, rectEl: { left: number; top: number } | null = null) {
  if (!g) return { tx: 0, ty: 0, k: 1 }
  if (g.isi && !rect) return null
  const k = g.isi ? z / g.z : 1
  // elemen tambatan masih ada: posisinya di layar sudah memuat semua gulir, susunan, dan zoom
  if (rectEl) return { tx: rectEl.left - g.ex * k, ty: rectEl.top - g.ey * k, k }
  // scrollTop di dalam isi ber-zoom tercatat sebelum zoom: di layar dikali faktor zoom
  const f = g.isi ? z : 1
  const kiri = rect?.left ?? g.kiri, atas = rect?.top ?? g.atas
  return {
    tx: kiri - g.kiri * k - (gulir.x - g.sx) * f,
    ty: atas - g.atas * k - (gulir.y - g.sy) * f,
    k,
  }
}

function peta(c: Coret, z: number) {
  const g = c.gulir
  const rect = g?.isi ? (g.isi.isConnected ? g.isi.getBoundingClientRect() : null) : null
  const rectEl = g?.el?.isConnected ? g.el.getBoundingClientRect() : null
  return petaCoret(g, z, rect, g ? posisiGulir(g.dalam) : { x: 0, y: 0 }, rectEl)
}

/**
 * Tambat ulang coretan ke elemen di TITIK TENGAHNYA (bukan titik awal seret): lingkaran
 * di sekitar angka menempel ke angka itu, bukan ke kartu di pojok tempat seret dimulai.
 * Koordinat diubah ke layar sekarang, lalu tambatan baru dibuat di sana.
 */
function tambatTengah(c: Exclude<Coret, { jenis: 'teks' }>, z: number): Coret {
  const m = peta(c, z)
  if (!m) return c
  const L = (x: number, y: number): [number, number] => [m.tx + m.k * x, m.ty + m.k * y]
  const titik = c.jenis === 'garis' ? c.titik.map(([x, y]) => L(x, y)) : [L(c.x1, c.y1), L(c.x2, c.y2)]
  const xs = titik.map(t => t[0]), ys = titik.map(t => t[1])
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, w = (x1 - x0) / 4, h = (y1 - y0) / 4
  const contoh: [number, number][] = [[cx, cy], [cx - w, cy], [cx + w, cy], [cx, cy - h], [cx, cy + h], ...titik.slice(0, 1)]
  // panah menunjuk sesuatu: tambat ke elemen terkecil di ujungnya (mis. batang grafik yang
  // susunannya berubah saat zoom), bukan ke kotak batas panah
  const ujung = c.jenis === 'bentuk' && c.bentuk === 'panah' ? titik[1] : null
  const gulir = ujung
    ? ikatGulir(ujung[0], ujung[1], z)
    : ikatGulir(cx, cy, z, elemenTambat(contoh, { left: x0, top: y0, right: x1, bottom: y1 }))
  // kini koordinat = layar sekarang dengan skala zoom sekarang
  return c.jenis === 'garis'
    ? { ...c, titik, gulir }
    : { ...c, x1: titik[0][0], y1: titik[0][1], x2: titik[1][0], y2: titik[1][1], gulir }
}

function gambar(ctx: CanvasRenderingContext2D, daftar: Coret[], z: number) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const c of daftar) {
    const m = peta(c, z)
    if (!m) continue
    ctx.save()
    // coretan di dalam tabel/area ber-gulir terpotong di tepinya (kolom yang tergulir keluar)
    const wadah = c.gulir?.dalam[0]
    if (wadah?.isConnected) {
      const r = wadah.getBoundingClientRect()
      ctx.beginPath(); ctx.rect(r.left, r.top, r.width, r.height); ctx.clip()
    }
    ctx.translate(m.tx, m.ty)
    ctx.scale(m.k, m.k)
    if (c.jenis === 'teks') {
      ctx.fillStyle = warnaToken(c.token)
      ctx.font = `600 ${UKURAN_TEKS}px system-ui, sans-serif`
      ctx.fillText(c.isi, c.x, c.y)
    } else if (c.jenis === 'bentuk') {
      ctx.strokeStyle = warnaToken(c.token)
      ctx.lineWidth = 3
      ctx.beginPath()
      const { x1, y1, x2, y2 } = c
      if (c.bentuk === 'kotak') ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
      else if (c.bentuk === 'elips') {
        ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2)
      } else {
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2)
        if (c.bentuk === 'panah' && (x2 !== x1 || y2 !== y1)) {
          const sudut = Math.atan2(y2 - y1, x2 - x1), p = 16
          ctx.moveTo(x2, y2); ctx.lineTo(x2 - p * Math.cos(sudut - 0.45), y2 - p * Math.sin(sudut - 0.45))
          ctx.moveTo(x2, y2); ctx.lineTo(x2 - p * Math.cos(sudut + 0.45), y2 - p * Math.sin(sudut + 0.45))
        }
      }
      ctx.stroke()
    } else {
      ctx.globalAlpha = c.stabilo ? 0.35 : 1
      ctx.strokeStyle = c.stabilo ? warnaToken('--c-warn') : warnaToken(c.token)
      ctx.lineWidth = c.stabilo ? 18 : 3
      ctx.beginPath()
      c.titik.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      if (c.titik.length === 1) ctx.lineTo(c.titik[0][0] + 0.1, c.titik[0][1])
      ctx.stroke()
    }
    ctx.restore()
  }
}

/**
 * Kontrol presentasi di kanan atas (zoom, alat coret, keluar) + kanvas coretan.
 * Coretan ikut bergulir bersama area tempat ia digambar dan hilang saat keluar presentasi.
 * Alat "Kursor" membuat kanvas tembus klik sehingga halaman bisa dipakai seperti biasa.
 */
export function KontrolPresentasi({ atas, zoom, setZoom, keluar }: {
  atas: number; zoom: number; setZoom: (z: number) => void; keluar: () => void
}) {
  const [alat, setAlat] = useState<Alat>('kursor')
  const [token, setToken] = useState<string>(WARNA[0].token)
  const [coretan, setCoretan] = useState<Coret[]>([])
  const [ketik, setKetik] = useState<{ x: number; y: number; isi: string } | null>(null)
  const kanvas = useRef<HTMLCanvasElement>(null)
  const sedang = useRef<Coret | null>(null)
  const coretanRef = useRef(coretan)
  coretanRef.current = coretan
  // faktor zoom isi saat ini (presentasi): coretan ikut membesar/mengecil bersama isi
  const zRef = useRef(zoom / 100)
  zRef.current = zoom / 100

  const lebarTeks = useCallback((s: string) => {
    const ctx = kanvas.current?.getContext('2d')
    if (!ctx) return s.length * UKURAN_TEKS * 0.55
    ctx.font = `600 ${UKURAN_TEKS}px system-ui, sans-serif`
    return ctx.measureText(s).width
  }, [])

  const gambarUlang = useCallback(() => {
    const c = kanvas.current; const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    gambar(ctx, sedang.current ? [...coretanRef.current, sedang.current] : coretanRef.current, zRef.current)
  }, [])

  // ukuran kanvas mengikuti jendela (tajam di layar HiDPI)
  useEffect(() => {
    const ukur = () => {
      const c = kanvas.current; if (!c) return
      const dpr = window.devicePixelRatio || 1
      c.width = window.innerWidth * dpr; c.height = window.innerHeight * dpr
      gambarUlang()
    }
    ukur()
    window.addEventListener('resize', ukur)
    return () => window.removeEventListener('resize', ukur)
  }, [gambarUlang])
  // zoom berubah → tata letak isi baru sudah dipasang saat efek ini jalan
  useEffect(() => { gambarUlang() }, [coretan, zoom, gambarUlang])

  // Isi bisa bergeser kapan saja: gulir, zoom, grafik yang menyusun ulang dirinya sesaat
  // setelah zoom, data yang selesai dimuat. Setiap bingkai posisi tambatan diperiksa dan
  // kanvas digambar ulang hanya bila ada yang berubah (murah: beberapa getBoundingClientRect).
  useEffect(() => {
    let bingkai = 0, jejakLama = ''
    const putar = () => {
      const daftar = coretanRef.current
      if (daftar.length && !sedang.current) {
        let jejak = `${zRef.current}|${window.innerWidth}x${window.innerHeight}`
        for (const c of daftar) {
          const m = peta(c, zRef.current)
          jejak += m ? `|${m.tx.toFixed(1)},${m.ty.toFixed(1)},${m.k.toFixed(4)}` : '|-'
        }
        if (jejak !== jejakLama) { jejakLama = jejak; gambarUlang() }
      }
      bingkai = requestAnimationFrame(putar)
    }
    bingkai = requestAnimationFrame(putar)
    return () => cancelAnimationFrame(bingkai)
  }, [gambarUlang])

  // ref, bukan updater setState: blur + Enter bisa memanggil simpanTeks dua kali
  const ketikRef = useRef(ketik)
  ketikRef.current = ketik
  const simpanTeks = useCallback(() => {
    const k = ketikRef.current
    ketikRef.current = null
    if (k && k.isi.trim()) {
      setCoretan(d => [...d, { jenis: 'teks', token, x: k.x, y: k.y, isi: k.isi.trim(), gulir: ikatGulir(k.x, k.y, zRef.current) }])
    }
    setKetik(null)
  }, [token])

  // pintasan alat (bukan saat mengetik)
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (sedangMengetik(e.target)) return
      if (e.ctrlKey && e.key.toLowerCase() === 'z') {
        e.preventDefault(); setCoretan(d => d.slice(0, -1)); return
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const a = ALAT.find(x => x.kunci === e.key.toUpperCase())
      if (a) { e.preventDefault(); setAlat(a.id) }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [])

  const hapusDi = (x: number, y: number) =>
    setCoretan(d => {
      const sisa = d.filter(c => {
        const m = peta(c, zRef.current)
        return !m || !kenaHapus(c, (x - m.tx) / m.k, (y - m.ty) / m.k, lebarTeks)
      })
      return sisa.length === d.length ? d : sisa
    })

  const turun = (e: PE<HTMLCanvasElement>) => {
    const x = e.clientX, y = e.clientY
    if (alat === 'teks') {
      simpanTeks()
      setKetik({ x, y, isi: '' })
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (alat === 'hapus') { hapusDi(x, y); return }
    const gulir = ikatGulir(x, y, zRef.current)
    sedang.current = BENTUK.includes(alat)
      ? { jenis: 'bentuk', bentuk: alat as Bentuk, token, x1: x, y1: y, x2: x, y2: y, gulir }
      : { jenis: 'garis', stabilo: alat === 'stabilo', token, titik: [[x, y]], gulir }
    gambarUlang()
  }
  const gerak = (e: PE<HTMLCanvasElement>) => {
    if (!(e.buttons & 1)) return
    if (alat === 'hapus') { hapusDi(e.clientX, e.clientY); return }
    const s = sedang.current
    if (!s) return
    // koordinat simpanan = layar dipetakan balik (gulir/zoom sejak mulai menggambar)
    const m = peta(s, zRef.current)
    if (!m) return
    const px = (e.clientX - m.tx) / m.k, py = (e.clientY - m.ty) / m.k
    if (s.jenis === 'garis') s.titik.push([px, py])
    else if (s.jenis === 'bentuk') { s.x2 = px; s.y2 = py }
    gambarUlang()
  }
  const naik = () => {
    const s = sedang.current
    sedang.current = null
    // bentuk sebesar titik (klik tanpa seret) tidak disimpan
    if (s && s.jenis !== 'teks' && !(s.jenis === 'bentuk' && Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 4)) {
      setCoretan(d => [...d, tambatTengah(s, zRef.current)])
    } else gambarUlang()
  }
  // roda tetikus saat alat coret aktif tetap menggulir halaman/tabel di bawahnya
  const roda = (e: WE<HTMLCanvasElement>) => {
    const w = wadahDi(e.clientX, e.clientY)[0]
    w?.scrollBy({ left: e.deltaX, top: e.deltaY })
  }

  const ikon = { width: 28, height: 28, borderRadius: 5, color: 'var(--c-text2)' }
  const ikonAktif = { ...ikon, color: 'var(--c-accent)', background: 'var(--c-surface2)', outline: '1px solid var(--c-border)' }
  const pemisah = <span aria-hidden style={{ width: 1, height: 18, background: 'var(--c-border)', margin: '0 2px' }} />

  return (
    <>
      <canvas ref={kanvas} aria-hidden data-presentasi onWheel={roda}
        onPointerDown={turun} onPointerMove={gerak} onPointerUp={naik} onPointerCancel={naik}
        // klik kanvas tidak boleh mencabut fokus kotak teks yang baru dibuka
        onMouseDown={e => e.preventDefault()}
        style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 55, touchAction: 'none',
                 pointerEvents: alat === 'kursor' ? 'none' : 'auto',
                 cursor: alat === 'teks' ? 'text' : alat === 'hapus' ? 'cell' : alat === 'kursor' ? 'default' : 'crosshair' }} />
      {ketik && (
        <input autoFocus data-presentasi aria-label="Teks coretan" value={ketik.isi}
          onChange={e => setKetik(k => k && { ...k, isi: e.target.value })}
          onKeyDown={e => { if (e.key === 'Enter') simpanTeks(); else if (e.key === 'Escape') setKetik(null) }}
          onBlur={simpanTeks}
          style={{ position: 'fixed', left: ketik.x, top: ketik.y - UKURAN_TEKS - 4, zIndex: 58, minWidth: 160,
                   font: `600 ${UKURAN_TEKS}px system-ui, sans-serif`, color: `var(${token})`,
                   background: 'transparent', border: '1px dashed var(--c-border2)', outline: 'none', padding: '0 2px' }} />
      )}
      <div data-presentasi className="flex items-center gap-1" role="toolbar" aria-label="Kontrol presentasi"
        style={{ position: 'fixed', top: atas + 8, right: 8, zIndex: 60, padding: 3,
                 background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 6 }}>
        {ALAT.map(a => (
          <button key={a.id} type="button" className="flex items-center justify-center"
            style={alat === a.id ? ikonAktif : ikon} aria-pressed={alat === a.id}
            onClick={() => setAlat(a.id)} aria-label={a.label} title={`${a.label} (${a.kunci})`}>
            <a.ikon size={15} />
          </button>
        ))}
        {pemisah}
        {WARNA.map(w => (
          <button key={w.token} type="button" className="flex items-center justify-center" style={ikon}
            onClick={() => { setToken(w.token); if (alat === 'kursor' || alat === 'hapus') setAlat('pena') }}
            aria-label={`Warna ${w.nama}`} aria-pressed={token === w.token} title={w.nama}>
            <span style={{ width: 14, height: 14, borderRadius: '50%', background: `var(${w.token})`,
                           outline: token === w.token ? '2px solid var(--c-accent)' : '1px solid var(--c-border)',
                           outlineOffset: 2 }} />
          </button>
        ))}
        {pemisah}
        <button type="button" className="flex items-center justify-center" style={ikon} disabled={!coretan.length}
          onClick={() => setCoretan(d => d.slice(0, -1))} aria-label="Urungkan" title="Urungkan (Ctrl+Z)">
          <Undo2 size={15} />
        </button>
        <button type="button" className="flex items-center justify-center" style={ikon} disabled={!coretan.length}
          onClick={() => setCoretan([])} aria-label="Hapus semua coretan" title="Hapus semua coretan">
          <Trash2 size={15} />
        </button>
        {pemisah}
        <button type="button" className="flex items-center justify-center" style={ikon}
          onClick={() => setZoom(zoom - 10)} aria-label="Perkecil" title="Perkecil (Ctrl -)"><Minus size={14} /></button>
        <span className="num" style={{ minWidth: 40, textAlign: 'center', fontSize: 12, color: 'var(--c-text2)' }}>{zoom}%</span>
        <button type="button" className="flex items-center justify-center" style={ikon}
          onClick={() => setZoom(zoom + 10)} aria-label="Perbesar" title="Perbesar (Ctrl +)"><Plus size={14} /></button>
        <button type="button" className="flex items-center gap-1" onClick={keluar} title="Keluar presentasi (Esc)"
          style={{ height: 28, padding: '0 8px', borderRadius: 5, fontSize: 12, color: 'var(--c-text)' }}>
          <X size={14} /> Keluar
        </button>
      </div>
    </>
  )
}
