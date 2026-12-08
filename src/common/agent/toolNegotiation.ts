import { calculateBestQuality, compareQuality, getQualityDisplayName, normalizeTypes } from '@common/utils/quality'

/**
 * Universal fallback quality hierarchy (lowest -> highest) used when a provider
 * omits an explicit ordering or uses mixed v2/v3 quality tokens.
 */
export const CANONICAL_QUALITY_ORDER = [
  'low',
  '128k',
  'standard',
  '192k',
  'high',
  '320k',
  'lossless',
  'flac',
  'flac24bit',
  'hires',
  'atmos',
  'atmos_plus',
  'master'
] as const

const QUALITY_EQUIVALENTS: Record<string, string[]> = {
  low: ['128k', 'low'],
  '128k': ['128k', 'low', 'standard'],
  standard: ['192k', '128k', 'standard'],
  '192k': ['192k', 'standard', '128k'],
  high: ['320k', 'high', '192k'],
  '320k': ['320k', 'high'],
  lossless: ['flac', 'lossless'],
  flac: ['flac', 'lossless'],
  flac24bit: ['flac24bit', 'hires', 'flac', 'lossless'],
  hires: ['hires', 'flac24bit', 'flac', 'lossless'],
  atmos: ['atmos', 'atmos_plus', 'hires', 'flac24bit', 'flac'],
  atmos_plus: ['atmos_plus', 'atmos', 'hires', 'flac24bit', 'flac'],
  master: ['master', 'flac24bit', 'hires', 'flac', 'lossless']
}

const HIGHEST_QUALITY_ALIASES = new Set([
  'highest',
  'best',
  'max',
  'auto',
  '最高',
  '最高音质',
  '无损优先'
])

export interface NegotiatedQualityResult {
  quality: string
  displayName: string
  requestedQuality?: string
  wasAdjusted: boolean
  supportedQualities: string[]
  reason?: string
}

function uniqueStrings(items: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const clean = String(raw || '').trim()
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

function buildEffectiveOrder(pluginQualities: readonly string[], songQualities: readonly string[]): string[] {
  if (pluginQualities.length > 0) {
    const extras = songQualities.filter((q) => !pluginQualities.includes(q))
    return [...pluginQualities, ...extras]
  }
  const merged = uniqueStrings([...CANONICAL_QUALITY_ORDER, ...songQualities])
  return merged
}

/**
 * Sort quality tokens from highest -> lowest according to provider order + canonical hierarchy.
 */
export function sortQualitiesHighToLow(
  qualities: readonly string[],
  referenceOrder: readonly string[] = []
): string[] {
  const order = referenceOrder.length ? referenceOrder : CANONICAL_QUALITY_ORDER
  return [...uniqueStrings(qualities)].sort((a, b) => {
    const cmp = compareQuality(a, b, order)
    if (cmp !== 0) return cmp
    const idxA = CANONICAL_QUALITY_ORDER.indexOf(a as any)
    const idxB = CANONICAL_QUALITY_ORDER.indexOf(b as any)
    if (idxA !== -1 && idxB !== -1) return idxB - idxA
    return 0
  })
}

function mapAliasIntoPool(target: string, pool: readonly string[]): string | null {
  const lower = target.trim().toLowerCase()
  const exact = pool.find((q) => q.toLowerCase() === lower)
  if (exact) return exact

  // Natural Chinese aliases if LLM passes Chinese labels
  const zhMap: Record<string, string> = {
    标准: '128k',
    标准音质: '128k',
    高品: '192k',
    高品质: '320k',
    超高: '320k',
    超高品质: '320k',
    无损: 'flac',
    无损音质: 'flac',
    母带: 'master',
    超清母带: 'master',
    全景声: 'atmos',
    臻音: 'hires'
  }
  const mappedKey = zhMap[lower] || lower
  const candidates = QUALITY_EQUIVALENTS[mappedKey] ?? [mappedKey]
  for (const cand of candidates) {
    const hit = pool.find((q) => q.toLowerCase() === cand.toLowerCase())
    if (hit) return hit
  }
  return null
}

/**
 * Self-negotiates a safe, actually-supported download quality by intersecting:
 * 1) What the active plugin provider for `song.source` truly supports (`pluginQualities`), and
 * 2) What the specific track declares (`songTypes`), when present.
 *
 * Guarantees we NEVER send an unsupported quality (e.g. `flac` or `320k` on a `128k`-only plugin,
 * or `lossless` when the plugin expects `flac`), automatically downgrading gracefully instead of failing.
 */
export function negotiateDownloadQuality(params: {
  desiredQuality?: string | null
  pluginQualities?: readonly string[] | null
  songTypes?: Array<string | { type: string; size?: string }> | null
  userPreferredQuality?: string | null
}): NegotiatedQualityResult {
  const pluginQs = uniqueStrings(params.pluginQualities ?? [])
  const songQs = uniqueStrings(normalizeTypes(params.songTypes ?? []))
  const order = buildEffectiveOrder(pluginQs, songQs)

  // Intersect plugin capability & track availability whenever both exist
  let supportedPool: string[] = []
  if (pluginQs.length > 0 && songQs.length > 0) {
    const intersection = songQs.filter((sq) => pluginQs.includes(sq))
    supportedPool = intersection.length > 0 ? intersection : pluginQs
  } else if (pluginQs.length > 0) {
    supportedPool = pluginQs
  } else if (songQs.length > 0) {
    supportedPool = songQs
  } else {
    // Safe universal baseline when neither plugin nor track exposed quality metadata
    supportedPool = ['128k']
  }

  const rankedHighToLow = sortQualitiesHighToLow(supportedPool, order)
  const highestAvailable = rankedHighToLow[0] || '128k'

  const rawDesired = typeof params.desiredQuality === 'string' ? params.desiredQuality.trim() : ''
  const wantsHighest = !rawDesired || HIGHEST_QUALITY_ALIASES.has(rawDesired.toLowerCase())

  if (wantsHighest) {
    // If no explicit quality requested by AI, honor user's configured preferred quality if supported,
    // otherwise pick the highest quality supported by both plugin & track.
    if (!rawDesired && params.userPreferredQuality) {
      const matchedPref = mapAliasIntoPool(params.userPreferredQuality, supportedPool)
      if (matchedPref) {
        return {
          quality: matchedPref,
          displayName: getQualityDisplayName(matchedPref),
          wasAdjusted: false,
          supportedQualities: rankedHighToLow
        }
      }
    }
    return {
      quality: highestAvailable,
      displayName: getQualityDisplayName(highestAvailable),
      ...(rawDesired ? { requestedQuality: rawDesired } : {}),
      wasAdjusted: false,
      supportedQualities: rankedHighToLow
    }
  }

  // 1. Direct or semantic-equivalent match inside supportedPool (e.g. 'lossless' -> 'flac')
  const directOrAlias = mapAliasIntoPool(rawDesired, supportedPool)
  if (directOrAlias) {
    // Check if it was a true equivalent (e.g. lossless -> flac) vs a forced downgrade (e.g. hires -> flac)
    const lowerReq = rawDesired.toLowerCase()
    const isExactEquivalent =
      directOrAlias.toLowerCase() === lowerReq ||
      (lowerReq === 'lossless' && directOrAlias === 'flac') ||
      (lowerReq === 'flac' && directOrAlias === 'lossless') ||
      (lowerReq === 'high' && directOrAlias === '320k') ||
      (lowerReq === 'standard' && (directOrAlias === '128k' || directOrAlias === '192k'))

    return {
      quality: directOrAlias,
      displayName: getQualityDisplayName(directOrAlias),
      requestedQuality: rawDesired,
      wasAdjusted: !isExactEquivalent,
      supportedQualities: rankedHighToLow,
      ...(!isExactEquivalent
        ? {
            reason: `音源/曲目当前支持 [${rankedHighToLow.join(', ')}]，已由 ${rawDesired} 自动匹配为 ${directOrAlias}`
          }
        : {})
    }
  }

  // 2. Use SDK downward-then-nearest fallback strictly bounded within `supportedPool`
  const canonicalTarget =
    QUALITY_EQUIVALENTS[rawDesired.toLowerCase()]?.[0] || rawDesired.toLowerCase()
  const sdkCalculated = calculateBestQuality(supportedPool, canonicalTarget, order)
  const chosen =
    sdkCalculated && supportedPool.includes(sdkCalculated) ? sdkCalculated : highestAvailable

  return {
    quality: chosen,
    displayName: getQualityDisplayName(chosen),
    requestedQuality: rawDesired,
    wasAdjusted: chosen.toLowerCase() !== rawDesired.toLowerCase(),
    supportedQualities: rankedHighToLow,
    reason: `当前音源与歌曲仅支持 [${rankedHighToLow.join(', ')}]，不支持 ${rawDesired}，已自动降级为最高可用音质 ${chosen}`
  }
}

const EQ_ALIAS_KEYWORDS: Array<{ keywords: string[]; targetPrefix: string }> = [
  { keywords: ['flat', '原声', '默认', '直通', 'normal'], targetPrefix: 'Flat' },
  { keywords: ['pop', '流行'], targetPrefix: 'Pop' },
  { keywords: ['rock', '摇滚', '金属'], targetPrefix: 'Rock' },
  { keywords: ['jazz', '爵士', '蓝调'], targetPrefix: 'Jazz' },
  { keywords: ['classical', 'classic', '古典', '交响'], targetPrefix: 'Classical' },
  { keywords: ['bass', '低音', '重低音', '超重低音', '电音'], targetPrefix: 'Bass Boost' },
  { keywords: ['vocal', 'voice', '人声', '女毒', '清唱'], targetPrefix: 'Vocal Boost' },
  { keywords: ['treble', '高音', '明亮', '清亮'], targetPrefix: 'Treble Boost' }
]

/**
 * Fuzzy-matches user or LLM EQ preset strings (e.g. "Pop", "流行", "人声", "Pop(流行)")
 * against CeruMusic's actual `eqStore.presets` names.
 */
export function resolveFuzzyEqPreset(
  rawPreset: string | undefined | null,
  availablePresets: readonly string[]
): string | null {
  if (!rawPreset || !rawPreset.trim()) return null
  const needle = rawPreset.trim().toLowerCase()

  const exact = availablePresets.find((p) => p.toLowerCase() === needle)
  if (exact) return exact

  const substringMatch = availablePresets.find(
    (p) => p.toLowerCase().includes(needle) || needle.includes(p.toLowerCase())
  )
  if (substringMatch) return substringMatch

  for (const entry of EQ_ALIAS_KEYWORDS) {
    if (entry.keywords.some((kw) => needle.includes(kw))) {
      const hit = availablePresets.find((p) =>
        p.toLowerCase().startsWith(entry.targetPrefix.toLowerCase())
      )
      if (hit) return hit
    }
  }

  return null
}

const SETTINGS_CATEGORY_ALIASES: Record<string, string> = {
  appearance: 'appearance',
  theme: 'appearance',
  dark: 'appearance',
  wallpaper: 'appearance',
  外观: 'appearance',
  主题: 'appearance',
  playlist: 'playlist',
  playback: 'playlist',
  audio: 'playlist',
  eq: 'playlist',
  equalizer: 'playlist',
  播放: 'playlist',
  音效: 'playlist',
  均衡器: 'playlist',
  lyrics: 'lyrics',
  lyric: 'lyrics',
  歌词: 'lyrics',
  桌面歌词: 'lyrics',
  hotkeys: 'hotkeys',
  hotkey: 'hotkeys',
  shortcut: 'hotkeys',
  shortcuts: 'hotkeys',
  快捷键: 'hotkeys',
  music: 'music',
  source: 'music',
  sources: 'music',
  quality: 'music',
  音源: 'music',
  音质: 'music',
  plugins: 'plugins',
  plugin: 'plugins',
  market: 'plugins',
  插件: 'plugins',
  插件市场: 'plugins',
  ai: 'ai',
  agent: 'ai',
  xiaojiang: 'ai',
  小酱: 'ai',
  智能体: 'ai',
  storage: 'storage',
  download: 'storage',
  downloads: 'storage',
  cache: 'storage',
  下载: 'storage',
  缓存: 'storage',
  存储: 'storage',
  network: 'network',
  proxy: 'network',
  网络: 'network',
  代理: 'network',
  system: 'system',
  tray: 'system',
  系统: 'system',
  about: 'about',
  update: 'about',
  关于: 'about',
  更新: 'about'
}

export function normalizeSettingsCategory(raw?: string | null): string | undefined {
  if (!raw || !raw.trim()) return undefined
  const key = raw.trim().toLowerCase()
  return SETTINGS_CATEGORY_ALIASES[key] || undefined
}

/**
 * Strips any leaked internal model tool-call markup (such as DeepSeek DSML tags
 * or legacy bracketed tool logs) so internal tokens never pollute user-visible chat bubbles.
 */
export function sanitizeAssistantText(text: string): string {
  if (!text) return ''
  return text
    // DeepSeek full-width / half-width / spaced DSML blocks & stray closing tags
    .replace(/<[｜|]\s*DSML\s*[｜|][\s\S]*?(?:<\/[｜|]\s*DSML\s*[｜|][^>]*>|$)/gi, '')
    .replace(/<\/?\s*(?:[｜|]|\|\s*\|)\s*DSML\s*(?:[｜|]|\|\s*\|)[^>]*>/gi, '')
    // Legacy poisoned pseudo-tool brackets if echoed from older history
    .replace(/\[已调用工具\s+[a-zA-Z0-9_]+[^\]]*\](?:<\/[^>]+>)*/g, '')
    .replace(/<已调用工具\s+[a-zA-Z0-9_]+[^>]*>/g, '')
}
