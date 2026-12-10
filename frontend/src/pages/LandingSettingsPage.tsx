/**
 * LandingSettingsPage - Superadmin manages landing page photo & audio
 */
import { useState, useEffect, useRef } from 'react'
import { Upload, Music, Image, RefreshCw, CheckCircle2, X, Volume2, VolumeX, Eye } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import type { Rec } from '../types/data'

export default function LandingSettingsPage() {
  const [config,       setConfig]     = useState<Rec | null>(null)
  const [photoFile,    setPhotoFile]  = useState<File | null>(null)
  const [audioFile,    setAudioFile]  = useState<File | null>(null)
  const [uploading,    setUploading]  = useState({ photo: false, audio: false })
  const [previewPhoto, setPreview]    = useState<string | null>(null)
  const photoRef = useRef<HTMLInputElement>(null)
  const audioRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    try {
      const { data } = await api.get('/admin/landing-config')
      setConfig(data)
    } catch {}
  }
  useEffect(() => { load() }, [])

  const uploadPhoto = async () => {
    if (!photoFile) return
    setUploading(u => ({ ...u, photo: true }))
    const fd = new FormData()
    fd.append('file', photoFile)
    try {
      await api.post('/admin/landing-photo', fd, { headers: { 'Content-Type': 'multipart/form-data' }, noSuccessToast: true })
      toast.success('Foto landing page berhasil diupload')
      setPhotoFile(null); setPreview(null)
      load()
    } catch (err) {
      tampilGalat(err, 'Unggah gagal')
    } finally { setUploading(u => ({ ...u, photo: false })) }
  }

  const uploadAudio = async () => {
    if (!audioFile) return
    setUploading(u => ({ ...u, audio: true }))
    const fd = new FormData()
    fd.append('file', audioFile)
    try {
      await api.post('/admin/landing-audio', fd, { headers: { 'Content-Type': 'multipart/form-data' }, noSuccessToast: true })
      toast.success('Audio landing page berhasil diupload')
      setAudioFile(null)
      load()
    } catch (err) {
      tampilGalat(err, 'Unggah gagal')
    } finally { setUploading(u => ({ ...u, audio: false })) }
  }

  const toggleAudio = async (enabled: boolean) => {
    try {
      await api.post('/admin/landing-audio-toggle', { enabled })
      toast.success(enabled ? 'Musik diaktifkan' : 'Musik dinonaktifkan')
      load()
    } catch {}
  }

  const handlePhotoChange = (f: File | null | undefined) => {
    if (!f) return
    if (!f.type.startsWith('image/')) { toast.error('Berkas harus berupa gambar'); return }
    setPhotoFile(f)
    const reader = new FileReader()
    reader.onload = () => setPreview(reader.result as string)
    reader.readAsDataURL(f)
  }

  return (
    <div className="page-enter space-y-5">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide flex items-center gap-2" style={{ color: 'var(--c-text)' }}>
          <Image size={20}/> Pengaturan Landing Page
        </h1>
        <p className="text-xs mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--c-text2)' }}>
          <span className="px-1.5 py-0.5 rounded text-[11px] font-bold"
            style={{ background: 'var(--t-merah-bg)', color: 'var(--t-merah-tx2)', border: '1px solid var(--t-merah-garis)' }}>
            SUPERADMIN ONLY
          </span>
          Ganti foto background dan musik halaman utama
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* ── Foto Background ── */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Image size={16} style={{ color: 'var(--c-accent)' }}/>
            <h2 className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Foto Background</h2>
          </div>

          {/* Preview saat ini */}
          {config?.photo_url && !previewPhoto && (
            <div>
              <div className="text-xs mb-1.5" style={{ color: 'var(--c-text2)' }}>Foto aktif saat ini:</div>
              <div className="relative rounded-xl overflow-hidden" style={{ height: 180 }}>
                <img src={config.photo_url} alt="Landing background"
                  className="w-full h-full object-cover"/>
                <div className="absolute inset-0 flex items-center justify-center"
                  style={{ background: 'rgba(0,0,0,0.3)' }}>
                  <Eye size={24} className="text-white opacity-70"/>
                </div>
              </div>
            </div>
          )}

          {/* Preview upload baru */}
          {previewPhoto && (
            <div>
              <div className="text-xs mb-1.5 flex items-center gap-2" style={{ color: 'var(--c-accent)' }}>
                <CheckCircle2 size={12}/> Pratinjau foto baru:
              </div>
              <div className="relative rounded-xl overflow-hidden" style={{ height: 180 }}>
                <img src={previewPhoto} alt="Pratinjau" className="w-full h-full object-cover"/>
                <button aria-label="Hapus foto" title="Hapus foto" onClick={() => { setPhotoFile(null); setPreview(null) }}
                  className="absolute top-2 right-2 p-1 rounded-full text-white"
                  style={{ background: 'rgba(0,0,0,0.5)' }}>
                  <X size={14}/>
                </button>
              </div>
            </div>
          )}

          {/* Drop zone */}
          <div
            onClick={() => photoRef.current?.click()}
            className="rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-all"
            style={{ borderColor: photoFile ? 'var(--c-accent)' : 'var(--c-border)' }}>
            <input ref={photoRef} type="file" accept="image/*" className="hidden"
              onChange={e => handlePhotoChange(e.target.files?.[0])}/>
            <Upload size={24} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }}/>
            <div className="text-sm font-medium" style={{ color: 'var(--c-text)' }}>
              {photoFile ? photoFile.name : 'Klik untuk pilih foto background'}
            </div>
            <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>JPG, PNG, WebP - disarankan 1920×1080px</div>
          </div>

          <button onClick={uploadPhoto} disabled={!photoFile || uploading.photo}
            className="btn btn-primary w-full">
            {uploading.photo
              ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</>
              : <><Upload size={14}/> Unggah Foto</>}
          </button>
        </div>

        {/* ── Musik ── */}
        <div className="card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Music size={16} style={{ color: 'var(--c-accent)' }}/>
            <h2 className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Musik Background</h2>
          </div>

          {/* Status audio saat ini */}
          {config?.audio_url && (
            <div className="p-3 rounded-xl space-y-3"
              style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm">
                  <Music size={14} style={{ color: 'var(--c-accent)' }}/>
                  <span style={{ color: 'var(--c-text)' }}>Musik aktif</span>
                </div>
                <button
                  onClick={() => toggleAudio(!config.audio_enabled)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold"
                  style={{
                    background: config.audio_enabled ? '#dcfce7' : '#f1f5f9',
                    color: config.audio_enabled ? 'var(--c-success)' : 'var(--t-abu-tx2)',
                  }}>
                  {config.audio_enabled
                    ? <><Volume2 size={12}/> Aktif</>
                    : <><VolumeX size={12}/> Nonaktif</>}
                </button>
              </div>
              <audio controls className="w-full" style={{ height: 36 }}>
                <source src={config.audio_url}/>
              </audio>
            </div>
          )}

          {/* Info lagu */}
          <div className="p-3 rounded-xl text-xs space-y-1"
            style={{ background: 'var(--t-biru-bg)', border: '1px solid var(--t-biru-garis)', color: 'var(--t-biru-tx)' }}>
            <div className="font-bold">Lagu yang dikonfigurasi:</div>
            <div>🎵 Backstreet Boys - Shape Of My Heart</div>
            <div style={{ color: '#3b82f6', opacity: 0.8 }}>Unggah berkas MP3 dari koleksi lokal Anda</div>
          </div>

          {/* Upload audio */}
          <div
            onClick={() => audioRef.current?.click()}
            className="rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-all"
            style={{ borderColor: audioFile ? 'var(--c-accent)' : 'var(--c-border)' }}>
            <input ref={audioRef} type="file" accept=".mp3,.ogg,.wav,.m4a,audio/*" className="hidden"
              onChange={e => setAudioFile(e.target.files?.[0] ?? null)}/>
            <Music size={24} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }}/>
            <div className="text-sm font-medium" style={{ color: 'var(--c-text)' }}>
              {audioFile ? audioFile.name : 'Klik untuk pilih berkas audio'}
            </div>
            <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>MP3, OGG, WAV, M4A</div>
          </div>

          <button onClick={uploadAudio} disabled={!audioFile || uploading.audio}
            className="btn btn-primary w-full">
            {uploading.audio
              ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</>
              : <><Upload size={14}/> Unggah Audio</>}
          </button>
        </div>
      </div>

      {/* Preview landing page */}
      <div className="card p-4">
        <div className="flex items-center gap-2 mb-3">
          <Eye size={14} style={{ color: 'var(--c-text2)' }}/>
          <h3 className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Info</h3>
        </div>
        <div className="text-xs space-y-1.5" style={{ color: 'var(--c-text2)' }}>
          <div>• Foto background akan tampil di halaman <strong>localhost</strong> (landing page) sebelum login.</div>
          <div>• Musik akan diputar otomatis saat halaman landing dibuka (user perlu klik tombol play jika browser memblokir autoplay).</div>
          <div>• Disarankan foto beresolusi tinggi (minimal 1920×1080px) untuk tampilan optimal.</div>
          <div>• Perubahan langsung berlaku tanpa reload backend.</div>
        </div>
      </div>
    </div>
  )
}
