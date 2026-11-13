import { Routes, Route, Navigate } from 'react-router-dom'
import { useState, useEffect, lazy, Suspense, type ReactNode } from 'react'
import { AuthProvider, useAuth } from './hooks/useAuth'
import { ConfirmProvider } from './components/ConfirmModal'
import Layout               from './components/Layout'
import LandingPage          from './pages/LandingPage'
import LoginPage            from './pages/LoginPage'
import Spinner              from './components/Spinner'
import LayarMuat            from './components/LayarMuat'
import { IS_MOBILE }        from './mobile/platform'
import { useStatusServer, periksaServer } from './utils/statusServer'

// Halaman besar diunduh saat pertama kali dibuka, bukan sekaligus di awal.
// Tanpa ini pembukaan pertama harus menunggu seluruh aplikasi (±3 MB) terunduh,
// termasuk peta dan editor dokumen yang jarang dipakai.
const LHCPage = lazy(() => import('./pages/LHCPage'))
const PengukuranPage = lazy(() => import('./pages/PengukuranPage'))
const LHPPage = lazy(() => import('./pages/LHPPage'))
const PenjualanPage = lazy(() => import('./pages/PenjualanPage'))
const LaporanPage = lazy(() => import('./pages/LaporanPage'))
const ScanPage = lazy(() => import('./pages/ScanPage'))
const MasterPage = lazy(() => import('./pages/MasterPage'))
const CustomerPage = lazy(() => import('./pages/CustomerPage'))
const UserPage = lazy(() => import('./pages/UserPage'))
const AuditLogPage = lazy(() => import('./pages/AuditLogPage'))
const QueryEditorPage = lazy(() => import('./pages/QueryEditorPage'))
const LandingSettingsPage = lazy(() => import('./pages/LandingSettingsPage'))
const PengaturanPage = lazy(() => import('./pages/PengaturanPage'))
const MapPage = lazy(() => import('./pages/MapPage'))
const StapelPage = lazy(() => import('./pages/StapelPage'))
const PenarikanPage = lazy(() => import('./pages/PenarikanPage'))
const IndustriPortal = lazy(() => import('./pages/IndustriPortal'))
const PluginLauncher = lazy(() => import('./pages/plugin/PluginLauncher'))
const PersetujuanPage = lazy(() => import('./pages/PersetujuanPage'))
const AfkirKbPage = lazy(() => import('./pages/AfkirKbPage'))
const PluginHost = lazy(() => import('./pages/plugin/PluginHost'))
// Tampilan ponsel dimuat terpisah: pada build web ia tidak pernah diunduh,
// jadi pustaka peta dan seluruh layar ponsel tidak membebani pembukaan pertama.
const MobileApp = lazy(() => import('./mobile/MobileApp'))
// Dashboard memakai pustaka grafik yang berat dan baru dibuka setelah masuk,
// jadi tidak perlu ikut diunduh di halaman login.
const Dashboard = lazy(() => import('./pages/Dashboard'))
// Purwarupa gaya antarmuka; tanpa data nyata, tidak masuk menu. Hapus berkas
// dan baris ini kalau gayanya tidak jadi dipakai.
const ContohGaya = lazy(() => import('./pages/ContohGaya'))
const PratinjauKerangka = lazy(() => import('./pages/PratinjauKerangka'))
const PratinjauPortal = lazy(() => import('./pages/PratinjauKerangka').then(m => ({ default: m.PratinjauPortal })))

function DbOfflineBanner() {
  const status = useStatusServer()
  const [ditutup, setDitutup] = useState(false)
  useEffect(() => { if (status === 'tersambung') setDitutup(false) }, [status])
  if (ditutup || (status !== 'putus' && status !== 'basisdata')) return null
  const teks = status === 'putus'
    ? 'Aplikasi belum tersambung ke server. Periksa internet, lalu tekan Coba Lagi.'
    : 'Server aktif, tetapi basis data belum bisa dibuka. Coba lagi sebentar lagi.'
  return (
    <div role="alert" style={{
      position: 'fixed', left: 0, right: 0, bottom: 24, zIndex: 9999,
      background: 'var(--c-danger-bg)', color: 'var(--c-danger)',
      borderTop: '1px solid var(--c-danger)',
      padding: '8px 12px', fontSize: 13,
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    }}>
      <span>{teks}</span>
      <span style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
        <button className="btn btn-secondary btn-sm" onClick={() => periksaServer()}>Coba Lagi</button>
        <button className="btn btn-secondary btn-sm" onClick={() => setDitutup(true)} aria-label="Tutup peringatan">Tutup</button>
      </span>
    </div>
  )
}

function RolesRoute({ children, roles }: { children: ReactNode; roles: string[] }) {
  const { user, loading } = useAuth()
  if (loading) return (
    <LayarMuat ringkas />
  )
  if (!user) return <Navigate to="/" replace />
  if (!roles.includes(user.role)) return (
    <div className="flex items-center justify-center text-center" style={{ minHeight: '60vh' }}>
      <div>
        <p className="font-display text-2xl font-bold" style={{ color: 'var(--c-danger)' }}>AKSES DITOLAK</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--c-text2)' }}>
          Halaman ini hanya untuk <strong style={{ color: 'var(--c-text)' }}>Operator</strong> dan <strong style={{ color: 'var(--c-text)' }}>Superadmin</strong>.
        </p>
      </div>
    </div>
  )
  return children
}

function ProtectedRoute({ children, minRole, perm }: { children: ReactNode; minRole?: string; perm?: string }) {
  const { user, loading, hasRole, can } = useAuth()
  if (loading) return (
    <LayarMuat ringkas />
  )
  if (!user) return <Navigate to="/" replace />
  // `perm` (matrix m_role_permission) menang; `minRole` = fallback lama.
  const denied = perm ? !can(perm) : (minRole && !hasRole(minRole))
  if (denied) return (
    <div className="flex items-center justify-center text-center" style={{ minHeight: '60vh' }}>
      <div>
        <p className="font-display text-2xl font-bold" style={{ color: 'var(--c-danger)' }}>AKSES DITOLAK</p>
        <p className="mt-2 text-sm" style={{ color: 'var(--c-text2)' }}>
          {perm
            ? <>Hak akses fitur belum diberikan untuk role <strong style={{ color: 'var(--c-text)' }}>{user.role}</strong>.<br/>Minta superadmin mencentangnya di <strong style={{ color: 'var(--c-text)' }}>Pengaturan → Hak Akses</strong>.</>
            : <>Role minimal: <strong style={{ color: 'var(--c-text)' }}>{minRole}</strong></>}
        </p>
      </div>
    </div>
  )
  return children
}

function AppRoutes() {
  const { user, loading, can } = useAuth()

  if (loading) return (
    <LayarMuat />
  )

  return (
    <Suspense fallback={<LayarMuat />}>
    <Routes>
      {/* Landing page - selalu accessible (login maupun belum) */}
      <Route path="/"      element={<LandingPage />} />
      <Route path="/contoh-gaya" element={<ContohGaya />} />
      <Route path="/pratinjau-portal" element={<PratinjauPortal />} />
      <Route path="/pratinjau-kerangka" element={<PratinjauKerangka />}>
        <Route index element={
          <div className="p-4">
            <div className="card p-4">Isi halaman contoh — kerangka di sekitarnya yang sedang diperiksa.</div>
          </div>} />
        {/* Halaman asli dimuat tanpa masuk, untuk memeriksa pita & panelnya.
            API tetap menolak tanpa token, jadi tabelnya kosong. */}
        <Route path="dashboard"  element={<Dashboard />} />
        <Route path="penjualan"  element={<PenjualanPage />} />
        <Route path="lhp"        element={<LHPPage />} />
        <Route path="pengukuran" element={<PengukuranPage />} />
        <Route path="map"        element={<MapPage />} />
      </Route>
      <Route path="/login" element={user ? <Navigate to={user.role === 'industri' ? '/industri' : '/dashboard'} replace /> : <LoginPage />} />

      {/* Portal Industri - terpisah dari app internal. Masuk: akun industri, superadmin, atau role
          yang diberi izin "portal_industri" di Hak Akses; lainnya melihat AKSES DITOLAK di dalam
          kerangka aplikasi (menu Portal Industri tetap tampil untuk semua pengguna). */}
      <Route path="/industri"
        element={user
          ? ((user.role === 'industri' || can('portal_industri')) ? <IndustriPortal /> : <Navigate to="/akses-industri" replace />)
          : <Navigate to="/" replace />} />

      {/* App layout - hanya jika sudah login. Akun industri dialihkan ke portal-nya */}
      <Route element={user
        ? (user.role === 'industri' ? <Navigate to="/industri" replace /> : <Layout />)
        : <Navigate to="/" replace />}>
        <Route path="dashboard"        element={<Dashboard />} />
        <Route path="lhc"              element={<LHCPage />} />
        <Route path="pengukuran"       element={<PengukuranPage />} />
        <Route path="lhp"              element={<LHPPage />} />
        <Route path="penjualan"        element={<PenjualanPage />} />
        <Route path="bucking"          element={<Navigate to="/lhp" replace />} />
        <Route path="customer"         element={<ProtectedRoute perm="master_customer"><CustomerPage /></ProtectedRoute>} />
        <Route path="stapel"           element={<StapelPage />} />
        <Route path="penarikan"        element={<ProtectedRoute minRole="viewer"><PenarikanPage /></ProtectedRoute>} />
        <Route path="laporan"          element={<ProtectedRoute minRole="viewer"><LaporanPage /></ProtectedRoute>} />
        <Route path="scan"             element={<RolesRoute roles={['operator','superadmin']}><ScanPage /></RolesRoute>} />
        <Route path="map"              element={<MapPage />} />
        <Route path="master"           element={<ProtectedRoute perm="master_data"><MasterPage /></ProtectedRoute>} />
        <Route path="users"            element={<ProtectedRoute perm="lihat_users"><UserPage /></ProtectedRoute>} />
        <Route path="audit-log"        element={<ProtectedRoute perm="lihat_audit"><AuditLogPage /></ProtectedRoute>} />
        <Route path="query-editor"     element={<ProtectedRoute perm="view_query_editor"><QueryEditorPage /></ProtectedRoute>} />
        <Route path="landing-settings" element={<ProtectedRoute perm="view_landing_settings"><LandingSettingsPage /></ProtectedRoute>} />
        <Route path="pengaturan"       element={<ProtectedRoute perm="view_app_config"><PengaturanPage /></ProtectedRoute>} />
        <Route path="plugin"           element={<PluginLauncher />} />
        <Route path="persetujuan"      element={<ProtectedRoute minRole="viewer"><PersetujuanPage /></ProtectedRoute>} />
        <Route path="afkir-kb"         element={<ProtectedRoute minRole="viewer"><AfkirKbPage /></ProtectedRoute>} />
        <Route path="plugin/:id"       element={<PluginHost />} />
        <Route path="akses-industri"   element={<ProtectedRoute perm="portal_industri"><Navigate to="/industri" replace /></ProtectedRoute>} />
      </Route>

      <Route path="*" element={<Navigate to={user ? (user.role === 'industri' ? '/industri' : '/dashboard') : '/'} replace />} />
    </Routes>
    </Suspense>
  )
}

export default function App() {
  // Android (build mobile) → shell lapangan mandiri (auth Bearer, offline-first).
  if (IS_MOBILE) return (
    <ConfirmProvider>
      <Suspense fallback={<LayarMuat />}><MobileApp /></Suspense>
    </ConfirmProvider>
  )
  return (
    <AuthProvider>
      <ConfirmProvider>
        <DbOfflineBanner />
        <AppRoutes />
      </ConfirmProvider>
    </AuthProvider>
  )
}
