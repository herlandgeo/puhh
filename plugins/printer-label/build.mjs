// Bangun plugin jadi satu berkas paket:  node build.mjs  →  ../paket/<id>-<versi>.puhhplugin
// Plugin ini HTML+JS biasa (index.html), tanpa langkah kompilasi; paket = ZIP manifest + index.html + ikon.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const DIR = dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8'))

// ZIP (deflate) tanpa pustaka tambahan — sama dengan plugins/data-ukur/build.mjs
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

// Logo bawaan (opsional): logo-kemenhut.png & logo-svlk.png di folder ini ikut dalam paket sebagai data URL.
import { existsSync } from 'node:fs'
const logo = {}
for (const [k, f] of [['kiri', 'logo-kemenhut.png'], ['svlk', 'logo-svlk.png']])
  if (existsSync(join(DIR, f))) logo[k] = 'data:image/png;base64,' + readFileSync(join(DIR, f)).toString('base64')
const html = readFileSync(join(DIR, 'index.html'), 'utf8').replace('{}/*LOGO_BAWAAN*/', JSON.stringify(logo))
if (Object.keys(logo).length) console.log('Logo bawaan:', Object.keys(logo).join(', '))

mkdirSync(join(DIR, '../paket'), { recursive: true })
const keluar = join(DIR, `../paket/${manifest.id}-${manifest.versi}.puhhplugin`)
writeFileSync(keluar, zip([
  ['manifest.json', JSON.stringify(manifest, null, 2)],
  ['index.html', html],
  ['ikon.svg', readFileSync(join(DIR, 'ikon.svg'), 'utf8')],
]))
console.log(`Paket: ${keluar} (${(readFileSync(keluar).length / 1024).toFixed(0)} KB)`)
