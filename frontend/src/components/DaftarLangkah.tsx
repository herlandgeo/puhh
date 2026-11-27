/**
 * Daftar proses bernomor (1 → 2 → 3 …) pengganti bar proses. Langkah selesai = centang hijau,
 * langkah aktif = nomor biru dengan cincin berdenyut halus, langkah gagal = silang merah, sisanya
 * abu-abu. Garis penghubung terisi bergeser lembut saat status berubah. Gaya: blok `.lk-*` di
 * akhir `index.css` (ikut tema terang/gelap lewat token `--c-*`).
 */
import { Check, X } from 'lucide-react'

export interface Langkah { label: string; ket?: string }

interface Props {
  langkah: Langkah[]
  /** indeks langkah yang sedang berjalan (0-based); `langkah.length` = semua selesai */
  aktif: number
  /** langkah aktif gagal/ditolak */
  gagal?: boolean
  /** label pengganti untuk langkah aktif saat gagal (mis. "Ditolak") */
  labelGagal?: string
  ringkas?: boolean
}

export default function DaftarLangkah({ langkah, aktif, gagal, labelGagal, ringkas }: Props) {
  return (
    <ol className={`lk ${ringkas ? 'lk-ringkas' : ''}`} aria-label="Tahap proses">
      {langkah.map((l, i) => {
        const keadaan = i < aktif ? 'selesai' : i === aktif ? (gagal ? 'gagal' : 'aktif') : 'nanti'
        return (
          <li key={i} className={`lk-item lk-${keadaan}`} aria-current={keadaan === 'aktif' ? 'step' : undefined}>
            {i > 0 && <span className="lk-garis"><span className="lk-isi" /></span>}
            <span className="lk-bulat">
              {keadaan === 'selesai' ? <Check size={12} strokeWidth={3} />
                : keadaan === 'gagal' ? <X size={12} strokeWidth={3} />
                : i + 1}
            </span>
            <span className="lk-teks">
              <span className="lk-label">{keadaan === 'gagal' && labelGagal ? labelGagal : l.label}</span>
              {!ringkas && l.ket && <span className="lk-ket">{l.ket}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
