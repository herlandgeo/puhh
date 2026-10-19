import { useState, useEffect } from 'react'
import api from '../utils/api'
import { version as CURRENT_VERSION } from '../../package.json'

export { CURRENT_VERSION }

export interface InfoPembaruan { version: string; url: string; name: string }

// Terima "owner/repo" atau full URL "https://github.com/owner/repo"
export function normalizeRepo(raw: string | null | undefined): string {
  const s = (raw || '').trim().replace(/\.git$/, '')
  const m = s.match(/github\.com\/([^/]+\/[^/]+)/)
  if (m) return m[1]
  if (/^[^/]+\/[^/]+$/.test(s)) return s
  return ''
}
const CACHE_KEY       = 'sipuhh_update_cache'
const DISMISSED_KEY   = 'sipuhh_update_dismissed'
const CACHE_TTL       = 24 * 60 * 60 * 1000  // 24 jam

function parseSemver(v: string | null | undefined): [number, number, number] {
  const parts = (v || '').replace(/^v/, '').split('.').map(Number)
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0]
}

export function isNewer(latest: string, current: string): boolean {
  const [la, lb, lc] = parseSemver(latest)
  const [ca, cb, cc] = parseSemver(current)
  if (la !== ca) return la > ca
  if (lb !== cb) return lb > cb
  return lc > cc
}

export default function useUpdateCheck() {
  const [updateInfo, setUpdateInfo] = useState<InfoPembaruan | null>(null)

  useEffect(() => {
    let cancelled = false

    async function check() {
      // Cache masih valid → pakai cache
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
        if (cached && Date.now() - cached.ts < CACHE_TTL) {
          if (!cancelled && cached.updateInfo) {
            const dismissed = localStorage.getItem(DISMISSED_KEY)
            if (dismissed !== cached.updateInfo.version) setUpdateInfo(cached.updateInfo)
          }
          return
        }
      } catch {}

      // Ambil github_repo + token dari backend
      try {
        const vResp = await api.get('/version', { silent: true })
        const githubRepo  = normalizeRepo(vResp.data?.github_repo  || '')
        const githubToken = (vResp.data?.github_token || '').trim()
        if (!githubRepo) return

        const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
        if (githubToken) headers['Authorization'] = `Bearer ${githubToken}`

        // Cek GitHub Releases API
        const ghResp = await fetch(
          `https://api.github.com/repos/${githubRepo}/releases/latest`,
          { headers }
        )
        if (!ghResp.ok) return

        const release = await ghResp.json()
        const latestTag = release.tag_name || ''
        const info: InfoPembaruan | null = isNewer(latestTag, CURRENT_VERSION)
          ? { version: latestTag.replace(/^v/, ''), url: release.html_url, name: release.name || latestTag }
          : null

        localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), updateInfo: info }))

        if (!cancelled && info) {
          const dismissed = localStorage.getItem(DISMISSED_KEY)
          if (dismissed !== info.version) setUpdateInfo(info)
        }
      } catch {}
    }

    check()
    return () => { cancelled = true }
  }, [])

  const dismiss = () => {
    if (updateInfo) localStorage.setItem(DISMISSED_KEY, updateInfo.version)
    setUpdateInfo(null)
  }

  return { updateInfo, dismiss }
}
