import { useState, useEffect } from 'react'
import { bahasaAktif, simpanBahasa, type Bahasa } from '../utils/bahasa'
import { Download, Database, Shield, Github, Save, RefreshCw, Blocks, KeyRound } from 'lucide-react'
import { useConfirm } from '../components/ConfirmModal'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../hooks/useAuth'

// Versi aplikasi & pembanding semver: satu sumber dengan banner pembaruan.
import { CURRENT_VERSION, normalizeRepo, isNewer, cekPembaruanSekarang, klikPembaruan } from '../hooks/useUpdateCheck'
import type { JawabanCek } from '../hooks/useUpdateCheck'
import { IS_MOBILE } from '../mobile/platform'
import { fmtTglSlashJam, tglLokal } from '../utils/fmt'

import Spinner from '../components/Spinner'
import PengaturanAsisten from '../components/PengaturanAsisten'
export default function PengaturanPage() {
  const { hasRole } = useAuth()
  const [backupLoading,   setBackupLoading]   = useState(false)
  const [githubRepo,      setGithubRepo]      = useState('')
  const [githubToken,     setGithubToken]     = useState('')
  const [githubLoading,   setGithubLoading]   = useState(false)
  const [githubSaving,    setGithubSaving]    = useState(false)
  const [checkingUpdate,  setCheckingUpdate]  = useState(false)
  const [hasilCek,        setHasilCek]        = useState<(JawabanCek & { waktu: Date }) | null>(null)
  // Reset aktivasi: hanya aplikasi desktop (web → 404 → null, kartu tidak tampil).
  const [aktivasi,        setAktivasi]        = useState<{ diulang: boolean } | null>(null)
  const konfirmasi = useConfirm()

  useEffect(() => {
    if (!hasRole('superadmin')) return
    api.get('/sistem/aktivasi', { silent: true }).then(r => setAktivasi(r.data)).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- peran tidak berubah selama sesi

  const handleResetAktivasi = async () => {
    if (!await konfirmasi({
      title: 'Reset aktivasi komputer ini?',
      message: 'Saat aplikasi dibuka lagi, alamat dan sandi basis data akan diminta ulang. Tanpa sandi itu aplikasi tidak bisa dipakai di komputer ini.',
      confirmText: 'Reset aktivasi', variant: 'danger',
    })) return
    try {
      await api.post('/sistem/aktivasi', {})
      setAktivasi({ diulang: true })
      toast.success('Aktivasi direset. Tutup lalu buka lagi aplikasi untuk mengaktifkan ulang.', { duration: 8000 })
    } catch { /* toast galat dari api.ts */ }
  }

  useEffect(() => {
    if (!hasRole('admin')) return
    setGithubLoading(true)
    api.get('/admin/config/github', { silent: true })
      .then(r => {
        setGithubRepo(r.data?.github_repo   || '')
        setGithubToken(r.data?.github_token || '')
      })
      .catch(() => {})
      .finally(() => setGithubLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- peran tidak berubah selama sesi

  const handleSaveGithub = async () => {
    const repo = normalizeRepo(githubRepo)
    setGithubSaving(true)
    try {
      await api.post('/admin/config/github', { github_repo: repo, github_token: githubToken })
      setGithubRepo(repo)
      localStorage.removeItem('sipuhh_update_cache')
      toast.success('GitHub config disimpan')
    } catch {
      toast.error('Gagal menyimpan')
    } finally {
      setGithubSaving(false)
    }
  }

  // Cek lewat SERVER (`segar=1`, melewati simpanan 6 jam) — jalur yang sama dengan banner, jadi
  // hasilnya langsung tampil sebagai banner tanpa muat ulang. Admin: isian repo/token disimpan dulu.
  const handleCheckUpdate = async () => {
    setCheckingUpdate(true)
    try {
      if (hasRole('admin') && normalizeRepo(githubRepo)) {
        const repo = normalizeRepo(githubRepo)
        await api.post('/admin/config/github', { github_repo: repo, github_token: githubToken }, { silent: true })
        setGithubRepo(repo)
      }
      const { data, info } = await cekPembaruanSekarang()
      setHasilCek({ ...data, waktu: new Date() })
      if (data.galat) toast.error(data.galat, { duration: 7000 })
      else if (info) toast.success(`Versi baru v${info.version} tersedia`, { duration: 5000 })
      else toast.success(`Sudah versi terbaru (v${CURRENT_VERSION})`, { duration: 4000 })
    } catch (e) {
      toast.error(`Gagal cek pembaruan: ${e.response?.data?.error || e.message}`)
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleBackup = async () => {
    setBackupLoading(true)
    try {
      const resp = await api.get('/admin/backup', { responseType: 'blob' })
      const today = tglLokal().replace(/-/g, '')
      const url   = URL.createObjectURL(resp.data)
      const a     = document.createElement('a')
      a.href      = url
      a.download  = `backup_sipuhh_${today}.zip`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Backup berhasil diunduh')
    } catch {
      toast.error('Gagal membuat backup')
    } finally {
      setBackupLoading(false)
    }
  }

  return (
    <div className="page-enter space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide">PENGATURAN</h1>
        <p className="text-xs text-[var(--c-text2)]">Konfigurasi sistem &amp; utilitas admin</p>
      </div>

      {/* Asisten AI & plugin (superadmin) */}
      {hasRole('superadmin') && <PengaturanAsisten />}

      {/* Plugin aplikasi kini dikelola di menu Plugin → Kelola plugin */}
      {hasRole('superadmin') && (
        <div className="card p-3 flex items-center gap-2 text-xs">
          <Blocks size={15} style={{ color: 'var(--c-accent)' }} />
          <span>Plugin Aplikasi (pasang, perbarui, copot, izin user) sekarang ada di menu <b>Plugin</b>.</span>
          <div className="flex-1" />
          <Link to="/plugin?tab=kelola" className="btn btn-secondary btn-sm">Buka Kelola plugin</Link>
        </div>
      )}

      {/* Bahasa tampilan — semua pengguna (per peramban, lihat utils/bahasa.ts) */}
      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-2 font-semibold text-sm">Bahasa Tampilan</div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span>Bahasa aplikasi di peramban ini:</span>
          <select className="input" style={{ maxWidth: 220 }} value={bahasaAktif()}
            onChange={e => simpanBahasa(e.target.value as Bahasa)}>
            <option value="id">Bahasa Indonesia</option>
            <option value="en">English</option>
          </select>
          <span className="text-[var(--c-text2)]">Menu & judul grup berganti bahasa; halaman lain masih dalam Bahasa Indonesia.</span>
        </div>
      </div>

      {/* Pembaruan aplikasi — semua pengguna */}
      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Download size={15} style={{ color: 'var(--c-accent)' }} />
          Pembaruan Aplikasi
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span>Versi terpasang: <b>v{CURRENT_VERSION}</b></span>
          {hasilCek?.terbaru?.versi && (
            <span>Rilis terbaru di GitHub: <b>v{hasilCek.terbaru.versi}</b></span>
          )}
          <div className="flex-1" />
          <button className="btn btn-primary btn-sm gap-1.5" onClick={handleCheckUpdate} disabled={checkingUpdate}>
            {checkingUpdate ? <Spinner size={12}/> : <RefreshCw size={12}/>}
            Cek pembaruan sekarang
          </button>
        </div>
        {hasilCek && (() => {
          const t = hasilCek.terbaru
          const baru = !!t?.versi && isNewer(t.versi, CURRENT_VERSION)
          const unduh = t && ((IS_MOBILE ? t.unduh_android : t.unduh_windows) || t.url)
          return (
            <div className="text-xs rounded px-3 py-2"
              style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              {hasilCek.galat ? (
                <span style={{ color: 'var(--c-danger, var(--c-danger))' }}>{hasilCek.galat}</span>
              ) : baru ? (
                <span>
                  Versi baru <b>v{t!.versi}</b> tersedia — banner pembaruan sudah ditampilkan di atas.{' '}
                  {unduh && <a href={unduh} target="_blank" rel="noopener noreferrer" onClick={klikPembaruan}
                    className="underline font-semibold">
                    {(IS_MOBILE ? t!.unduh_android : t!.unduh_windows) ? 'Unduh pembaruan' : 'Lihat di GitHub Releases'}
                  </a>}
                </span>
              ) : (
                <span>Aplikasi sudah versi terbaru.</span>
              )}
              <span className="text-[var(--c-text3)]"> · dicek {fmtTglSlashJam(hasilCek.waktu.toISOString())}</span>
            </div>
          )
        })()}
      </div>

      {/* GitHub Release Update Check */}
      {hasRole('admin') && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Github size={15} className="text-slate-400" />
            Update Otomatis - GitHub Releases
          </div>
          <p className="text-xs text-[var(--c-text2)] leading-relaxed">
            Isi dengan nama repo GitHub (format: <code className="bg-[var(--c-surface2)] px-1 rounded">owner/repo</code>).
            Server mengecek rilis terbaru (bukan Draft/Pre-release, tag <code className="bg-[var(--c-surface2)] px-1 rounded">v&lt;versi&gt;</code>)
            paling lama tiap 6 jam dan menampilkan banner bila ada versi baru.
          </p>
          {githubLoading ? (
            <div className="flex items-center gap-2 text-xs text-[var(--c-text3)]">
              <Spinner size={12}/> Memuat…
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <input
                  className="input text-sm flex-1"
                  placeholder="owner/repo atau https://github.com/owner/repo"
                  value={githubRepo}
                  onChange={e => setGithubRepo(e.target.value)}
                />
                <button
                  className="btn btn-primary btn-sm gap-1.5"
                  onClick={handleSaveGithub}
                  disabled={githubSaving}
                >
                  {githubSaving ? <Spinner size={12}/> : <Save size={12}/>}
                  Simpan
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  className="input text-sm flex-1 font-mono text-xs"
                  placeholder="GitHub Personal Access Token (untuk repo private)"
                  type="password"
                  value={githubToken}
                  onChange={e => setGithubToken(e.target.value)}
                />
                <button
                  className="btn btn-secondary btn-sm gap-1.5"
                  onClick={handleCheckUpdate}
                  disabled={checkingUpdate || !githubRepo.trim()}
                  title="Simpan repo & token, lalu cek rilis terbaru lewat server"
                >
                  {checkingUpdate ? <Spinner size={12}/> : <RefreshCw size={12}/>}
                  Simpan &amp; Cek
                </button>
              </div>
              <p className="text-xs text-[var(--c-text3)]">
                Token diperlukan jika repo private. Buat di GitHub → Settings → Developer settings → Personal access tokens:
                Fine-grained token untuk repo ini dengan izin <b>Contents: Read-only</b> (atau token classic dengan scope <code className="bg-[var(--c-surface2)] px-1 rounded">repo</code>).
                Token hanya disimpan di server, tidak dikirim ke peramban.
              </p>
            </>
          )}
        </div>
      )}

      {/* Aktivasi perangkat (desktop, superadmin) */}
      {aktivasi && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <KeyRound size={15} style={{ color: 'var(--c-accent)' }} />
            Aktivasi Perangkat
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-[var(--c-text2)]">
              {aktivasi.diulang
                ? 'Aktivasi sudah direset. Tutup lalu buka lagi aplikasi untuk memasukkan alamat dan sandi basis data.'
                : 'Minta ulang alamat dan sandi basis data di komputer ini, mis. setelah sandi Supabase diganti atau komputer berpindah tangan.'}
            </span>
            <div className="flex-1" />
            {!aktivasi.diulang && (
              <button className="btn btn-secondary btn-sm gap-1.5" onClick={handleResetAktivasi}>
                <KeyRound size={12}/> Reset aktivasi
              </button>
            )}
          </div>
        </div>
      )}

      {/* Backup Data */}
      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Database size={15} className="text-amber-400" />
          Backup Data
        </div>
        <p className="text-xs text-[var(--c-text2)] leading-relaxed">
          ZIP berisi CSV semua baris tiap tabel, LAPORAN_BACKUP.txt, dan SQL dump bila tersedia.
          Buka LAPORAN_BACKUP.txt: bila tertulis "SQL dump: TIDAK ADA", cadangan lengkap dibuat
          dengan scripts/backup_db.py di server.
        </p>

        {hasRole('admin') ? (
          <button
            className="btn btn-primary btn-sm gap-2"
            onClick={handleBackup}
            disabled={backupLoading}
          >
            {backupLoading
              ? <><Spinner size={13}/> Membuat backup…</>
              : <><Download size={13}/> Unduh Backup</>}
          </button>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[var(--c-text3)]">
            <Shield size={13}/> Fitur ini hanya tersedia untuk Admin ke atas.
          </div>
        )}
      </div>
    </div>
  )
}
