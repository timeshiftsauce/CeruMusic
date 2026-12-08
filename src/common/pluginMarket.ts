import {
  evaluatePluginCompatibility,
  type HostEnvironment,
  type PluginCompatibilityResult,
  type PluginRequirements
} from './pluginCompatibility'

export type MarketIcon = (
  | { type: 'preset'; name: string }
  | { type: 'emoji'; text: string }
  | { type: 'image'; src: string }
) & { hue?: number }

export function parseMarketIcon(value: unknown): MarketIcon | undefined {
  if (!value || typeof value !== 'object') return
  const icon = value as Record<string, unknown>
  const { hue } = icon
  if (
    hue !== undefined &&
    !(typeof hue === 'number' && Number.isInteger(hue) && hue >= 0 && hue < 360)
  )
    return
  const color = typeof hue === 'number' ? { hue } : {}
  if (
    icon.type === 'preset' &&
    typeof icon.name === 'string' &&
    /^[a-z][a-z0-9-]{0,63}$/.test(icon.name)
  )
    return { type: 'preset', name: icon.name, ...color }
  if (
    icon.type === 'emoji' &&
    typeof icon.text === 'string' &&
    icon.text.length <= 48 &&
    /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(icon.text) &&
    [...new Intl.Segmenter().segment(icon.text)].length === 1
  )
    return { type: 'emoji', text: icon.text, ...color }
  if (icon.type === 'image' && typeof icon.src === 'string' && icon.src.length <= 2048) {
    try {
      const url = new URL(icon.src)
      if (url.protocol === 'https:' && !url.username && !url.password)
        return { type: 'image', src: url.href, ...color }
    } catch {
      return undefined
    }
  }
  return undefined
}

export interface MarketEntry {
  id: string
  name: string
  icon?: MarketIcon
  version: string
  description: string
  author: string
  license: string
  apiVersion: 2 | 3
  download: string
  sha256: string
  requires?: PluginRequirements
}

export interface MarketPreferences {
  route: string
  mirrors: string[]
}

export interface MarketRoute {
  id: string
  name: string
  ms: number | null
}

export interface MarketState {
  entries: MarketEntry[]
  preferences: MarketPreferences
  routes: MarketRoute[]
  active: string | null
  checkedAt: number
  cached: boolean
  host?: HostEnvironment
}

export type MarketInstall = Pick<MarketEntry, 'id' | 'apiVersion' | 'sha256'> & {
  previous: string | null
}

export interface MarketInstalled {
  version: string
  runtime: number | string
  development?: boolean
}

export interface MarketReview {
  signature: 'unsigned' | 'verified-trusted' | 'verified-untrusted'
  permissions: {
    key: string
    name: string
    title: string
    reason: string
    scope?: Record<string, unknown>
    optional: boolean
    change?: '新增' | '范围变更'
  }[]
  componentViews: boolean
  requires?: PluginRequirements
  compatibility?: PluginCompatibilityResult
}

export type MarketQuickUpdateResult =
  | { status: 'updated'; id: string; version: string; previousVersion: string }
  | { status: 'needs-review'; key: string; entry: MarketEntry; review: MarketReview }

// Compare the numeric release first, then SemVer prerelease identifiers.
export function compareMarketVersions(left: string, right: string): number {
  const parts = (version: string) => version.replace(/^v/, '').split('+')[0].split(/-(.*)/s)
  const [a, preA] = parts(left)
  const [b, preB] = parts(right)
  const cmp = (x: string, y: string) => x.localeCompare(y, 'en', { numeric: true })
  const release = cmp(a, b)
  if (release || preA === preB) return release
  if (!preA || !preB) return preA ? -1 : 1
  const x = preA.split('.'),
    y = preB.split('.')
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue
    const nx = /^\d+$/.test(x[i]),
      ny = /^\d+$/.test(y[i])
    if (nx !== ny) return nx ? -1 : 1
    return nx ? cmp(x[i], y[i]) : x[i] < y[i] ? -1 : 1
  }
  return x.length - y.length
}

export function marketAction(
  entry: MarketEntry,
  current?: MarketInstalled,
  host?: HostEnvironment
) {
  const compat = host ? evaluatePluginCompatibility(entry.requires, entry.apiVersion, host) : null
  if (!current) {
    if (compat && !compat.compatible) return compat.shortReason || '环境不兼容'
    return '安装'
  }
  if (current.development) return '开发预览中'
  if (current.runtime !== entry.apiVersion) {
    if (entry.apiVersion === 3) {
      if (compat && !compat.compatible) return compat.shortReason || '环境不兼容'
      return '升级至 V3'
    }
    return '已使用 V3'
  }
  const order = compareMarketVersions(entry.version, current.version)
  if (order > 0) {
    if (compat && !compat.compatible) return compat.shortReason || '环境不兼容'
    return '更新'
  }
  return order < 0 ? '本地版本较新' : '已安装'
}

export function canInstallFromMarket(action: string) {
  return ['安装', '更新', '升级至 V3'].includes(action)
}
