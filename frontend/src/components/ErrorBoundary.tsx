import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  level?: 'app' | 'page'
  onReset?: () => void
  children?: ReactNode
}
interface State { error: unknown }

/**
 * Tangkap error render React supaya satu komponen crash tidak bikin layar putih total.
 * Dipakai dua lapis:
 *   - Lapis luar (main.jsx) → menjaga seluruh app.
 *   - Lapis dalam (Layout, key=pathname) → page crash tidak bunuh sidebar/topnav,
 *     dan reset otomatis saat pindah halaman.
 *
 * Props:
 *   - level: 'app' | 'page' (atur teks + tombol)
 *   - onReset: opsional, dipanggil saat klik "Coba lagi"
 */
export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error: unknown): State {
    return { error }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Log ke console (sumber utama diagnosa di desktop/web). Hindari kirim ke
    // server di sini - bisa memicu error berantai kalau backend juga bermasalah.
    console.error('[ErrorBoundary]', error, info?.componentStack)
  }

  handleReset = () => {
    this.setState({ error: null })
    this.props.onReset?.()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const isApp = this.props.level === 'app'
    const isDev = import.meta.env.DEV

    return (
      <div
        className="flex items-center justify-center p-6"
        style={{ minHeight: isApp ? '100vh' : '70vh', background: isApp ? 'var(--c-bg)' : 'transparent' }}
      >
        <div className="card p-6 max-w-lg w-full text-center">
          <div className="text-4xl mb-2">⚠</div>
          <p className="font-display text-xl font-bold" style={{ color: 'var(--c-danger)' }}>
            Terjadi Kesalahan
          </p>
          <p className="mt-2 text-sm" style={{ color: 'var(--c-text2)' }}>
            {isApp
              ? 'Aplikasi mengalami error tak terduga. Coba muat ulang.'
              : 'Halaman ini gagal ditampilkan. Bagian lain aplikasi masih bisa dipakai.'}
          </p>

          {isDev && (
            <pre
              className="mt-3 text-left text-[11px] overflow-auto rounded p-2"
              style={{ maxHeight: 200, background: 'var(--c-surface2)', color: 'var(--c-text2)' }}
            >
              {String((error as Error)?.stack || (error as Error)?.message || error)}
            </pre>
          )}

          <div className="flex gap-2 justify-center mt-4">
            <button className="btn btn-secondary btn-sm" onClick={this.handleReset}>
              Coba Lagi
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>
              Muat Ulang Aplikasi
            </button>
          </div>
        </div>
      </div>
    )
  }
}
