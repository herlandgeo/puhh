// Keputusan saat refresh token ditolak/tak terjawab. Modul murni (tanpa efek samping)
// supaya bisa diuji; dipakai `api.ts` dan `useAuth.tsx`.

/** Server MENOLAK sesi (401/403/422) → masuk ulang. Lainnya (offline, server tak terjangkau) → tahan sesi. */
export function nasibRefresh(kode?: number): 'login' | 'tahan' {
  return kode === 401 || kode === 403 || kode === 422 ? 'login' : 'tahan'
}
