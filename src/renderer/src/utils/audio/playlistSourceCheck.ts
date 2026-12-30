import { toRaw } from 'vue'
import { songKey, type MusicItem } from '@common/musicItem'
import type { PlaybackAttemptResult, PlaybackTarget } from '@common/playbackAttempt'
import {
  decideSource,
  type SourceCandidate,
  type SourceProbe,
  type SourceVerdict
} from '@common/playlistSourceRank'
import { calculateBestQuality } from '@common/utils/quality'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import { useSettingsStore } from '@renderer/store/Settings'
import { getSongRealUrl } from '@renderer/utils/playlist/playlistManager'
import { fallbackPreferences, orderedIds } from './fallbackPreferences'
import {
  matchTitle,
  musicProviders,
  notePlaybackThrottle,
  playbackThrottled,
  scoreSong
} from './playbackFallback'

/**
 * 歌单音源体检引擎（issue #146）。
 *
 * 单曲流程：当前源解析 + 媒体 URL 轻量探测 → 失败时跨平台搜索候选
 * （复用 playbackFallback 的打分与 provider 枚举）→ 纯函数决策。
 * 单曲并发由调用方（usePlaylistSourceCheck）限制；本文件只提供逐首检查。
 */

export interface ProviderInfo {
  pluginId: string
  manifestId: string
  pluginName: string
  source: string
  sourceName: string
  qualities: string[]
  searchable: boolean
  playable: boolean
}

export interface CheckContext {
  /** 本轮被插件报告限流而屏蔽的插件 */
  blockedPlugins: Set<string>
  /** 平台无法搜索（连续失败）时的封禁记录，key = source */
  brokenSearches: Map<string, string>
  signal?: AbortSignal
  /** 本轮内搜索结果缓存：`source::keyword` → 候选歌曲 */
  searchCache: Map<string, MusicItem[]>
  settings: {
    preferPlatforms: boolean
    platformOrder: string[]
    pluginOrder: string[]
    resolveTimeoutMs: number
    mediaProbeTimeoutMs: number
    latencyGraceMs: number
    maxProbedCandidates: number
  }
}

export interface ProbeOutcome extends SourceProbe {
  source: string
}

export interface CandidateCheckResult extends SourceCandidate {
  song: MusicItem
  provider: ProviderInfo
  probe: ProbeOutcome
  /** 原始搜索匹配分，与纯函数 matchScore 一致 */
  matchScore: number
}

export interface SongCheckResult {
  key: string
  song: MusicItem
  /** 本地歌曲等无需体检的类型 */
  skipped?: 'local'
  verdict: SourceVerdict
  original: ProbeOutcome
  candidates: CandidateCheckResult[]
  /** 平台级失败说明（用于「无合适音源」的原因展示） */
  platformNotes: { source: string; reason: string }[]
  /** decideSource 的完整决策（choice/alternatives 为 CandidateCheckResult 实例） */
  decision: any
}

const DEFAULT_SETTINGS = {
  resolveTimeoutMs: 8000,
  mediaProbeTimeoutMs: 8000,
  latencyGraceMs: 200,
  maxProbedCandidates: 3
}

export function createCheckContext(signal?: AbortSignal): CheckContext {
  const preferences = fallbackPreferences(useSettingsStore().settings.playbackFallback)
  const providers = musicProviders()
  return {
    blockedPlugins: new Set(),
    brokenSearches: new Map(),
    signal,
    searchCache: new Map(),
    settings: {
      preferPlatforms: preferences.preferPlatforms,
      platformOrder: orderedIds(
        providers.map((provider) => provider.source),
        preferences.platformOrder
      ),
      pluginOrder: preferences.pluginOrder,
      ...DEFAULT_SETTINGS
    }
  }
}

async function withTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  kind: string
): Promise<T> {
  if (signal?.aborted) throw new Error('aborted')
  let timer: ReturnType<typeof setTimeout> | undefined
  const onAbort = () => timer && clearTimeout(timer)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${kind} 超时`)), timeoutMs)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** 解析失败原因 → 用户可读短语（供「无合适音源」分组） */
export function probeErrorLabel(error?: string): string {
  if (!error) return ''
  if (error === 'cancelled') return '检测已取消'
  if (error === 'throttled') return '插件限流中'
  if (error.includes('超时')) return '解析超时'
  if (error.includes('非音频')) return '返回非音频内容'
  if (error.includes('限流') || error.includes('频繁')) return '插件限流中'
  if (error.includes('权限')) return '缺少插件权限'
  if (/未安装|未注册|无法解析|不提供/.test(error)) return '未安装对应插件'
  return '解析失败'
}

function sourceScope(song: MusicItem) {
  return song.pluginResource?.providerId || song.source
}

/**
 * 解析当前源（或任一 target）的播放地址，返回 URL 或错误。
 * 复用主进程 getPlaybackAttempt 链路（已含缓存与后端探测）。
 */
async function resolveTarget(song: MusicItem, target: PlaybackTarget, ctx: CheckContext) {
  let reported: PlaybackAttemptResult = { source: target.source }
  const started = performance.now()
  let url = ''
  try {
    url = await withTimeout(
      getSongRealUrl(toRaw(song), {
        target,
        blockedPluginIds: [...ctx.blockedPlugins],
        report(result) {
          reported = result
        }
      }),
      ctx.settings.resolveTimeoutMs,
      ctx.signal,
      'resolve'
    )
  } catch (error) {
    const message = reported.error?.trim() || (error instanceof Error ? error.message.trim() : '')
    if (reported.blockPlugin || message.includes('限流') || message.includes('频繁')) {
      if (reported.pluginId) {
        ctx.blockedPlugins.add(reported.pluginId)
        notePlaybackThrottle(reported.pluginId)
      }
      return {
        url: '',
        latencyMs: performance.now() - started,
        error: 'throttled',
        quality: reported.quality
      }
    }
    return {
      url: '',
      latencyMs: performance.now() - started,
      error: message || '解析失败',
      quality: reported.quality
    }
  }
  if (!url) {
    return {
      url: '',
      latencyMs: performance.now() - started,
      error: '未返回播放地址',
      quality: reported.quality
    }
  }
  return { url, latencyMs: performance.now() - started, error: '', quality: reported.quality }
}

/** 媒体 URL 轻量探测：fetch Range（前 64KB），CORS 失败降级 Audio 元素 metadata 探测 */
async function probeMediaUrl(
  url: string,
  budgetMs: number,
  signal?: AbortSignal
): Promise<{ usable: boolean; latencyMs: number; error?: string }> {
  if (!/^https?:/i.test(url)) return { usable: true, latencyMs: 0 }
  signal?.throwIfAborted?.()
  const started = performance.now()
  const elapsed = () => performance.now() - started

  // 1) fetch Range 探测 —— 最快且能识别 HTML/JSON 假源
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(budgetMs, 5000))
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(url, {
      headers: { Range: 'bytes=0-65535' },
      signal: controller.signal,
      // 不读盘缓存：体检要的是这次的真实网络状况
      cache: 'no-store'
    })
    const type = (response.headers.get('content-type') || '').toLowerCase()
    if (!response.ok && response.status !== 206) {
      response.body?.cancel().catch(() => {})
      return { usable: false, latencyMs: elapsed(), error: `HTTP ${response.status}` }
    }
    if (/text\/html|application\/json|text\/plain/.test(type)) {
      response.body?.cancel().catch(() => {})
      return { usable: false, latencyMs: elapsed(), error: '非音频响应' }
    }
    const reader = response.body?.getReader()
    if (reader) {
      try {
        await reader.read()
      } finally {
        reader.releaseLock()
      }
    }
    return { usable: true, latencyMs: elapsed() }
  } catch {
    // CORS / 网络错误 → 降级 Audio 元素探测（媒体元素加载不受 CORS 限制）
    return probeWithAudioElement(url, Math.max(budgetMs - elapsed(), 1500), signal, started)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

function probeWithAudioElement(
  url: string,
  budgetMs: number,
  signal: AbortSignal | undefined,
  started: number
): Promise<{ usable: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const audio = new Audio()
    let settled = false
    const settle = (result: { usable: boolean; latencyMs: number; error?: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      audio.removeAttribute('src')
      audio.load?.()
      audio.remove()
      resolve(result)
    }
    const timer = setTimeout(
      () => settle({ usable: false, latencyMs: performance.now() - started, error: '媒探超时' }),
      budgetMs
    )
    const onAbort = () =>
      settle({ usable: false, latencyMs: performance.now() - started, error: 'cancelled' })
    signal?.addEventListener('abort', onAbort, { once: true })
    audio.preload = 'metadata'
    audio.addEventListener(
      'loadedmetadata',
      () => settle({ usable: true, latencyMs: performance.now() - started }),
      { once: true }
    )
    audio.addEventListener(
      'error',
      () => settle({ usable: false, latencyMs: performance.now() - started, error: '加载失败' }),
      { once: true }
    )
    audio.src = url
    audio.load?.()
  })
}

function qualityPreference(provider: ProviderInfo, quality?: string) {
  if (!quality) return 0
  const index = provider.qualities.indexOf(quality)
  return index >= 0 ? index + 1 : 0
}

async function probeTarget(
  song: MusicItem,
  provider: ProviderInfo | undefined,
  target: PlaybackTarget,
  ctx: CheckContext,
  matchScore: number | undefined,
  isOriginal: boolean
): Promise<CandidateCheckResult> {
  if (
    target.pluginId &&
    (ctx.blockedPlugins.has(target.pluginId) || playbackThrottled(target.pluginId))
  ) {
    return {
      key: songKey(song),
      song,
      provider: provider!,
      source: target.source,
      isOriginal,
      matchScore: matchScore ?? 0,
      probe: { usable: false, latencyMs: 0, error: 'throttled', source: target.source }
    }
  }
  const resolved = await resolveTarget(song, target, ctx)
  const probe: ProbeOutcome = {
    usable: false,
    latencyMs: resolved.latencyMs,
    source: target.source,
    error: resolved.error,
    quality: resolved.quality
  }
  if (!resolved.error && resolved.url) {
    const media = await probeMediaUrl(resolved.url, ctx.settings.mediaProbeTimeoutMs, ctx.signal)
    probe.usable = media.usable
    probe.latencyMs += media.latencyMs
    if (!media.usable) probe.error = media.error
  }
  if (probe.usable && provider)
    probe.qualityPreference = qualityPreference(provider, resolved.quality)
  return {
    key: songKey(song),
    song,
    provider: provider!,
    source: target.source,
    isOriginal,
    matchScore: matchScore ?? 0,
    probe
  }
}

const SEARCH_LIMIT = 15

/** 跨平台搜索候选（未探测），缓存按 source::keyword 复用 */
async function searchCandidates(
  song: MusicItem,
  ctx: CheckContext
): Promise<CandidateCheckResult[]> {
  const providers = musicProviders()
  const currentScope = sourceScope(song)
  const choices = providers.filter((provider) => provider.source !== currentScope)
  const platformOrder = orderedIds(
    choices.map((provider) => provider.source),
    ctx.settings.preferPlatforms ? ctx.settings.platformOrder : []
  )
  const title = matchTitle(song)
  const keywords = [...new Set([[title, song.singer].filter(Boolean).join(' '), title])].filter(
    Boolean
  )

  const matches: { item: MusicItem; score: number }[] = []
  for (const platform of platformOrder) {
    if (ctx.signal?.aborted) break
    const broken = ctx.brokenSearches.get(platform)
    if (broken) continue
    const searchers = providers
      .filter((provider) => provider.source === platform && provider.searchable)
      .sort(
        (a, b) =>
          ctx.settings.pluginOrder.indexOf(a.pluginId) -
          ctx.settings.pluginOrder.indexOf(b.pluginId)
      )
    for (const searcher of searchers) {
      if (ctx.signal?.aborted) break
      if (ctx.blockedPlugins.has(searcher.pluginId) || playbackThrottled(searcher.pluginId))
        continue
      for (const keyword of keywords) {
        const cacheKey = `${platform}::${searcher.pluginId}::${keyword}`
        let list: MusicItem[]
        if (ctx.searchCache.has(cacheKey)) {
          list = ctx.searchCache.get(cacheKey)!
        } else {
          try {
            const response = await withTimeout(
              desktopBridge.api.music.requestSdk('search', {
                source: platform,
                ownerId: searcher.pluginId,
                keyword,
                page: 1,
                limit: SEARCH_LIMIT
              }),
              10000,
              ctx.signal,
              'search'
            )
            ctx.searchCache.set(cacheKey, response?.list ?? [])
            list = ctx.searchCache.get(cacheKey)!
          } catch (error) {
            if (ctx.signal?.aborted) throw new Error('aborted')
            ctx.searchCache.set(cacheKey, [])
            const reason =
              error instanceof Error && error.message.includes('超时') ? '搜索超时' : '搜索失败'
            ctx.brokenSearches.set(platform, reason)
            continue
          }
        }
        for (const item of list) {
          if (item.songmid == null || item.songmid === '' || !item.name?.trim()) continue
          const resource = (item as any).pluginResource
          if ((resource?.providerId || item.source || platform) !== platform) continue
          const score = scoreSong(song, item)
          if (score <= 0.6) continue
          const exists = matches.some((match) => songKey(match.item) === songKey(item))
          if (exists) continue
          matches.push({ item, score })
        }
      }
      break // 平台只取第一个可搜索插件的结果
    }
  }
  const ranked = matches.sort((a, b) => b.score - a.score).slice(0, 12)
  const targets = ranked.map(({ item, score }) => {
    const candidates = providers
      .filter((provider) => provider.source === item.source && provider.playable)
      .sort(
        (a, b) =>
          ctx.settings.pluginOrder.indexOf(a.pluginId) -
          ctx.settings.pluginOrder.indexOf(b.pluginId)
      )
      .filter(
        (provider) =>
          !ctx.blockedPlugins.has(provider.pluginId) && !playbackThrottled(provider.pluginId)
      )
    return candidates
      .filter((_, index) => index < 2)
      .map((provider) => {
        const local = LocalUserDetailStore()
        const desired =
          local.userInfo.sourceQualityMap?.[provider.source] || local.userSource?.quality || ''
        const quality =
          calculateBestQuality(item.types, desired, provider.qualities) ??
          provider.qualities.at(-1) ??
          desired
        const track = { ...item, source: provider.source }
        return {
          key: songKey(track),
          song: track,
          provider,
          source: provider.source,
          isOriginal: false,
          matchScore: score,
          probe: { usable: false, latencyMs: 0, source: provider.source, quality }
        } as CandidateCheckResult
      })
  })

  const seen = new Set<string>()
  return targets.flat().filter((entry) => {
    const key = `${entry.key}::${entry.provider.pluginId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 逐首体检。不负责并发限制。 */
export async function checkSongSource(
  song: MusicItem,
  ctx: CheckContext
): Promise<SongCheckResult> {
  const platformNotes: { source: string; reason: string }[] = []
  const scope = sourceScope(song)
  if (song.source === 'local' || scope === 'local') {
    return {
      key: songKey(song),
      song,
      skipped: 'local',
      verdict: 'keep',
      original: { usable: true, latencyMs: 0, source: 'local' },
      candidates: [],
      platformNotes,
      decision: { verdict: 'keep', alternatives: [] }
    }
  }

  const providers = musicProviders()
  const currentProvider = providers.find(
    (provider) => provider.source === scope && provider.playable
  )

  // 1) 探测当前源
  const original = await probeTarget(song, currentProvider, { source: scope }, ctx, undefined, true)
  if (ctx.signal?.aborted) throw new Error('aborted')

  // 2) 当前源可用 → 不再搜索（避免无谓的接口压力）
  if (original.probe.usable) {
    const decision = decideSource(original, [], { latencyGraceMs: ctx.settings.latencyGraceMs })
    return {
      key: songKey(song),
      song,
      verdict: decision.verdict,
      original: original.probe,
      candidates: [],
      platformNotes,
      decision
    }
  }

  // 3) 失败 → 搜索候选并实测（最多 maxProbedCandidates 个）
  const found = await searchCandidates(song, ctx)
  for (const [platform, reason] of ctx.brokenSearches)
    platformNotes.push({ source: platform, reason })
  if (original.probe.error === 'throttled')
    platformNotes.push({ source: scope, reason: '当前源插件限流' })

  const probed: CandidateCheckResult[] = []
  for (const entry of found.slice(0, ctx.settings.maxProbedCandidates)) {
    if (ctx.signal?.aborted) throw new Error('aborted')
    const result = await probeTarget(
      entry.song,
      entry.provider,
      { source: entry.source, pluginId: entry.provider.pluginId, quality: entry.probe.quality },
      ctx,
      entry.matchScore,
      false
    )
    probed.push(result)
    if (result.probe.usable) break
  }
  const decision: any = decideSource(original, probed, {
    latencyGraceMs: ctx.settings.latencyGraceMs
  })
  return {
    key: songKey(song),
    song,
    verdict: decision.verdict,
    original: original.probe,
    candidates: probed,
    platformNotes,
    decision
  }
}
