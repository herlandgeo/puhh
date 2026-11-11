// Bangun plugin jadi satu berkas paket:  node build.mjs   →  dist/<id>-<versi>.puhhplugin
//
// Paket = ZIP berisi manifest.json + index.html (JS & CSS disisipkan ke dalam index.html, karena
// plugin berjalan tanpa jaringan). esbuild & React diambil dari frontend/node_modules aplikasi.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const DIR = dirname(fileURLToPath(import.meta.url))
const NODE_MODULES = resolve(DIR, '../../frontend/node_modules')
const esbuild = createRequire(join(NODE_MODULES, 'x.js'))('esbuild')

const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8'))
const hasil = await esbuild.build({
  entryPoints: [join(DIR, 'src/main.tsx')],
  bundle: true, minify: true, write: false, format: 'iife', target: 'es2019',
  jsx: 'automatic', nodePaths: [NODE_MODULES],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
})
const js = hasil.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const css = readFileSync(join(DIR, 'src/gaya.css'), 'utf8')
const html = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${manifest.nama}</title>
<style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`

// ── ZIP (deflate) tanpa pustaka tambahan ─────────────────────
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function zip(berkas) {
  const lokal = [], pusat = []
  let posisi = 0
  for (const [nama, isiTeks] of berkas) {
    const isi = Buffer.from(isiTeks, 'utf8'), padat = deflateRawSync(isi), n = Buffer.from(nama, 'utf8'), crc = crc32(isi)
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8)
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(padat.length, 18); h.writeUInt32LE(isi.length, 22); h.writeUInt16LE(n.length, 26)
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8)
    c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(padat.length, 20); c.writeUInt32LE(isi.length, 24)
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(posisi, 42)
    lokal.push(h, n, padat); pusat.push(c, n); posisi += 30 + n.length + padat.length
  }
  const p = Buffer.concat(pusat), e = Buffer.alloc(22)
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(berkas.length, 8); e.writeUInt16LE(berkas.length, 10)
  e.writeUInt32LE(p.length, 12); e.writeUInt32LE(posisi, 16)
  return Buffer.concat([...lokal, p, e])
}

mkdirSync(join(DIR, 'dist'), { recursive: true })
writeFileSync(join(DIR, 'dist/index.html'), html)
const keluar = join(DIR, `dist/${manifest.id}-${manifest.versi}.puhhplugin`)
writeFileSync(keluar, zip([['manifest.json', JSON.stringify(manifest, null, 2)], ['index.html', html]]))
console.log(`Paket: ${keluar} (${(readFileSync(keluar).length / 1024).toFixed(0)} KB)`)

// `node build.mjs --bawaan` = salin juga ke plugin bawaan aplikasi (disematkan di program, tampil
// sebagai "Plugin siap pasang"). Daftarkan id-nya sekali di BAWAAN (backend-rs/src/plugin_app.rs).
if (process.argv.includes('--bawaan')) {
  const tujuan = resolve(DIR, `../../backend-rs/assets/plugin_bawaan/${manifest.id}.puhhplugin`)
  mkdirSync(dirname(tujuan), { recursive: true })
  writeFileSync(tujuan, readFileSync(keluar))
  console.log(`Disalin ke plugin bawaan: ${tujuan} — bangun ulang backend-rs supaya ikut tersemat`)
}
