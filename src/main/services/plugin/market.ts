import { createHash } from 'node:crypto'
import type {
  MarketEntry,
  MarketPreferences,
  MarketRoute,
  MarketState
} from '../../../common/pluginMarket'
import seed from './market-seed.json'
import { compareMarketVersions, parseMarketIcon } from '../../../common/pluginMarket'
import { parsePluginRequirements } from '../../../common/pluginCompatibility'

const repo = 'CeruMusic/CeruMusic-Plugin-Template'
const raw = 'https://raw.githubusercontent.com/' + repo + '/main/'
const indexUrl = raw + 'plugins/index.json'
const indexLimit = 1024 * 1024
const defaults: MarketPreferences = {
  route: 'auto',
  mirrors: ['https://gh-proxy.org', 'https://ghproxy.net']
}
const sources = [
  { id: 'direct', name: 'GitHub Raw' },
  { id: 'api', name: 'GitHub API' },
  { id: 'cdn', name: 'jsDelivr CDN' }
]
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function marketPreferences(value: MarketPreferences = defaults): MarketPreferences {
  if (!value || !Array.isArray(value.mirrors) || value.mirrors.length > 6)
    throw Error('最多可设置 6 个代理节点')
  const mirrors = [
    ...new Set(
      value.mirrors.map((input) => {
        let url: URL
        try {
          url = new URL(input)
        } catch {
          throw Error('请输入完整的 HTTPS 代理前缀')
        }
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          url.href.length > 512
        )
          throw Error('节点须为 HTTPS 地址，可包含路径，不能包含账号或查询参数')
        return url.href.replace(/\/+$/, '')
      })
    )
  ]
  if (!['auto', ...sources.map((s) => s.id), ...mirrors].includes(value.route))
    throw Error('指定的节点不存在')
  return { route: value.route, mirrors }
}

function parseEntries(data: unknown): MarketEntry[] {
  const index = data as { schemaVersion?: number; plugins?: MarketEntry[] }
  if (index?.schemaVersion !== 1 || !Array.isArray(index.plugins) || index.plugins.length > 3000)
    throw Error('仓库索引格式无效')
  const seen = new Set<string>()
  return index.plugins.map((p) => {
    if (
      !p ||
      ![2, 3].includes(p.apiVersion) ||
      ![p.id, p.name, p.version, p.author, p.description, p.license, p.download, p.sha256].every(
        (x) => typeof x === 'string'
      ) ||
      !/^[a-z0-9][a-z0-9._-]{2,127}$/.test(p.id) ||
      !p.name ||
      !p.version ||
      !/^[a-f0-9]{64}$/i.test(p.sha256)
    )
      throw Error('插件目录包含无效条目')
    const key = p.apiVersion + '/' + p.id
    if (seen.has(key)) throw Error('插件目录包含重复条目')
    seen.add(key)
    const url = new URL(p.download)
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('插件下载地址无效')
    const requires = parsePluginRequirements((p as MarketEntry).requires)
    return {
      id: p.id,
      name: p.name,
      icon: parseMarketIcon(p.icon),
      version: p.version,
      description: p.description,
      author: p.author,
      license: p.license,
      apiVersion: p.apiVersion,
      download: url.href,
      sha256: p.sha256.toLowerCase(),
      ...(requires ? { requires } : {})
    }
  })
}

function routeUrl(id: string, url: string, cdnRef = 'main'): string | undefined {
  if (id === 'direct') return url
  if (id === 'api' || id === 'cdn') {
    if (!url.startsWith(raw)) return
    const path = url.slice(raw.length)
    return id === 'api'
      ? 'https://api.github.com/repos/' + repo + '/contents/' + path + '?ref=main'
      : 'https://cdn.jsdelivr.net/gh/' + repo + '@' + cdnRef + '/' + path
  }
  return ['github.com', 'raw.githubusercontent.com'].includes(new URL(url).hostname)
    ? id + '/' + url
    : undefined
}

async function readBytes(
  fetcher: typeof fetch,
  url: string,
  limit: number,
  timeout: number,
  api: boolean,
  redirect: RequestRedirect
) {
  const signal = AbortSignal.timeout(timeout)
  const response = await fetcher(url, {
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect,
    headers: api ? { Accept: 'application/vnd.github.raw+json' } : {}
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error(response.ok ? '响应文件过大或为空' : 'HTTP ' + response.status)
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return Buffer.concat(chunks, size)
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw Error('响应文件过大')
    }
    chunks.push(Buffer.from(value))
  }
}

interface SavedCatalog {
  schemaVersion: number
  plugins: MarketEntry[]
}

export class PluginMarket {
  private readonly bundledIcons = new Map(
    parseEntries(seed).map((entry) => [entry.sha256, entry.icon])
  )
  private cdnRef = 'main'
  private preferences: MarketPreferences
  private entries: MarketEntry[]
  private routes: MarketRoute[] = []
  private pending?: Promise<MarketState>
  private checkedAt = 0
  private cached = true
  constructor(
    private fetcher: typeof fetch,
    prefs: MarketPreferences | undefined,
    cached: SavedCatalog | undefined,
    private saveCatalog: (catalog: SavedCatalog) => void
  ) {
    try {
      this.preferences = marketPreferences(prefs)
    } catch {
      this.preferences = marketPreferences()
    }
    try {
      this.entries = this.withLegacyIcons(parseEntries(cached))
    } catch {
      this.entries = parseEntries(seed)
    }
  }
  private nodes() {
    return [
      ...sources,
      ...this.preferences.mirrors.map((id) => ({
        id,
        name: new URL(id).host + new URL(id).pathname.replace(/\/$/, '')
      }))
    ]
  }
  private ranked() {
    return this.routes.filter((r) => r.ms !== null).sort((a, b) => a.ms! - b.ms!)
  }
  private withLegacyIcons(entries: MarketEntry[]) {
    // Migrate pre-icon indexes using only exact package hashes from the bundled official catalog.
    if (entries.some((entry) => entry.icon)) return entries
    return entries.map((entry) => ({ ...entry, icon: this.bundledIcons.get(entry.sha256) }))
  }
  state(): MarketState {
    return {
      entries: this.entries,
      preferences: this.preferences,
      checkedAt: this.checkedAt,
      cached: this.cached,
      active:
        this.preferences.route === 'auto' ? (this.ranked()[0]?.id ?? null) : this.preferences.route,
      routes: this.nodes().map(
        (node) => this.routes.find((r) => r.id === node.id) ?? { ...node, ms: null }
      )
    }
  }
  configure(value: MarketPreferences) {
    this.preferences = marketPreferences(value)
    this.pending = undefined
    this.routes = []
    this.checkedAt = 0
    return this.state()
  }
  refresh(): Promise<MarketState> {
    if (this.pending) return this.pending
    const prefs = this.preferences
    this.pending = this.measure(prefs).finally(() => {
      if (prefs === this.preferences) this.pending = undefined
    })
    return this.pending
  }
  private async measure(prefs: MarketPreferences) {
    const results = await Promise.all(
      this.nodes().map(async (node) => {
        const start = performance.now()
        try {
          const readIndex = async (ref: string) => {
            const url = routeUrl(node.id, indexUrl, ref)!
            const bytes = await readBytes(
              this.fetcher,
              url,
              indexLimit,
              5500,
              node.id === 'api',
              'error'
            )
            return this.withLegacyIcons(parseEntries(JSON.parse(bytes.toString('utf8'))))
          }
          let ref = 'main'
          let entries = await readIndex(ref)
          if (node.id === 'cdn') {
            const known = new Map(this.entries.map((p) => [p.apiVersion + '/' + p.id, p.version]))
            const stale = (list: MarketEntry[]) =>
              list.some(
                (p) =>
                  compareMarketVersions(
                    p.version,
                    known.get(p.apiVersion + '/' + p.id) ?? p.version
                  ) < 0
              )
            if (stale(entries)) {
              ref = seed.revision
              entries = await readIndex(ref)
              if (stale(entries)) throw Error('CDN 目录版本滞后')
            }
          }
          return {
            ...node,
            ref,
            ms: Math.max(1, Math.round(performance.now() - start)),
            entries,
            index: JSON.stringify(entries)
          }
        } catch {
          return { ...node, ms: null, entries: undefined, index: undefined, ref: undefined }
        }
      })
    )
    if (this.preferences !== prefs) return this.state()
    this.cdnRef = results.find((r) => r.id === 'cdn')?.ref ?? 'main'
    // A mirror cannot supply both the plugin and the hash used to approve it.
    const official = results.find((r) => sources.some((s) => s.id === r.id) && r.entries)
    if (official?.entries) {
      if (JSON.stringify(this.entries) !== official.index)
        this.saveCatalog({ schemaVersion: 1, plugins: official.entries })
      this.entries = official.entries
    }
    const approved = JSON.stringify(this.entries)
    this.routes = results.map(({ id, name, ms, index }) => ({
      id,
      name,
      ms: index === approved ? ms : null
    }))
    this.cached = !official
    this.checkedAt = Date.now()
    return this.state()
  }
  find(id: string, apiVersion: number, digest: string) {
    const entry = this.entries.find(
      (e) => e.id === id && e.apiVersion === apiVersion && e.sha256 === digest
    )
    if (!entry) throw Error('插件目录已变化，请刷新后重新选择')
    return entry
  }
  async download(entry: MarketEntry, limit: number): Promise<string> {
    return this.resource(entry, entry.download, limit, (bytes) => {
      if (hash(bytes) !== entry.sha256) throw Error('SHA-256 校验失败')
      return bytes.toString('utf8')
    })
  }
  async readme(entry: MarketEntry): Promise<string> {
    const file =
      raw + 'plugins/v' + entry.apiVersion + '/' + encodeURIComponent(entry.id) + '/README.md'
    return this.resource(entry, file, 384 * 1024, (bytes) => {
      const text = bytes.toString('utf8').trim()
      if (!text || /^(?:<!doctype html|<html[\s>])/i.test(text)) throw Error('说明文件内容无效')
      return text
    })
  }
  private async resource(
    entry: MarketEntry,
    original: string,
    limit: number,
    decode: (bytes: Buffer) => string
  ): Promise<string> {
    if (!this.checkedAt || Date.now() - this.checkedAt > 10 * 60_000) await this.refresh()
    this.find(entry.id, entry.apiVersion, entry.sha256)
    const auto = this.preferences.route === 'auto'
    const order = auto
      ? [...new Set([...this.ranked().map((n) => n.id), ...this.nodes().map((n) => n.id)])]
      : [this.preferences.route]
    let last = '当前节点不支持此下载地址'
    // External distributions use their declared HTTPS endpoint directly.
    const external = !['raw.githubusercontent.com', 'github.com'].includes(
      new URL(original).hostname
    )
    const deadline = Date.now() + 45_000
    for (const id of external ? ['direct'] : order) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      const url = routeUrl(id, original, this.cdnRef)
      if (!url) continue
      try {
        const bytes = await readBytes(
          this.fetcher,
          url,
          limit,
          Math.min(18_000, remaining),
          id === 'api',
          'follow'
        )
        return decode(bytes)
      } catch (error) {
        last = error instanceof Error ? error.message : String(error)
      }
    }
    throw Error('下载失败，请检查连接或更换节点。' + last)
  }
}
