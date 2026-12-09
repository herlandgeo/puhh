// Pemeriksa nomor versi rilis: keempat berkas versi harus sama (dan sama dengan tag bila diberikan).
// Pakai:  node scripts/cek_versi.mjs            -> cek keempatnya seragam
//         node scripts/cek_versi.mjs v3.0.13    -> juga cocok dengan tag
// Dijalankan workflow .github/workflows/rilis.yml pada setiap tag v*; jalankan juga sebelum membuat tag.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const akar = join(dirname(fileURLToPath(import.meta.url)), '..')
const baca = (p) => readFileSync(join(akar, p), 'utf8')
const ambil = (p, re) => {
  const m = baca(p).match(re)
  if (!m) throw new Error(`versi tidak ditemukan di ${p}`)
  return m[1]
}

const versi = {
  'backend-rs/src/sistem.rs (APP_VERSION)': ambil('backend-rs/src/sistem.rs', /APP_VERSION:\s*&str\s*=\s*"([^"]+)"/),
  'frontend/package.json': JSON.parse(baca('frontend/package.json')).version,
  'frontend/src-tauri/tauri.conf.json': JSON.parse(baca('frontend/src-tauri/tauri.conf.json')).version,
  'frontend/src-tauri/Cargo.toml': ambil('frontend/src-tauri/Cargo.toml', /^version\s*=\s*"([^"]+)"/m),
}

const tag = process.argv[2]?.replace(/^refs\/tags\//, '')
const harap = tag ? tag.replace(/^v/, '') : Object.values(versi)[0]
const gagal = tag && !/^v\d+\.\d+\.\d+$/.test(tag) ? [`tag "${tag}" bukan format vX.Y.Z`] : []
for (const [berkas, v] of Object.entries(versi)) {
  console.log(`${v === harap ? 'ok   ' : 'BEDA '} ${v.padEnd(10)} ${berkas}`)
  if (v !== harap) gagal.push(`${berkas} = ${v}, seharusnya ${harap}`)
}
if (gagal.length) {
  console.error('\nVersi tidak seragam:\n- ' + gagal.join('\n- '))
  process.exit(1)
}
console.log(`\nSemua versi = ${harap}`)
