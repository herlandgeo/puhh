/**
 * Pengaturan → Asisten AI & Plugin (superadmin): kunci API Anthropic, model, siapa yang boleh
 * memakai, dan plugin. Plugin = berkas JSON berisi instruksi, kueri SELECT berparameter, dan saran
 * pertanyaan — tanpa kode, sehingga tidak dapat mengubah data maupun arsitektur aplikasi.
 */
import { useEffect, useRef, useState } from 'react'
import { Sparkles, Save, Upload, Trash2, Download, Puzzle, KeyRound } from 'lucide-react'
import api from '../utils/api'
import toast from 'react-hot-toast'
import Spinner from './Spinner'
import { useConfirm } from './ConfirmModal'

type PluginRingkas = {
  id: string; nama: string; versi: string; pembuat: string; deskripsi: string; saran: string[]
  kueri: { nama: string; deskripsi: string; parameter: string[] }[]
}
type Konfig = {
  aktif: boolean; model: string; role_min: string; model_pilihan: string[]
  ada_kunci: boolean; kunci_dari_env: boolean; kunci_akhir: string; plugins: PluginRingkas[]
}

const CONTOH_PLUGIN = {
  id: 'stok-per-tpk',
  nama: 'Stok per TPK',
  versi: '1.0',
  pembuat: 'Tim PUHH',
  deskripsi: 'Kueri siap pakai untuk stok batang aktif per TPK.',
  instruksi: 'Bila ditanya stok per TPK, gunakan kueri plugin stok_tpk. Sebut kode TPK persis seperti di master TPK.',
  kueri: [
    {
      nama: 'stok_tpk',
      deskripsi: 'Stok batang AKTIF (batang & volume m³) per kelompok jenis untuk satu kode TPK.',
      sql: "SELECT kelompok_jenis, COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume_m3 FROM t_lhp_batang WHERE status_baris = 'AKTIF' AND kode_tpk = :tpk GROUP BY kelompok_jenis ORDER BY kelompok_jenis",
      parameter: [{ nama: 'tpk', deskripsi: 'Kode TPK, mis. TPK-ANT-KM88' }],
    },
  ],
  saran: ['Berapa stok di TPK-ANT-KM88?'],
}

const NAMA_MODEL: Record<string, string> = {
  'claude-opus-5-5': 'Claude Opus 5.5 (paling cermat)',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5 (seimbang)',
  'claude-haiku-5-5': 'Claude Haiku 5.5 (paling hemat)',
}

export default function PengaturanAsisten() {
  const konfirmasi = useConfirm()
  const [k, setK] = useState<Konfig | null>(null)
  const [kunci, setKunci] = useState('')
  const [simpan, setSimpan] = useState(false)
  const [teksPlugin, setTeksPlugin] = useState('')
  const berkas = useRef<HTMLInputElement>(null)

  const muat = () => api.get<Konfig>('/asisten/config').then(r => setK(r.data)).catch(() => {})
  useEffect(() => { muat() }, [])

  const simpanKonfig = async (tambahan: Record<string, unknown> = {}) => {
    if (!k) return
    setSimpan(true)
    try {
      await api.put('/asisten/config', { aktif: k.aktif, model: k.model, role_min: k.role_min, api_key: kunci, ...tambahan })
      setKunci('')
      toast.success('Pengaturan asisten disimpan')
      muat()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSimpan(false) }
  }

  const pasang = async (teks: string) => {
    let isi: unknown
    try { isi = JSON.parse(teks) } catch { toast.error('Isi plugin bukan JSON yang sah'); return }
    try {
      const { data } = await api.post('/asisten/plugin', { plugin: isi })
      toast.success(data.diganti ? `Plugin ${data.id} diperbarui` : `Plugin ${data.id} terpasang`)
      setTeksPlugin('')
      muat()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memasang plugin') }
  }

  const hapus = async (p: PluginRingkas) => {
    if (!await konfirmasi({ title: 'Hapus plugin?', message: `Plugin "${p.nama}" akan dilepas dari asisten.`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/asisten/plugin/${encodeURIComponent(p.id)}`); toast.success('Plugin dihapus'); muat() }
    catch (e) { toast.error(e.response?.data?.error || 'Gagal menghapus') }
  }

  const unduhContoh = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(CONTOH_PLUGIN, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a'); a.href = url; a.download = 'contoh-plugin-puhh.json'; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles size={16} style={{ color: 'var(--c-accent)' }} />
        <h2 className="font-semibold">Asisten AI & Plugin</h2>
        <span className="badge badge-blue">Hanya baca</span>
      </div>
      <p className="text-xs" style={{ color: 'var(--c-text2)' }}>
        Asisten menjawab pertanyaan pengguna dengan membaca basis data (SELECT di transaksi hanya-baca). Asisten
        <b> tidak dapat</b> menambah, mengubah, atau menghapus data, pengaturan, maupun arsitektur aplikasi. Pertanyaan dan
        hasil kueri dikirim ke layanan Claude (Anthropic) untuk diolah; tabel akun & konfigurasi tidak pernah dibaca.
      </p>

      {!k ? <div className="flex justify-center py-4"><Spinner /></div> : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="label flex items-center gap-1"><KeyRound size={12} /> Kunci API Anthropic</label>
              <input type="password" className="input font-mono text-xs" value={kunci} autoComplete="off"
                placeholder={k.ada_kunci ? `Tersimpan ${k.kunci_akhir}${k.kunci_dari_env ? ' (dari env ANTHROPIC_API_KEY)' : ''} — isi untuk mengganti` : 'sk-ant-…'}
                onChange={e => setKunci(e.target.value)} />
              <div className="text-[11px] mt-1" style={{ color: 'var(--c-text2)' }}>
                Disimpan di server, tidak pernah dikirim ke peramban.
                {k.ada_kunci && !k.kunci_dari_env && (
                  <button className="ml-2 underline text-red-500" onClick={() => simpanKonfig({ hapus_kunci: true, api_key: '' })}>Hapus kunci</button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Model</label>
                <select className="input text-xs" value={k.model} onChange={e => setK({ ...k, model: e.target.value })}>
                  {k.model_pilihan.map(m => <option key={m} value={m}>{NAMA_MODEL[m] || m}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Boleh dipakai oleh</label>
                <select className="input text-xs" value={k.role_min} onChange={e => setK({ ...k, role_min: e.target.value })}>
                  <option value="viewer">Semua (viewer ke atas)</option>
                  <option value="operator">Operator ke atas</option>
                  <option value="admin">Admin ke atas</option>
                  <option value="superadmin">Superadmin saja</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs col-span-2">
                <input type="checkbox" checked={k.aktif} onChange={e => setK({ ...k, aktif: e.target.checked })} />
                Aktifkan Asisten AI
              </label>
            </div>
          </div>
          <div className="flex justify-end">
            <button className="btn btn-primary btn-sm" onClick={() => simpanKonfig()} disabled={simpan}>
              {simpan ? <Spinner size={13} /> : <Save size={13} />} Simpan
            </button>
          </div>

          <div className="border-t border-[var(--c-border)] pt-3 space-y-2">
            <div className="flex items-center gap-2">
              <Puzzle size={14} /><b className="text-sm">Plugin</b>
              <span className="text-[11px]" style={{ color: 'var(--c-text2)' }}>
                berkas .json: panduan + kueri SELECT berparameter (<code>:nama</code>) + saran pertanyaan
              </span>
              <div className="flex-1" />
              <button className="btn btn-secondary btn-sm" onClick={unduhContoh}><Download size={13} /> Contoh plugin</button>
              <button className="btn btn-secondary btn-sm" onClick={() => berkas.current?.click()}><Upload size={13} /> Pasang dari berkas</button>
              <input ref={berkas} type="file" accept=".json,application/json" className="hidden"
                onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pasang(await f.text()) }} />
            </div>

            {k.plugins.length === 0
              ? <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Belum ada plugin terpasang.</div>
              : (
                <table className="tbl text-xs">
                  <thead><tr><th>Plugin</th><th>Kueri</th><th>Saran</th><th className="ctr">Hapus</th></tr></thead>
                  <tbody>
                    {k.plugins.map(p => (
                      <tr key={p.id}>
                        <td>
                          <b>{p.nama}</b> <span className="font-mono" style={{ color: 'var(--c-text2)' }}>{p.id}{p.versi && ` v${p.versi}`}</span>
                          {p.deskripsi && <div style={{ color: 'var(--c-text2)' }}>{p.deskripsi}</div>}
                        </td>
                        <td>{p.kueri.map(q => <div key={q.nama} className="font-mono" title={q.deskripsi}>
                          {q.nama}({q.parameter.join(', ')})</div>)}</td>
                        <td>{p.saran.length}</td>
                        <td className="ctr">
                          <button className="btn btn-secondary btn-sm p-1.5" onClick={() => hapus(p)}><Trash2 size={12} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

            <details className="text-xs">
              <summary className="cursor-pointer" style={{ color: 'var(--c-text2)' }}>Tempel isi plugin (JSON)</summary>
              <textarea className="input font-mono text-[11px] mt-1" rows={8} value={teksPlugin}
                placeholder={JSON.stringify(CONTOH_PLUGIN, null, 2)} onChange={e => setTeksPlugin(e.target.value)} />
              <div className="flex justify-end mt-1">
                <button className="btn btn-primary btn-sm" disabled={!teksPlugin.trim()} onClick={() => pasang(teksPlugin)}>
                  <Puzzle size={13} /> Pasang plugin
                </button>
              </div>
            </details>
          </div>
        </>
      )}
    </div>
  )
}
