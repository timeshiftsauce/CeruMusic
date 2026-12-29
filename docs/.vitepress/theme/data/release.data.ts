import pkg from '../../../../package.json'
import { UPDATE_MIRRORS } from '../../../../update-server/src/mirrors'

export interface ReleaseAssetItem {
  name: string
  size: number
  browser_download_url: string
}

export interface ReleaseSnapshot {
  repo: string
  tag: string
  version: string
  publishedAt: string
  mirrors: string[]
  assets: ReleaseAssetItem[]
}

const DEFAULT_REPO = 'timeshiftsauce/CeruMusic'
const UPDATE_SERVER_INDEX = 'https://update.cerumusic.top/'

function buildReleaseAssetUrl(repo: string, tag: string, fileName: string): string {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`
}

function buildFallbackAssets(repo: string, version: string): ReleaseAssetItem[] {
  const cleanVer = version.replace(/^v/i, '')
  const tag = `v${cleanVer}`
  const names = [
    `ceru-music-${cleanVer}-win-x64-setup.exe`,
    `ceru-music-${cleanVer}-arm64.dmg`,
    `ceru-music-${cleanVer}-x64.dmg`,
    `ceru-music-${cleanVer}-arm64-mac.zip`,
    `ceru-music-${cleanVer}-x64-mac.zip`,
    `ceru-music-${cleanVer}-linux-x64.AppImage`,
    `ceru-music-${cleanVer}-linux-amd64.deb`,
    `ceru-music-${cleanVer}-linux-amd64.snap`
  ]
  return names.map((name) => ({
    name,
    size: 0,
    browser_download_url: buildReleaseAssetUrl(repo, tag, name)
  }))
}

declare const data: ReleaseSnapshot
export { data }

export default {
  async load(): Promise<ReleaseSnapshot> {
    const fallbackVersion = String(pkg.version || '2.8.0').replace(/^v/i, '')
    const fallbackTag = `v${fallbackVersion}`
    const mirrors = [...UPDATE_MIRRORS]

    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 6000)
      try {
        const res = await fetch(UPDATE_SERVER_INDEX, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'CeruMusic-Docs-Build'
          },
          signal: ctrl.signal
        })
        if (res.ok) {
          const payload = (await res.json()) as {
            repo?: string
            latest?: {
              tag?: string
              published_at?: string
              assets?: Array<{ name?: string; size?: number }>
            }
          }
          const repo = payload.repo || DEFAULT_REPO
          const tag = payload.latest?.tag || fallbackTag
          const version = tag.replace(/^v/i, '') || fallbackVersion
          const rawAssets = Array.isArray(payload.latest?.assets) ? payload.latest!.assets : []
          const assets: ReleaseAssetItem[] = rawAssets
            .filter(
              (a): a is { name: string; size?: number } =>
                typeof a?.name === 'string' &&
                !a.name.endsWith('.blockmap') &&
                !a.name.endsWith('.yml') &&
                !a.name.endsWith('.yaml')
            )
            .map((a) => ({
              name: a.name,
              size: typeof a.size === 'number' ? a.size : 0,
              browser_download_url: buildReleaseAssetUrl(repo, tag, a.name)
            }))

          if (assets.length > 0) {
            return {
              repo,
              tag,
              version,
              publishedAt: payload.latest?.published_at || '',
              mirrors,
              assets
            }
          }
        }
      } finally {
        clearTimeout(timer)
      }
    } catch {
      // Offline or update-server unreachable during local build: fall back to package.json version
    }

    return {
      repo: DEFAULT_REPO,
      tag: fallbackTag,
      version: fallbackVersion,
      publishedAt: '',
      mirrors,
      assets: buildFallbackAssets(DEFAULT_REPO, fallbackVersion)
    }
  }
}
