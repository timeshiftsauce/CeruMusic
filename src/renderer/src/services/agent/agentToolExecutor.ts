import { isProxy, isRef, nextTick, toRaw } from 'vue'
import type { Router } from 'vue-router'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { ControlAudioStore } from '@renderer/store/ControlAudio'
import { useGlobalPlayStatusStore } from '@renderer/store/GlobalPlayStatus'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import { useSettingsStore } from '@renderer/store/Settings'
import { useListenTogetherStore } from '@renderer/store/ListenTogether'
import { useEqualizerStore } from '@renderer/store/Equalizer'
import { useAudioEffectsStore } from '@renderer/store/AudioEffects'
import { playSetting } from '@renderer/store/playSetting'
import { useLyricExtrasStore } from '@renderer/store/LyricExtras'
import { useAudioOutputStore } from '@renderer/store/audioOutput'
import { useDlnaStore } from '@renderer/store/dlna'
import { useAuthStore } from '@renderer/store/Auth'
import { useNotificationsStore } from '@renderer/store/Notifications'
import displayName from '@renderer/utils/auth/displayName'
import { useSearchStore } from '@renderer/store'
import { PlayMode, type SongList } from '@renderer/types/audio'
import { normalizeMusicItem, sameSong, songKey } from '@common/musicItem'
import songListAPI from '@renderer/api/songList'
import { cloudSongListAPI } from '@renderer/api/cloudSongList'
import { communityAPI, type PostAttachment } from '@renderer/api/community'
import shareAPI from '@renderer/api/share'
import { showSupportNotice } from '@renderer/utils/communitySupport'
import { applyTrackFavorite } from '@renderer/services/trackFavorites'
import { exportPlaylistToFile } from '@renderer/utils/playlist/playlistExportImport'
import { syncLocalMetaWithCloudUpdate } from '@renderer/utils/playlist/cloudSyncHelper'
import { mapSongsToCloud } from '@renderer/utils/playlist/cloudList'
import { ensureShareResolverUploaded } from '@renderer/components/Share/uploadShareResolver'
import { collectShareComments } from '@renderer/components/Share/shareComments'
import { runShareCreate } from '@renderer/plugin/sharing'
import {
  activePluginContributions,
  chooseSourceEntry,
  libraryRevision,
  playlistImporters,
  refreshPluginContributions,
  sourcePickerEntries
} from '@renderer/services/pluginState'
import {
  incompatibleUpdatesById,
  installedMarketMap,
  marketCatalogState,
  quickUpdatePlugin,
  syncInstalledMarketInventory,
  syncMarketCatalog,
  updatablePlugins
} from '@renderer/services/pluginMarketUpdates'
import {
  runPlaylistCreate,
  runPlaylistDelete,
  runPlaylistImport,
  runQueue,
  runQueueRemoval
} from '@renderer/plugin/operations'
import { performPlaylistTool } from '@renderer/services/playlistTools'
import { markPluginQueueChanged } from '@renderer/services/pluginPlaybackBridge'
import {
  cancelSleepTimer,
  getSleepTimerSnapshot,
  setSleepTimer
} from '@renderer/services/agent/sleepTimer'
import AudioManager from '@renderer/utils/audio/audioManager'
import {
  fallbackPreferences,
  type FallbackStrategy
} from '@renderer/utils/audio/fallbackPreferences'
import { playbackProviders } from '@renderer/utils/audio/playbackFallback'
import { playbackTraces } from '@renderer/utils/audio/playbackTrace'
import { pluginQualityOrder } from '@renderer/utils/pluginQuality'
import { getQualityDisplayName, normalizeTypes } from '@common/utils/quality'
import { normalizeLyricFormat } from '@common/lyricFormats'
import { defaultHotkeyConfig, type HotkeyAction } from '@common/types/hotkeys'
import {
  negotiateDownloadQuality,
  normalizeSettingsCategory,
  resolveFuzzyEqPreset,
  sortQualitiesHighToLow
} from '@common/agent/toolNegotiation'
import type {
  AgentLiveContextSnapshot,
  AgentOpenedCollectionContext,
  AgentTrackPreview
} from '@common/agent/types'

function playModeLabel(mode: PlayMode): string {
  if (mode === PlayMode.RANDOM) return 'random'
  if (mode === PlayMode.SINGLE) return 'single'
  return 'sequence'
}

/**
 * Recursively unwraps Vue 3 reactive Proxies / Refs and strips non-cloneable fields
 * (functions, symbols, DOM nodes, circular references) so Electron's Structured Clone
 * Algorithm (`ipcRenderer.send` / `invoke`) NEVER throws `An object could not be cloned.`
 */
export function toIpcCloneable<T>(input: T, seen = new WeakSet<object>()): T {
  const unwrapped: any = isRef(input) ? toRaw(input.value) : isProxy(input) ? toRaw(input) : input

  if (unwrapped === null || unwrapped === undefined) return unwrapped
  const t = typeof unwrapped
  if (t === 'string' || t === 'number' || t === 'boolean') return unwrapped
  if (t === 'bigint') return String(unwrapped) as unknown as T
  if (t === 'function' || t === 'symbol') return undefined as unknown as T

  if (unwrapped instanceof Date) return unwrapped.toISOString() as unknown as T
  if (unwrapped instanceof RegExp) return unwrapped.toString() as unknown as T
  if (unwrapped instanceof Error) {
    return { name: unwrapped.name, message: unwrapped.message } as unknown as T
  }
  if (typeof Node !== 'undefined' && unwrapped instanceof Node) {
    return undefined as unknown as T
  }

  if (typeof unwrapped === 'object') {
    if (seen.has(unwrapped)) return undefined as unknown as T
    seen.add(unwrapped)

    if (Array.isArray(unwrapped)) {
      return unwrapped.map((item) => toIpcCloneable(item, seen)) as unknown as T
    }
    if (ArrayBuffer.isView(unwrapped) || unwrapped instanceof ArrayBuffer) {
      return unwrapped as unknown as T
    }
    if (unwrapped instanceof Map) {
      const obj: Record<string, unknown> = {}
      for (const [k, v] of unwrapped.entries()) {
        const cleanV = toIpcCloneable(v, seen)
        if (cleanV !== undefined) obj[String(k)] = cleanV
      }
      return obj as unknown as T
    }
    if (unwrapped instanceof Set) {
      return [...unwrapped].map((item) => toIpcCloneable(item, seen)) as unknown as T
    }

    const plain: Record<string, unknown> = {}
    for (const key of Object.keys(unwrapped)) {
      try {
        const cleanVal = toIpcCloneable(unwrapped[key], seen)
        if (cleanVal !== undefined) {
          plain[key] = cleanVal
        }
      } catch {
        // Skip unreadable getter properties
      }
    }
    return plain as unknown as T
  }

  return unwrapped
}

function toTrackPreview(song: any): AgentTrackPreview {
  const source = String(song.source || '')
  let qualities: string[] | undefined
  if (source && source !== 'local') {
    const pluginQs = pluginQualityOrder(source)
    const songQs = normalizeTypes(song.types)
    if (pluginQs.length > 0 && songQs.length > 0) {
      const hit = songQs.filter((q) => pluginQs.includes(q))
      qualities = sortQualitiesHighToLow(hit.length ? hit : pluginQs, pluginQs)
    } else if (pluginQs.length > 0) {
      qualities = sortQualitiesHighToLow(pluginQs, pluginQs)
    } else if (songQs.length > 0) {
      qualities = sortQualitiesHighToLow(songQs)
    }
  }

  return {
    songmid: String(song.songmid ?? song.id ?? ''),
    name: String(song.name || '未知歌曲'),
    singer: String(song.singer || '未知歌手'),
    albumName: song.albumName ? String(song.albumName) : undefined,
    source,
    interval: song.interval ? String(song.interval) : undefined,
    img: song.img ? String(song.img) : undefined,
    ...(qualities?.length ? { qualities } : {})
  }
}

function fisherYatesShuffle<T>(items: T[]): T[] {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

export function collectAgentLiveContext(router: Router): AgentLiveContextSnapshot {
  const audioStore = ControlAudioStore()
  const playStatus = useGlobalPlayStatusStore()
  const userStore = LocalUserDetailStore()
  const settingsStore = useSettingsStore()
  const ltStore = useListenTogetherStore()
  const eqStore = useEqualizerStore()
  const authStore = useAuthStore()
  const searchStore = useSearchStore()
  const playCfg = playSetting()
  const sleep = getSleepTimerSnapshot()
  const route = router.currentRoute.value

  const currentSong = playStatus.player.songInfo
  const currentTrack: AgentTrackPreview | null =
    currentSong && currentSong.songmid != null && currentSong.source
      ? toTrackPreview(currentSong)
      : null
  const hasRealSong = currentTrack !== null

  const availableSources = sourcePickerEntries.value
    .filter((entry) => !entry.disabled && entry.source !== 'local')
    .map((entry) => {
      const qualities = pluginQualityOrder(entry.source)
      const preferredQuality =
        (userStore.userInfo.sourceQualityMap || {})[entry.source as any] ||
        (userStore.userSource.quality as string) ||
        undefined
      return {
        id: entry.source,
        name: entry.name,
        ...(qualities.length ? { qualities } : {}),
        ...(preferredQuality ? { preferredQuality } : {})
      }
    })

  const dedupedSources = [...new Map(availableSources.map((s) => [s.id, s])).values()]
  const authUser = (authStore as any).user || (authStore as any).userInfo
  const rawNickname = authUser ? String(authUser.name || authUser.nickname || '').trim() : ''
  const resolvedNickname =
    rawNickname || (authStore.user ? displayName(authStore.user) : '')

  // Extract currently opened screen context (playlist / leaderboard / search / settings / plugin page / fullPlay)
  let openedCollection: AgentOpenedCollectionContext | undefined
  if (route.name === 'list' && route.params.id) {
    const id = String(route.params.id)
    const q = route.query as Record<string, unknown>
    const qType = typeof q.type === 'string' ? q.type : ''
    const qSource = typeof q.source === 'string' ? q.source : ''
    const isLeaderboard = String(q.isLeaderboard || '') === 'true'

    const kind: AgentOpenedCollectionContext['kind'] = isLeaderboard
      ? 'online_leaderboard'
      : qType === 'local' || qSource === 'local'
        ? 'local_playlist'
        : qType === 'cloud_user'
          ? 'cloud_playlist'
          : qType === 'playlist_share'
            ? 'shared_playlist'
            : 'online_playlist'

    const title = typeof q.title === 'string' && q.title.trim() ? q.title.trim() : undefined
    const author = typeof q.author === 'string' && q.author.trim() ? q.author.trim() : undefined
    const totalNum = q.total !== undefined ? Number(q.total) : NaN
    const rawDesc =
      typeof q.desc === 'string'
        ? q.desc.trim()
        : typeof q.description === 'string'
          ? q.description.trim()
          : ''

    openedCollection = {
      kind,
      id,
      ...(title ? { title } : {}),
      ...(qSource ? { source: qSource } : {}),
      ...(author ? { author } : {}),
      ...(Number.isFinite(totalNum) && totalNum > 0 ? { total: totalNum } : {}),
      ...(rawDesc ? { description: rawDesc.slice(0, 240) } : {})
    }
  }

  let pluginPage: { pluginId: string; pageId: string; title?: string } | undefined
  if (route.name === 'plugin-page' && route.params.pluginId && route.params.pageId) {
    const pid = String(route.params.pluginId)
    const pgId = String(route.params.pageId)
    const contrib = activePluginContributions.value.find(
      (item) => item.pluginId === pid || item.descriptor.id === pid
    )
    const pg = contrib?.descriptor?.pages?.find((p: any) => p.id === pgId)
    pluginPage = {
      pluginId: pid,
      pageId: pgId,
      ...(pg?.title ? { title: `${contrib?.descriptor?.name || pid} · ${pg.title}` } : {})
    }
  }

  const activeSearchKw =
    route.name === 'search'
      ? String(searchStore.submitted || searchStore.value || '').trim() || undefined
      : undefined
  const activeSettingsCat =
    route.name === 'settings' && typeof route.query.category === 'string'
      ? route.query.category
      : undefined

  return toIpcCloneable({
    route: {
      path: route.path,
      name: route.name ? String(route.name) : undefined,
      params: { ...(route.params as Record<string, unknown>) },
      query: { ...(route.query as Record<string, unknown>) }
    },
    activeView: {
      fullPlayOpen: Boolean(ltStore.fullPlayVisible),
      ...(openedCollection ? { openedCollection } : {}),
      ...(activeSearchKw ? { searchKeyword: activeSearchKw } : {}),
      ...(activeSettingsCat ? { settingsCategory: activeSettingsCat } : {}),
      ...(pluginPage ? { pluginPage } : {})
    },
    player: {
      status: audioStore.Audio.isPlay ? 'playing' : hasRealSong ? 'paused' : 'idle',
      currentTrack,
      positionSec: Number(audioStore.Audio.currentTime || 0),
      durationSec: Number(audioStore.Audio.duration || 0),
      volume: Math.round(Number(audioStore.Audio.volume ?? 80)),
      playMode: playModeLabel(userStore.userInfo.playMode ?? PlayMode.SEQUENCE),
      queueLength: userStore.list.length
    },
    musicSource: {
      activeSource: userStore.userSource.source || userStore.userInfo.selectSources || '',
      availableSources: dedupedSources
    },
    account: {
      isAuthenticated: Boolean(authStore.isAuthenticated),
      ...(resolvedNickname && resolvedNickname !== '用户名' ? { nickname: resolvedNickname } : {}),
      ...(authUser?.username ? { username: String(authUser.username) } : {})
    },
    listenTogether: {
      inRoom: ltStore.isInRoom,
      roomCode: ltStore.meta?.code,
      role: ltStore.myRole || undefined
    },
    theme: {
      theme: settingsStore.settings.theme || 'default',
      isDarkMode: Boolean(settingsStore.settings.isDarkMode)
    },
    audioDsp: {
      eqEnabled: eqStore.enabled,
      eqPreset: eqStore.currentPreset,
      seamlessAutoMix: playCfg.isSeamlessTransition,
      sleepTimerActive: sleep.active,
      sleepRemainingSec: sleep.remainingSec || undefined
    }
  })
}

function notifyLibraryChanged(): void {
  libraryRevision.value++
  window.dispatchEvent(new Event('playlist-updated'))
}

function unwrapSongListResult<T = any>(res: any): T {
  if (!res?.success) {
    throw new Error(res?.error || res?.message || '歌单操作失败')
  }
  return res.data as T
}

async function copyTextSilently(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

const FAVORITES_ALIASES = new Set(['favorites', 'favorite', '我的喜欢', '我喜欢', '我喜欢的音乐', '红心'])

/**
 * Resolves a local playlist by exact ID, "我的喜欢" / "favorites" alias, or exact/fuzzy playlist name.
 * Prevents tool calls from failing when the LLM passes a human playlist title instead of its UUID.
 */
async function resolveLocalPlaylist(rawIdOrName: string): Promise<{ id: string; info: any }> {
  const query = String(rawIdOrName || '').trim()
  if (!query) throw new Error('未提供本地歌单 ID 或歌单名称')

  // 1. Direct ID lookup
  const direct = await songListAPI.getById(query)
  if (direct?.success && direct.data) {
    return { id: query, info: direct.data }
  }

  // 2. Favorites alias lookup
  if (FAVORITES_ALIASES.has(query.toLowerCase())) {
    const favRes = await desktopBridge.api.songList.getFavoritesId()
    const favId = favRes?.success ? favRes.data : null
    if (favId) {
      const favInfo = await songListAPI.getById(favId)
      if (favInfo?.success && favInfo.data) {
        return { id: favId, info: favInfo.data }
      }
    }
  }

  // 3. Name match across local playlists
  const allRes = await songListAPI.getAll()
  const lists = allRes?.success && Array.isArray(allRes.data) ? allRes.data : []
  const lower = query.toLowerCase()
  const matched =
    lists.find((pl: any) => String(pl.name || '').trim().toLowerCase() === lower) ??
    lists.find((pl: any) => String(pl.name || '').trim().toLowerCase().includes(lower))

  if (matched) {
    return { id: matched.id, info: matched }
  }

  throw new Error(`未找到本地歌单「${query}」，请先调用 playlist_list 确认可用的本地歌单`)
}

export async function executeRendererAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  router: Router
): Promise<{
  result?: unknown
  summary?: string
  tracks?: AgentTrackPreview[]
}> {
  const rawOutcome = await executeRendererAgentToolInternal(toolName, args, router)
  return toIpcCloneable(rawOutcome)
}

async function executeRendererAgentToolInternal(
  toolName: string,
  args: Record<string, unknown>,
  router: Router
): Promise<{
  result?: unknown
  summary?: string
  tracks?: AgentTrackPreview[]
}> {
  const userStore = LocalUserDetailStore()
  if (!userStore.initialization) userStore.init()
  const audioStore = ControlAudioStore()
  const playStatus = useGlobalPlayStatusStore()
  const settingsStore = useSettingsStore()
  const ltStore = useListenTogetherStore()
  const playback = await import('@renderer/utils/audio/globaPlayList')

  switch (toolName) {
    // ==================== Player, Sleep Timer & History ====================
    case 'music_get_current_lyrics': {
      const currentSong = playStatus.player.songInfo
      if (currentSong?.songmid == null || !currentSong.source) return {}
      return {
        result: { rawSong: currentSong, crlyric: playStatus.player.lyrics.crlyric }
      }
    }

    case 'player_get_state': {
      const currentSong = playStatus.player.songInfo
      const activeSong =
        currentSong && currentSong.songmid != null && currentSong.source ? currentSong : null
      const status = audioStore.Audio.isPlay ? 'playing' : activeSong ? 'paused' : 'idle'
      const eqStore = useEqualizerStore()
      const playCfg = playSetting()
      const sleep = getSleepTimerSnapshot()
      return {
        result: {
          status,
          positionSec: Math.round(audioStore.Audio.currentTime || 0),
          durationSec: Math.round(audioStore.Audio.duration || 0),
          volume: Math.round(audioStore.Audio.volume ?? 80),
          muted: Boolean(audioStore.Audio.audio?.muted),
          playMode: playModeLabel(playback.playMode.value),
          queueLength: userStore.list.length,
          inListenTogetherRoom: ltStore.isInRoom,
          equalizer: { enabled: eqStore.enabled, preset: eqStore.currentPreset },
          seamlessAutoMix: playCfg.isSeamlessTransition,
          sleepTimer: sleep,
          rawSong: activeSong ? JSON.parse(JSON.stringify(activeSong)) : null
        },
        summary: activeSong
          ? `${audioStore.Audio.isPlay ? '正在播放' : '已暂停'}《${activeSong.name}》- ${activeSong.singer}`
          : '当前播放器空闲'
      }
    }

    case 'player_inspect_pipeline': {
      const historyLimit = Math.max(1, Math.min(12, Math.round(Number(args.historyLimit) || 5)))
      const currentSong = playStatus.player.songInfo
      const activeSong =
        currentSong && currentSong.songmid != null && currentSong.source ? currentSong : null
      const status = audioStore.Audio.isPlay ? 'playing' : activeSong ? 'paused' : 'idle'

      const eqStore = useEqualizerStore()
      const effectsStore = useAudioEffectsStore()
      const outputStore = useAudioOutputStore()
      const dlnaStore = useDlnaStore()
      const playCfg = playSetting()
      const providers = playbackProviders()

      const resolvePlatformName = (source?: string) => {
        if (!source) return ''
        if (source === 'local') return '本地音乐'
        return providers.find((p) => p.source === source)?.sourceName || source
      }
      const resolvePluginName = (pluginId?: string) => {
        if (!pluginId) return ''
        return providers.find((p) => p.pluginId === pluginId)?.pluginName || pluginId
      }
      const formatTarget = (target?: { source?: string; pluginId?: string; quality?: string }) => {
        if (!target) return undefined
        return {
          ...(target.source
            ? { source: target.source, sourceName: resolvePlatformName(target.source) }
            : {}),
          ...(target.pluginId
            ? { pluginId: target.pluginId, pluginName: resolvePluginName(target.pluginId) }
            : {}),
          ...(target.quality
            ? {
                quality: target.quality,
                qualityDisplayName: getQualityDisplayName(target.quality)
              }
            : {})
        }
      }

      // Safely summarize active stream URL without exposing signed query tokens or local user paths
      const summarizeStreamUrl = (rawUrl: string) => {
        const u = String(rawUrl || '').trim()
        if (!u) return { kind: 'empty' as const }
        if (u.startsWith('blob:')) return { kind: 'blob' as const, protocol: 'blob:' }
        if (u.startsWith('data:')) return { kind: 'data' as const, protocol: 'data:' }
        if (u.startsWith('file:')) {
          const cleanPath = u.split('?')[0]
          const extMatch = cleanPath.match(/\.[a-zA-Z0-9]{2,5}$/)
          const isAppCache = /cache/i.test(cleanPath)
          return {
            kind: isAppCache ? ('local-cache-file' as const) : ('local-file' as const),
            protocol: 'file:',
            ...(extMatch ? { extension: extMatch[0].toLowerCase() } : {})
          }
        }
        try {
          const parsed = new URL(u)
          const extMatch = parsed.pathname.match(/\.[a-zA-Z0-9]{2,5}$/)
          const isHttps = parsed.protocol === 'https:'
          const isHttp = parsed.protocol === 'http:'
          return {
            kind: isHttps
              ? ('remote-https' as const)
              : isHttp
                ? ('remote-http' as const)
                : ('custom-protocol' as const),
            protocol: parsed.protocol,
            host: parsed.host,
            hasSignedQuery: Boolean(parsed.search && parsed.search.length > 1),
            ...(extMatch ? { extension: extMatch[0].toLowerCase() } : {})
          }
        } catch {
          const proto = u.split(':')[0] || 'unknown'
          return { kind: 'custom-protocol' as const, protocol: `${proto}:` }
        }
      }

      const el = audioStore.Audio.audio || null
      const activeSrc = el?.currentSrc || el?.src || audioStore.Audio.url || ''
      const streamTransport = summarizeStreamUrl(activeSrc)

      const readyStateLabels: Record<number, string> = {
        0: 'HAVE_NOTHING (未加载任何音频元数据)',
        1: 'HAVE_METADATA (仅就绪时长与元数据)',
        2: 'HAVE_CURRENT_DATA (当前帧已就绪，后续不足)',
        3: 'HAVE_FUTURE_DATA (可继续播放下一帧)',
        4: 'HAVE_ENOUGH_DATA (缓冲充足可顺畅播放)'
      }
      const networkStateLabels: Record<number, string> = {
        0: 'NETWORK_EMPTY (尚未初始化网络请求)',
        1: 'NETWORK_IDLE (网络空闲/已缓存)',
        2: 'NETWORK_LOADING (正在从网络下载音频流)',
        3: 'NETWORK_NO_SOURCE (未找到可用音频源或加载失败)'
      }
      const mediaErrorLabels: Record<number, string> = {
        1: 'MEDIA_ERR_ABORTED (音频取流被中止)',
        2: 'MEDIA_ERR_NETWORK (网络传输中断或连接失败)',
        3: 'MEDIA_ERR_DECODE (音频解码错误或文件损坏)',
        4: 'MEDIA_ERR_SRC_NOT_SUPPORTED (音频地址不可达、403鉴权失效或编码格式不支持)'
      }

      let bufferedAheadSec = 0
      if (el && el.buffered && el.buffered.length > 0) {
        const cur = el.currentTime || 0
        for (let i = 0; i < el.buffered.length; i++) {
          const start = el.buffered.start(i)
          const end = el.buffered.end(i)
          if (cur >= start - 0.5 && cur <= end + 0.5) {
            bufferedAheadSec = Math.max(0, Number((end - cur).toFixed(1)))
            break
          }
        }
      }

      const mediaErr = el?.error
        ? {
            code: el.error.code,
            explanation: mediaErrorLabels[el.error.code] || `未知媒体错误 (${el.error.code})`,
            ...(el.error.message ? { detail: String(el.error.message).slice(0, 200) } : {})
          }
        : null

      const webAudio = AudioManager.inspectElementPipeline(el)

      const traceStatusLabels: Record<string, string> = {
        resolving: '正在解析播放地址',
        ready: '音频已就绪',
        playing: '已成功开播',
        failed: '解析/播放失败',
        cancelled: '切歌已取消'
      }

      const involvedPluginIds = new Set<string>()
      const allTraces = playbackTraces.value || []
      const latestRawTrace = allTraces[0]

      const latestTrace = latestRawTrace
        ? (() => {
            if (latestRawTrace.target?.pluginId) involvedPluginIds.add(latestRawTrace.target.pluginId)
            for (const st of latestRawTrace.steps) {
              if (st.target?.pluginId) involvedPluginIds.add(st.target.pluginId)
            }
            const switchedSource = Boolean(
              latestRawTrace.target?.source &&
                latestRawTrace.source &&
                latestRawTrace.target.source !== latestRawTrace.source
            )
            return {
              songName: latestRawTrace.songName,
              originalSource: latestRawTrace.source,
              originalSourceName: resolvePlatformName(latestRawTrace.source),
              status: latestRawTrace.status,
              statusLabel: traceStatusLabels[latestRawTrace.status] || latestRawTrace.status,
              totalElapsedMs: latestRawTrace.elapsed,
              switchedSource,
              finalTarget: formatTarget(latestRawTrace.target),
              omittedStepCount: latestRawTrace.omitted || 0,
              steps: latestRawTrace.steps.map((step) => ({
                elapsedMs: step.elapsed,
                type: step.type,
                title: step.title,
                ...(step.detail ? { detail: String(step.detail).slice(0, 260) } : {}),
                ...(step.target ? { target: formatTarget(step.target) } : {})
              }))
            }
          })()
        : null

      const recentTraces = allTraces.slice(1, historyLimit).map((tr) => {
        if (tr.target?.pluginId) involvedPluginIds.add(tr.target.pluginId)
        const lastErrorStep = [...tr.steps].reverse().find((s) => s.type === 'error')
        return {
          songName: tr.songName,
          originalSource: tr.source,
          originalSourceName: resolvePlatformName(tr.source),
          status: tr.status,
          statusLabel: traceStatusLabels[tr.status] || tr.status,
          totalElapsedMs: tr.elapsed,
          finalTarget: formatTarget(tr.target),
          stepCount: tr.steps.length,
          ...(lastErrorStep
            ? {
                lastError: `${lastErrorStep.title}${lastErrorStep.detail ? `: ${String(lastErrorStep.detail).slice(0, 140)}` : ''}`
              }
            : {})
        }
      })

      let activeOwnerPluginId: string | undefined
      if (activeSong?.source && activeSong.source !== 'local') {
        const ownerProvider = providers.find((p) => p.source === activeSong.source)
        if (ownerProvider?.pluginId) {
          activeOwnerPluginId = ownerProvider.pluginId
          involvedPluginIds.add(ownerProvider.pluginId)
        }
      }

      // Automatic anomaly & bottleneck detection for instant root-cause insights
      const anomalies: string[] = []
      if (mediaErr) {
        anomalies.push(`HTMLAudioElement 底层媒体报错：${mediaErr.explanation}`)
      }
      if (latestTrace?.status === 'failed') {
        anomalies.push(`最近一次歌曲解析/加载链路失败（耗时 ${latestTrace.totalElapsedMs}ms）`)
      }
      if (latestTrace?.switchedSource) {
        anomalies.push(
          `当前歌曲触发了跨平台自动换源：由「${latestTrace.originalSourceName}」切换至「${latestTrace.finalTarget?.sourceName || latestTrace.finalTarget?.source}」(${latestTrace.finalTarget?.pluginName || ''})`
        )
      }
      if (audioStore.Audio.isPlay && webAudio.attached && webAudio.contextState === 'suspended') {
        anomalies.push(
          'WebAudio AudioContext 处于 suspended（挂起）状态，会导致进度条走动但无声音输出'
        )
      }
      if (el?.muted || Math.round(audioStore.Audio.volume ?? 80) === 0) {
        anomalies.push(
          el?.muted ? '播放器当前处于静音 (muted=true) 状态' : '播放器当前音量为 0%'
        )
      }
      if (
        audioStore.Audio.isPlay &&
        webAudio.crossfadeGain !== undefined &&
        webAudio.crossfadeGain < 0.05
      ) {
        anomalies.push(
          `无感混音节点增益异常偏低 (crossfadeGain=${webAudio.crossfadeGain})，可能导致听不到声音`
        )
      }
      if (dlnaStore.currentDevice) {
        anomalies.push(
          `当前已激活 DLNA 局域网投屏至「${dlnaStore.currentDevice.name}」(${dlnaStore.currentDevice.address})，本机扬声器可能不出声`
        )
      }
      if (outputStore.error) {
        anomalies.push(`音频输出设备异常：${outputStore.error}`)
      }
      if (playStatus.player.isLoading && el && el.readyState <= 1 && el.networkState === 2) {
        anomalies.push('音频流仍处于缓冲握手阶段 (HAVE_NOTHING/METADATA + NETWORK_LOADING)')
      }

      const preferredQuality = activeSong?.source
        ? (userStore.userInfo.sourceQualityMap || {})[activeSong.source as any] ||
          (userStore.userSource.quality as string) ||
          '128k'
        : undefined

      const lyricLines = playStatus.player.lyrics?.lines || []
      const fbCfg = fallbackPreferences(settingsStore.settings.playbackFallback)

      return {
        result: {
          status,
          anomalies,
          track: activeSong
            ? {
                songmid: String(activeSong.songmid ?? ''),
                name: activeSong.name,
                singer: activeSong.singer,
                albumName: activeSong.albumName,
                source: activeSong.source,
                sourceName: resolvePlatformName(activeSong.source),
                isLocal: activeSong.source === 'local',
                ...(activeOwnerPluginId
                  ? {
                      ownerPluginId: activeOwnerPluginId,
                      ownerPluginName: resolvePluginName(activeOwnerPluginId)
                    }
                  : {}),
                declaredQualities: normalizeTypes(activeSong.types),
                preferredQuality,
                ...(preferredQuality
                  ? { preferredQualityDisplayName: getQualityDisplayName(preferredQuality) }
                  : {})
              }
            : null,
          streamAndElement: {
            primarySlot: audioStore.Audio.primarySlot,
            secondarySlotPreloaded: Boolean(audioStore.Audio.secondaryUrl),
            isLoadingSong: Boolean(playStatus.player.isLoading),
            transport: streamTransport,
            autoCacheEnabled: Boolean(settingsStore.settings.autoCacheMusic),
            domAudio: el
              ? {
                  paused: el.paused,
                  ended: el.ended,
                  seeking: el.seeking,
                  readyState: el.readyState,
                  readyStateLabel: readyStateLabels[el.readyState] || String(el.readyState),
                  networkState: el.networkState,
                  networkStateLabel: networkStateLabels[el.networkState] || String(el.networkState),
                  currentTimeSec: Number((el.currentTime || 0).toFixed(2)),
                  durationSec: Number((el.duration || audioStore.Audio.duration || 0).toFixed(2)),
                  bufferedAheadSec,
                  playbackRate: el.playbackRate,
                  volumePercent: Math.round(audioStore.Audio.volume ?? 80),
                  muted: el.muted,
                  crossOrigin: el.crossOrigin || null,
                  sinkId: (el as any).sinkId || 'default',
                  mediaError: mediaErr
                }
              : null
          },
          audioRoutingAndDsp: {
            webAudio,
            equalizer: {
              enabled: eqStore.enabled,
              preset: eqStore.currentPreset
            },
            effects: {
              bassBoost: effectsStore.bassBoost,
              surround: effectsStore.surround,
              balance: effectsStore.balance,
              loudness: effectsStore.loudness
            },
            transitions: {
              seamlessAutoMix: playCfg.isSeamlessTransition,
              pauseTransition: playCfg.isPauseTransition
            },
            outputDevice: {
              deviceId: outputStore.currentDeviceId,
              deviceLabel: outputStore.currentDeviceLabel,
              abChannel: outputStore.activeABChannel,
              ...(outputStore.error ? { error: outputStore.error } : {})
            },
            dlna: dlnaStore.currentDevice
              ? {
                  active: true,
                  deviceName: dlnaStore.currentDevice.name,
                  address: dlnaStore.currentDevice.address
                }
              : { active: false },
            listenTogether: {
              inRoom: ltStore.isInRoom,
              ...(ltStore.meta?.code ? { roomCode: ltStore.meta.code } : {}),
              ...(ltStore.myRole ? { role: ltStore.myRole } : {})
            },
            lyricsAndCover: {
              lyricLineCount: lyricLines.length,
              hasTranslation: lyricLines.some((l: any) => Boolean(l?.translatedLyric)),
              hasWordByWord: lyricLines.some((l: any) => Array.isArray(l?.words) && l.words.length > 1),
              smtcHiresCover: Boolean(playCfg.smtcHiresCover)
            }
          },
          resolutionPipeline: {
            fallbackConfig: {
              enabled: fbCfg.enabled,
              autoNextOnFail: fbCfg.autoNext,
              strategyOrder: fbCfg.order,
              strategies: fbCfg.strategies,
              pluginAttempts: fbCfg.pluginAttempts,
              sourceAttempts: fbCfg.sourceAttempts
            },
            latestTrace,
            recentTraces
          },
          _rawSong: activeSong ? JSON.parse(JSON.stringify(activeSong)) : null,
          _involvedPluginIds: [...involvedPluginIds]
        },
        summary: activeSong
          ? `已诊断《${activeSong.name}》播放链路（状态：${latestTrace?.statusLabel || status}${anomalies.length ? `，发现 ${anomalies.length} 项异常提示` : '，链路正常'}）`
          : `已完成播放器链路诊断（当前无在播曲目，最近记录 ${allTraces.length} 条）`
      }
    }

    case 'player_control': {
      const action = String(args.action || '')
      if (action === 'resume') {
        await playback.handlePlay()
        return { result: { status: 'playing' }, summary: '已恢复播放' }
      }
      if (action === 'pause') {
        await playback.handlePause()
        return { result: { status: 'paused' }, summary: '已暂停播放' }
      }
      if (action === 'toggle') {
        if (audioStore.Audio.isPlay) {
          await playback.handlePause()
          return { result: { status: 'paused' }, summary: '已暂停播放' }
        }
        await playback.handlePlay()
        return { result: { status: 'playing' }, summary: '已开始播放' }
      }
      if (action === 'next') {
        await playback.playNext()
        return { result: { switched: 'next' }, summary: '已切到下一首' }
      }
      if (action === 'previous') {
        await playback.playPrevious()
        return { result: { switched: 'previous' }, summary: '已切回上一首' }
      }
      if (action === 'seek') {
        const sec = Math.max(0, Number(args.value) || 0)
        await playback.seekTo(sec)
        return { result: { positionSec: sec }, summary: `已跳转到 ${Math.round(sec)} 秒` }
      }
      if (action === 'setVolume') {
        const vol = Math.max(0, Math.min(100, Math.round(Number(args.value ?? 80))))
        if (audioStore.Audio.audio) audioStore.Audio.audio.muted = false
        await playback.setVolume(vol)
        return { result: { volume: vol }, summary: `音量已设为 ${vol}%` }
      }
      if (action === 'mute' || action === 'unmute') {
        const muted = action === 'mute'
        if (audioStore.Audio.audio) audioStore.Audio.audio.muted = muted
        return { result: { muted }, summary: muted ? '已静音' : '已取消静音' }
      }
      if (action === 'setMode') {
        const modeStr = String(args.mode || 'sequence')
        const target =
          modeStr === 'random'
            ? PlayMode.RANDOM
            : modeStr === 'single'
              ? PlayMode.SINGLE
              : PlayMode.SEQUENCE
        await playback.setPlaybackMode(target)
        const label =
          modeStr === 'random' ? '随机播放' : modeStr === 'single' ? '单曲循环' : '列表循环'
        return { result: { mode: modeStr }, summary: `播放模式已切换为${label}` }
      }
      if (action === 'setRate') {
        const rate = Math.max(0.5, Math.min(2.0, Number(args.value) || 1.0))
        window.dispatchEvent(
          new CustomEvent('global-music-control', {
            detail: { name: 'setPlaybackRate', rate }
          })
        )
        return { result: { playbackRate: rate }, summary: `播放倍速已设为 ${rate}x` }
      }
      if (action === 'switchQuality') {
        const cur = playStatus.player.songInfo
        if (!cur || cur.songmid == null || !cur.source || cur.source === 'local') {
          throw new Error('当前没有正在播放的在线插件曲目，无法热切换音质')
        }
        const pluginQualities = pluginQualityOrder(cur.source)
        const negotiated = negotiateDownloadQuality({
          desiredQuality: typeof args.quality === 'string' ? args.quality : undefined,
          pluginQualities,
          songTypes: cur.types as any
        })
        window.dispatchEvent(
          new CustomEvent('global-music-control', {
            detail: { name: 'switchLiveQuality', quality: negotiated.quality }
          })
        )
        return {
          result: {
            quality: negotiated.quality,
            displayName: negotiated.displayName,
            wasAdjusted: negotiated.wasAdjusted
          },
          summary: `已发起当前播放曲目音质切换至 ${negotiated.displayName}(${negotiated.quality})`
        }
      }
      if (
        action === 'openComments' ||
        action === 'closeComments' ||
        action === 'openKaraoke' ||
        action === 'closeKaraoke' ||
        action === 'openPlaybackTrace' ||
        action === 'closePlaybackTrace'
      ) {
        const cur = playStatus.player.songInfo
        if (!cur || cur.songmid == null) {
          throw new Error('当前播放器尚未加载歌曲，请先播放一首歌再打开该面板')
        }
        if (!router.currentRoute.value.path.startsWith('/home')) {
          await router.push('/home/find')
          await nextTick()
        }
        const eventMap: Record<string, { name: string; open: boolean; label: string }> = {
          openComments: { name: 'setCommentsOverlay', open: true, label: '已展开当前歌曲乐评抽屉' },
          closeComments: { name: 'setCommentsOverlay', open: false, label: '已收起歌曲乐评抽屉' },
          openKaraoke: { name: 'setKaraokeOverlay', open: true, label: '已打开伴唱人声分离控制面板' },
          closeKaraoke: { name: 'setKaraokeOverlay', open: false, label: '已关闭伴唱人声分离控制面板' },
          openPlaybackTrace: { name: 'setPlaybackTrace', open: true, label: '已打开当前歌曲来源解析链路弹窗' },
          closePlaybackTrace: { name: 'setPlaybackTrace', open: false, label: '已关闭歌曲来源解析链路弹窗' }
        }
        const cfg = eventMap[action]
        window.dispatchEvent(
          new CustomEvent('global-music-control', {
            detail: { name: cfg.name, open: cfg.open }
          })
        )
        return { result: { action, open: cfg.open }, summary: cfg.label }
      }
      if (action === 'openQueueDrawer' || action === 'closeQueueDrawer') {
        const open = action === 'openQueueDrawer'
        if (open && !router.currentRoute.value.path.startsWith('/home')) {
          await router.push('/home/find')
          await nextTick()
        }
        window.dispatchEvent(new Event(open ? 'open-playlist' : 'close-playlist'))
        return {
          result: { queueDrawerOpen: open },
          summary: open ? '已展开右侧播放列表抽屉' : '已收起播放列表抽屉'
        }
      }
      throw new Error(`未知的播放控制指令: ${action}`)
    }

    case 'player_play_tracks': {
      if (ltStore.isInRoom) {
        throw new Error('当前在「一起听」房间内，请先退出房间或使用一起听点歌工具')
      }
      const incoming = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
      if (!incoming.length) throw new Error('未提供可播放的曲目列表')

      const unique = [...new Map(incoming.map((s) => [songKey(s), s])).values()]
      const kept = userStore.list.filter((item) => !unique.some((u) => sameSong(item, u)))
      const current = playStatus.player.songInfo
      const currentIdx =
        current?.songmid != null ? kept.findIndex((item) => sameSong(item, current)) : -1
      if (currentIdx >= 0) {
        kept.splice(currentIdx + 1, 0, ...unique)
      } else {
        kept.push(...unique)
      }
      userStore.list = kept
      markPluginQueueChanged()

      await playback.playSong(unique[0])
      return {
        result: {
          playing: `${unique[0].name} - ${unique[0].singer}`,
          totalQueued: unique.length
        },
        summary:
          unique.length > 1
            ? `开始播放《${unique[0].name}》，并已将后续 ${unique.length - 1} 首排入队列`
            : `开始播放《${unique[0].name}》- ${unique[0].singer}`
      }
    }

    case 'player_sleep_timer': {
      const action = String(args.action || 'status')
      if (action === 'cancel') {
        const snap = cancelSleepTimer()
        return { result: snap, summary: '已取消睡眠定时暂停' }
      }
      if (action === 'set') {
        const minutes = args.minutes !== undefined ? Number(args.minutes) : undefined
        const stopAfterCurrentTrack = Boolean(args.stopAfterCurrentTrack)
        const fadeOut = args.fadeOut !== false
        const snap = setSleepTimer({ minutes, stopAfterCurrentTrack, fadeOut })
        const parts: string[] = []
        if (minutes && minutes > 0) parts.push(`${minutes} 分钟后自动暂停`)
        if (stopAfterCurrentTrack) parts.push('播完当前这首歌即停')
        return {
          result: snap,
          summary: `已开启睡眠定时：${parts.join(' + ') || '已设置'}${fadeOut ? '（含柔和音量渐弱）' : ''}`
        }
      }
      const snap = getSleepTimerSnapshot()
      return {
        result: snap,
        summary: snap.active
          ? `睡眠定时运行中${snap.remainingSec ? `（剩余约 ${Math.ceil(snap.remainingSec / 60)} 分钟）` : '（播完当前歌曲暂停）'}`
          : '当前未开启睡眠定时'
      }
    }

    case 'player_history_list': {
      const action = String(args.action || 'list')
      if (action === 'clear') {
        const count = Array.isArray(playStatus.history) ? playStatus.history.length : 0
        ;(playStatus as any).clearHistory?.() ?? (playStatus.history = [])
        return {
          result: { clearedCount: count },
          summary: `已清空最近播放历史记录（共 ${count} 首）`
        }
      }
      const limit = Math.max(1, Math.min(80, Number(args.limit) || 25))
      const history = Array.isArray(playStatus.history) ? playStatus.history : []
      return {
        result: {
          total: history.length,
          songs: JSON.parse(JSON.stringify(history.slice(0, limit)))
        }
      }
    }

    // ==================== Playback Queue (播放列表全控) ====================
    case 'queue_get_state': {
      const offset = Math.max(0, Number(args.offset) || 0)
      const limit = Math.max(1, Math.min(120, Number(args.limit) || 40))
      const current = playStatus.player.songInfo
      const currentIndex =
        current?.songmid != null
          ? userStore.list.findIndex((item) => sameSong(item, current))
          : -1
      const slice = userStore.list.slice(offset, offset + limit)
      return {
        result: {
          total: userStore.list.length,
          currentIndex,
          songs: JSON.parse(JSON.stringify(slice))
        }
      }
    }

    case 'queue_replace_and_play': {
      if (ltStore.isInRoom) {
        throw new Error('当前处于「一起听」房间中，无法直接替换本地播放列表')
      }
      let sourceSongs: SongList[] = []
      let sourceLabel = ''

      if (typeof args.fromPlaylistId === 'string' && args.fromPlaylistId.trim()) {
        const resolvedPl = await resolveLocalPlaylist(args.fromPlaylistId.trim())
        const plSongs = unwrapSongListResult<any[]>(await songListAPI.getSongs(resolvedPl.id))
        sourceSongs = JSON.parse(JSON.stringify(plSongs))
        sourceLabel = resolvedPl.info?.name ? `歌单「${resolvedPl.info.name}」` : ''
      } else if (Array.isArray(args.songs)) {
        sourceSongs = args.songs as SongList[]
      }

      if (!sourceSongs.length) {
        throw new Error('目标曲目列表为空，无法替换播放列表')
      }

      let unique = [...new Map(sourceSongs.map((s) => [songKey(s), s])).values()]
      if (args.shuffle) {
        unique = fisherYatesShuffle(unique)
      }

      userStore.list = unique
      markPluginQueueChanged()

      const idx = Math.max(0, Math.min(unique.length - 1, Number(args.startIndex) || 0))
      await playback.playSong(unique[idx])

      return {
        result: {
          replacedCount: unique.length,
          shuffled: Boolean(args.shuffle),
          nowPlaying: `${unique[idx].name} - ${unique[idx].singer}`
        },
        summary: `已用${sourceLabel || ` ${unique.length} 首精选歌曲`}替换播放列表${args.shuffle ? '（已随机打乱）' : ''}，正在播放《${unique[idx].name}》`,
        tracks: unique.slice(0, 6).map(toTrackPreview)
      }
    }

    case 'queue_add_tracks': {
      if (ltStore.isInRoom) {
        throw new Error('当前处于「一起听」房间中，无法直接修改本地播放列表')
      }
      let songs: SongList[] = []
      if (typeof args.fromPlaylistId === 'string' && args.fromPlaylistId.trim()) {
        const resolvedPl = await resolveLocalPlaylist(args.fromPlaylistId.trim())
        const plSongs = unwrapSongListResult<any[]>(await songListAPI.getSongs(resolvedPl.id))
        songs = JSON.parse(JSON.stringify(plSongs))
      } else if (Array.isArray(args.songs)) {
        songs = args.songs as SongList[]
      }
      if (!songs.length) throw new Error('没有可加入播放列表的歌曲')

      const position: 'next' | 'end' = args.position === 'next' ? 'next' : 'end'
      await runQueue(songs, position, userStore.list, undefined, async (selected, pos) => {
        const unique = [...new Map(selected.map((s) => [songKey(s), s])).values()]
        const kept = userStore.list.filter((item) => !unique.some((u) => sameSong(item, u)))
        const current = playStatus.player.songInfo
        const currentIdx =
          current?.songmid != null ? kept.findIndex((item) => sameSong(item, current)) : -1
        if (pos === 'next' && currentIdx >= 0) {
          kept.splice(currentIdx + 1, 0, ...unique)
        } else {
          kept.push(...unique)
        }
        userStore.list = kept
        markPluginQueueChanged()
      })

      return {
        result: { added: songs.length, position, queueLength: userStore.list.length },
        summary: `已将 ${songs.length} 首歌曲加入${position === 'next' ? '下一首播放' : '播放列表末尾'}`
      }
    }

    case 'queue_manage': {
      if (ltStore.isInRoom) {
        throw new Error('当前处于「一起听」房间中，无法编排本地播放列表')
      }
      const op = String(args.operation || '')
      const current = playStatus.player.songInfo

      if (op === 'deduplicate') {
        const before = userStore.list.length
        const unique = [...new Map(userStore.list.map((s) => [songKey(s), s])).values()]
        userStore.list = unique
        markPluginQueueChanged()
        const removed = before - unique.length
        return {
          result: { before, after: unique.length, removedDuplicates: removed },
          summary:
            removed > 0
              ? `已清理播放列表中的 ${removed} 首重复歌曲（现存 ${unique.length} 首）`
              : `播放列表很干净，没有重复歌曲（共 ${unique.length} 首）`
        }
      }

      if (op === 'shuffle') {
        if (userStore.list.length <= 1) {
          return { result: { total: userStore.list.length }, summary: '队列歌曲不足 2 首，无需打乱' }
        }
        const active =
          current?.songmid != null ? userStore.list.find((s) => sameSong(s, current)) : null
        const others = active
          ? userStore.list.filter((s) => !sameSong(s, active))
          : [...userStore.list]
        const shuffled = fisherYatesShuffle(others)
        userStore.list = active ? [active, ...shuffled] : shuffled
        markPluginQueueChanged()
        return {
          result: { total: userStore.list.length, keptCurrentAtTop: Boolean(active) },
          summary: `已随机打乱播放列表（共 ${userStore.list.length} 首）`
        }
      }

      if (op === 'moveToNext') {
        const targets = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
        if (!targets.length) throw new Error('请指定要提至下一首的曲目')
        const moving = userStore.list.filter((item) => targets.some((t) => sameSong(item, t)))
        const toInsert = moving.length ? moving : targets
        const rest = userStore.list.filter((item) => !toInsert.some((t) => sameSong(item, t)))
        const currentIdx =
          current?.songmid != null ? rest.findIndex((item) => sameSong(item, current)) : -1
        if (currentIdx >= 0) {
          rest.splice(currentIdx + 1, 0, ...toInsert)
        } else {
          rest.unshift(...toInsert)
        }
        userStore.list = rest
        markPluginQueueChanged()
        return {
          result: { movedCount: toInsert.length },
          summary: `已将《${toInsert[0].name}》${toInsert.length > 1 ? `等 ${toInsert.length} 首` : ''}提至下一首播放`
        }
      }

      if (op === 'keepCurrentOnly') {
        const active =
          current?.songmid != null ? userStore.list.find((s) => sameSong(s, current)) : null
        const removed = Math.max(0, userStore.list.length - (active ? 1 : 0))
        userStore.list = active ? [active] : []
        markPluginQueueChanged()
        return {
          result: { remaining: userStore.list.length, removed },
          summary: active
            ? `已清空其余 ${removed} 首歌，仅保留正在播放的《${active.name}》`
            : '已清空播放列表'
        }
      }

      if (op === 'reverse') {
        userStore.list = [...userStore.list].reverse()
        markPluginQueueChanged()
        return {
          result: { total: userStore.list.length },
          summary: '已反转播放列表顺序'
        }
      }

      throw new Error(`不支持的队列编排操作: ${op}`)
    }

    case 'queue_remove_tracks': {
      if (ltStore.isInRoom) {
        throw new Error('当前处于「一起听」房间中，无法直接修改本地播放队列')
      }
      const targets = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
      const matched = userStore.list.filter((item) => targets.some((t) => sameSong(item, t)))
      if (!matched.length) {
        return {
          result: { removed: 0, queueLength: userStore.list.length },
          summary: '指定曲目不在当前播放列表中'
        }
      }
      await runQueueRemoval('queue.remove', matched, userStore.list, undefined, async (selected) => {
        const removeSet = new Set(selected)
        userStore.list = userStore.list.filter((song) => !removeSet.has(song))
        markPluginQueueChanged()
      })
      return {
        result: { removed: matched.length, queueLength: userStore.list.length },
        summary: `已从播放列表移除 ${matched.length} 首歌曲`
      }
    }

    case 'queue_clear': {
      if (ltStore.isInRoom) {
        throw new Error('当前处于「一起听」房间中，无法清空本地播放列表')
      }
      const prevCount = userStore.list.length
      if (prevCount > 0) {
        await runQueueRemoval(
          'queue.clear',
          [...userStore.list],
          userStore.list,
          undefined,
          async (selected) => {
            const removeSet = new Set(selected)
            userStore.list = userStore.list.filter((song) => !removeSet.has(song))
            markPluginQueueChanged()
          }
        )
      }
      await playback.handlePause().catch(() => {})
      return {
        result: { clearedCount: prevCount },
        summary: `已清空播放列表（移除 ${prevCount} 首歌曲）`
      }
    }

    // ==================== Music Sources & Downloads ====================
    case 'music_get_sources': {
      const entries = sourcePickerEntries.value.map((entry) => ({
        id: entry.source,
        name: entry.name,
        pluginOwner: entry.owner,
        selected: entry.selected,
        disabled: entry.disabled,
        reason: entry.reason || undefined,
        qualities: pluginQualityOrder(entry.source)
      }))
      return {
        result: {
          activeSource: userStore.userSource.source || userStore.userInfo.selectSources || '',
          sources: entries
        },
        summary: `当前激活音源: ${userStore.userSource.source || '未设置'}（共 ${entries.length} 个音源项）`
      }
    }

    case 'music_switch_source': {
      const query = String(args.sourceId || '').trim()
      const lower = query.toLowerCase()
      const enabledEntries = sourcePickerEntries.value.filter((item) => !item.disabled)
      const entry =
        enabledEntries.find((item) => item.source === query) ??
        enabledEntries.find((item) => item.source.toLowerCase() === lower) ??
        enabledEntries.find(
          (item) => item.name.toLowerCase() === lower || item.name.toLowerCase().includes(lower)
        )
      if (!entry) {
        const availableDesc = enabledEntries.map((e) => `${e.name}(${e.source})`).join('、') || '暂无可用插件音源'
        throw new Error(`音源「${query}」未启用或不可选；当前可用插件音源为：${availableDesc}`)
      }
      await chooseSourceEntry(entry.source, entry.owner)
      return {
        result: {
          activeSource: entry.source,
          name: entry.name,
          supportedQualities: pluginQualityOrder(entry.source)
        },
        summary: `已将默认音源切换为「${entry.name}」`
      }
    }

    case 'download_tracks': {
      let incoming = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
      if (!incoming.length) {
        const cur = playStatus.player.songInfo
        if (cur && cur.songmid != null && cur.source) {
          incoming = [JSON.parse(JSON.stringify(cur)) as SongList]
        }
      }
      if (!incoming.length) {
        throw new Error('当前没有正在播放的歌曲，且未传入要下载的曲目')
      }

      const skippedLocal: string[] = []
      const downloadableSongs: SongList[] = []
      for (const s of incoming) {
        if (s.source === 'local') {
          skippedLocal.push(s.name)
        } else {
          downloadableSongs.push(s)
        }
      }

      if (!downloadableSongs.length) {
        return {
          result: {
            requested: incoming.length,
            enqueued: 0,
            skippedLocal
          },
          summary: `《${skippedLocal[0]}》已经是本机磁盘上的本地音频文件，无需重复下载`
        }
      }

      const desiredQuality =
        typeof args.quality === 'string' && args.quality.trim() ? args.quality.trim() : undefined
      const settings = settingsStore.settings
      const qualityAdjustments: Array<{
        song: string
        requested?: string
        actualQuality: string
        displayName: string
        supportedQualities: string[]
      }> = []

      const tasks = downloadableSongs.map((song) => {
        const pluginQualities = pluginQualityOrder(song.source)
        const userPreferred =
          (userStore.userInfo.sourceQualityMap || {})[song.source as any] ||
          (userStore.userSource.quality as string) ||
          undefined

        const negotiated = negotiateDownloadQuality({
          desiredQuality,
          pluginQualities,
          songTypes: song.types as any,
          userPreferredQuality: userPreferred
        })

        if (negotiated.wasAdjusted) {
          qualityAdjustments.push({
            song: song.name,
            requested: negotiated.requestedQuality,
            actualQuality: negotiated.quality,
            displayName: negotiated.displayName,
            supportedQualities: negotiated.supportedQualities
          })
        }

        const sourceEntry = sourcePickerEntries.value.find(
          (item) => item.source === song.source && !item.disabled
        )
        const pluginId =
          song.pluginResource?.pluginId ||
          sourceEntry?.owner ||
          userStore.userSource.pluginId?.toString() ||
          ''

        const hasDirectUrl = Boolean((song as any).url && typeof (song as any).url === 'string')
        const baseSongInfo = {
          ...song,
          template: settings.filenameTemplate || '%t - %s',
          ...(hasDirectUrl ? { typeUrl: { [negotiated.quality]: (song as any).url } } : {})
        }

        return {
          pluginId,
          source: song.source,
          quality: negotiated.quality,
          qualityLabel: `${negotiated.displayName}(${negotiated.quality})`,
          songInfo: JSON.parse(JSON.stringify(baseSongInfo)),
          tagWriteOptions: JSON.parse(JSON.stringify(settings.tagWriteOptions ?? {})),
          isCache: true,
          lazy: hasDirectUrl
        }
      })

      const results = await desktopBridge.api.music.requestSdk('downloadBatchSongs', {
        source: tasks[0]?.source,
        tasks
      })

      const resultList = Array.isArray(results) ? results : []
      const succeeded = resultList.filter((r: any) => r?.success).length
      const failedReasons = resultList
        .filter((r: any) => r && r.success === false && r.error)
        .map((r: any) => String(r.error))
      const uniqueQualities = [...new Set(tasks.map((t) => t.qualityLabel))]

      if (succeeded === 0 && failedReasons.length > 0) {
        return {
          result: {
            requested: incoming.length,
            enqueued: 0,
            qualitiesTried: uniqueQualities,
            errors: failedReasons
          },
          summary: `下载未新增任务：${failedReasons[0]}`
        }
      }

      const adjHint =
        qualityAdjustments.length > 0
          ? `（当前插件音源最高支持 ${qualityAdjustments[0].actualQuality}，已自动匹配）`
          : `（音质：${uniqueQualities.join(' / ')}）`

      return {
        result: {
          requested: incoming.length,
          enqueued: succeeded,
          actualQualitiesUsed: [...new Set(tasks.map((t) => t.quality))],
          ...(qualityAdjustments.length ? { qualityAdjustments } : {}),
          ...(skippedLocal.length ? { skippedLocal } : {}),
          ...(failedReasons.length ? { warnings: failedReasons } : {})
        },
        summary:
          downloadableSongs.length === 1
            ? `已将《${downloadableSongs[0].name}》加入后台下载队列${adjHint}`
            : `已发起 ${succeeded}/${downloadableSongs.length} 首歌曲的后台下载${adjHint}`
      }
    }

    case 'download_manage': {
      const action = String(args.action || 'list')
      const dlApi = desktopBridge.api.download
      const tasks = await dlApi.getTasks()
      if (action === 'pauseAll') {
        await dlApi.pauseAllTasks()
        return { result: { pausedAll: true }, summary: '已暂停所有正在下载的任务' }
      }
      if (action === 'resumeAll') {
        await dlApi.resumeAllTasks()
        return { result: { resumedAll: true }, summary: '已恢复全部下载任务' }
      }
      if (action === 'retryFailed') {
        const failed = tasks.filter((t: any) => t.status === 'error' || t.status === 'failed')
        for (const f of failed) {
          await dlApi.retryTask(f.id)
        }
        return {
          result: { retriedCount: failed.length },
          summary: failed.length ? `已重新发起 ${failed.length} 个失败下载任务` : '没有失败的下载任务'
        }
      }
      if (action === 'clearCompleted') {
        await dlApi.clearTasks('completed')
        return { result: { cleared: 'completed' }, summary: '已清理已完成的下载任务记录' }
      }
      if (action === 'clearFailed') {
        await dlApi.clearTasks('failed')
        return { result: { cleared: 'failed' }, summary: '已清理失败的下载任务记录' }
      }
      if (action === 'setMaxConcurrent') {
        const max = Math.max(1, Math.min(10, Math.round(Number(args.maxConcurrent) || 3)))
        await dlApi.setMaxConcurrent(max)
        return {
          result: { maxConcurrent: max },
          summary: `下载最大并发数已设为 ${max}`
        }
      }
      if (action === 'openDownloadFolder') {
        const dirs = await desktopBridge.api.directorySettings.getDirectories()
        const targetDir = dirs?.downloadDir || settingsStore.settings.directories?.downloadDir
        if (!targetDir) throw new Error('未获取到当前下载目录路径')
        await desktopBridge.api.directorySettings.openDirectory(targetDir)
        return {
          result: { openedDir: targetDir },
          summary: `已在系统资源管理器中打开下载目录：${targetDir}`
        }
      }
      if (action === 'openTaskFile') {
        const tid = String(args.taskId || '').trim()
        const hit =
          tasks.find((t: any) => t.id === tid) ||
          tasks.find(
            (t: any) =>
              t.filePath &&
              (String(t.songInfo?.name || '').includes(tid) || String(t.fileName || '').includes(tid))
          )
        if (!hit?.filePath) throw new Error('未找到对应的已下载文件路径')
        await dlApi.openFileLocation(hit.filePath)
        return {
          result: { filePath: hit.filePath },
          summary: `已在文件夹中定位《${hit.songInfo?.name || hit.fileName}》`
        }
      }
      const maxConcurrent = await dlApi.getMaxConcurrent().catch(() => undefined)
      const counts: Record<string, number> = {}
      for (const t of tasks) {
        counts[t.status] = (counts[t.status] || 0) + 1
      }
      return {
        result: {
          total: tasks.length,
          maxConcurrent,
          statusBreakdown: counts,
          recentTasks: tasks.slice(0, 20).map((t: any) => ({
            id: t.id,
            name: t.songInfo?.name || t.fileName,
            singer: t.songInfo?.singer,
            status: t.status,
            progress: t.progress,
            filePath: t.filePath || undefined,
            error: t.error || undefined
          }))
        },
        summary: `下载队列共 ${tasks.length} 个任务`
      }
    }

    // ==================== Playlists, Large Organizer & Cloud Sync ====================
    case 'playlist_list': {
      const lists = unwrapSongListResult<any[]>(await songListAPI.getAll())
      const favRes = await desktopBridge.api.songList.getFavoritesId()
      const favId = favRes?.success ? favRes.data : null
      const items = await Promise.all(
        lists.map(async (pl) => {
          const countRes = await songListAPI.getSongCount(pl.id)
          return {
            id: pl.id,
            name: pl.name,
            description: pl.description || '',
            source: pl.source,
            isFavorites: pl.id === favId || pl.name === '我的喜欢',
            songCount: countRes?.success ? countRes.data : 0,
            updateTime: pl.updateTime
          }
        })
      )
      return {
        result: { total: items.length, favoritesId: favId, playlists: items },
        summary: `共读取到 ${items.length} 个本地歌单`
      }
    }

    case 'playlist_get_songs': {
      const resolvedPl = await resolveLocalPlaylist(String(args.playlistId || ''))
      const playlistId = resolvedPl.id
      const info = resolvedPl.info
      const offset = Math.max(0, Number(args.offset) || 0)
      const limit = Math.max(1, Math.min(150, Number(args.limit) || 60))
      const allSongs = unwrapSongListResult<any[]>(await songListAPI.getSongs(playlistId))
      const slice = allSongs.slice(offset, offset + limit)

      // Compute artist & source summary across the entire playlist (even if 1000+ songs!)
      const artistCounts = new Map<string, number>()
      const sourceCounts: Record<string, number> = {}
      for (const s of allSongs) {
        const src = String(s.source || 'unknown')
        sourceCounts[src] = (sourceCounts[src] || 0) + 1
        for (const ar of String(s.singer || '')
          .split(/[、/,&]/)
          .map((x) => x.trim())
          .filter(Boolean)) {
          artistCounts.set(ar, (artistCounts.get(ar) || 0) + 1)
        }
      }
      const topArtists = [...artistCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([artist, count]) => ({ artist, count }))

      return {
        result: {
          playlistId,
          playlistName: info?.name || playlistId,
          description: info?.description || '',
          total: allSongs.length,
          stats: {
            topArtists,
            sourceBreakdown: sourceCounts
          },
          songs: JSON.parse(JSON.stringify(slice))
        }
      }
    }

    case 'playlist_create': {
      const name = String(args.name || '').trim()
      const description = String(args.description || '').trim()
      let createdId = ''
      await runPlaylistCreate(name, async (finalName) => {
        const res = unwrapSongListResult<{ id: string }>(
          await songListAPI.create(finalName, description, 'local')
        )
        createdId = res.id
        notifyLibraryChanged()
        return async () => {
          if (createdId) {
            await songListAPI.delete(createdId)
            notifyLibraryChanged()
          }
        }
      })
      return {
        result: { playlistId: createdId, name, description },
        summary: `成功创建歌单「${name}」`
      }
    }

    case 'playlist_edit_meta': {
      const resolvedPl = await resolveLocalPlaylist(String(args.playlistId || ''))
      const playlistId = resolvedPl.id
      const updates: Record<string, string> = {}
      if (typeof args.name === 'string' && args.name.trim()) updates.name = args.name.trim()
      if (typeof args.description === 'string') updates.description = args.description.trim()
      if (!Object.keys(updates).length) throw new Error('未提供要修改的歌单名称或简介')
      unwrapSongListResult(await songListAPI.edit(playlistId, updates))
      notifyLibraryChanged()
      return {
        result: { playlistId, ...updates },
        summary: `已更新歌单信息${updates.name ? `为「${updates.name}」` : ''}`
      }
    }

    case 'playlist_add_tracks': {
      const resolvedPl = await resolveLocalPlaylist(String(args.playlistId || ''))
      const playlistId = resolvedPl.id
      const info = resolvedPl.info
      let songs = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
      if (!songs.length) {
        const cur = playStatus.player.songInfo
        if (cur && cur.songmid != null && cur.source) {
          songs = [JSON.parse(JSON.stringify(cur)) as SongList]
        }
      }
      if (!songs.length) {
        throw new Error('当前没有正在播放的歌曲，请先指定要加入歌单的曲目')
      }
      const res = unwrapSongListResult<{ added?: number }>(
        await songListAPI.addSongs(playlistId, songs as any)
      )
      notifyLibraryChanged()
      const added = res?.added ?? songs.length
      return {
        result: {
          playlistId,
          playlistName: info?.name,
          requested: songs.length,
          added
        },
        summary:
          songs.length === 1
            ? `已将《${songs[0].name}》加入歌单「${info?.name || playlistId}」`
            : `已向歌单「${info?.name || playlistId}」添加 ${added} 首歌曲`,
        tracks: songs.slice(0, 6).map(toTrackPreview)
      }
    }

    case 'playlist_remove_tracks': {
      const resolvedPl = await resolveLocalPlaylist(String(args.playlistId || ''))
      const playlistId = resolvedPl.id
      const info = resolvedPl.info
      const songs = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
      const keys = songs.map((s) => songKey(s))
      unwrapSongListResult(await songListAPI.removeSongs(playlistId, keys))
      notifyLibraryChanged()
      return {
        result: { playlistId, playlistName: info?.name, removed: keys.length },
        summary: `已从歌单「${info?.name || playlistId}」移除 ${keys.length} 首歌曲`
      }
    }

    case 'playlist_organize': {
      const op = String(args.operation || '')

      if (op === 'saveCurrentQueue') {
        if (!userStore.list.length) throw new Error('当前播放列表为空，没有可保存的歌曲')
        let targetId = typeof args.playlistId === 'string' ? args.playlistId.trim() : ''
        let targetName = typeof args.newPlaylistName === 'string' ? args.newPlaylistName.trim() : ''
        if (!targetId) {
          targetName =
            targetName ||
            `播放列表珍藏 ${new Date().getMonth() + 1}-${new Date().getDate()}`
          const created = unwrapSongListResult<{ id: string }>(
            await songListAPI.create(
              targetName,
              String(args.description || '由小酱从当前播放列表一键转存'),
              'local'
            )
          )
          targetId = created.id
        } else {
          const resolvedPl = await resolveLocalPlaylist(targetId)
          targetId = resolvedPl.id
          targetName = resolvedPl.info?.name || targetId
        }
        const rawQueue = JSON.parse(JSON.stringify(userStore.list))
        unwrapSongListResult(await songListAPI.addSongs(targetId, rawQueue))
        notifyLibraryChanged()
        return {
          result: { playlistId: targetId, playlistName: targetName, savedCount: rawQueue.length },
          summary: `已将当前播放列表全部 ${rawQueue.length} 首歌曲保存至歌单「${targetName}」`
        }
      }

      if (op === 'deduplicate') {
        const rawPid = String(args.playlistId || '')
        if (!rawPid) throw new Error('deduplicate 需要指定 playlistId')
        const resolvedPl = await resolveLocalPlaylist(rawPid)
        const pid = resolvedPl.id
        const info = resolvedPl.info
        const all = unwrapSongListResult<any[]>(await songListAPI.getSongs(pid))
        const unique = [
          ...new Map(
            all.map((s) => [
              `${String(s.source || '').toLowerCase()}::${String(s.name || '').trim().toLowerCase()}::${String(s.singer || '').trim().toLowerCase()}`,
              s
            ])
          ).values()
        ]
        const removed = all.length - unique.length
        if (removed > 0) {
          unwrapSongListResult(await songListAPI.clearSongs(pid))
          if (unique.length > 0) {
            unwrapSongListResult(
              await songListAPI.addSongs(pid, JSON.parse(JSON.stringify(unique)))
            )
          }
          notifyLibraryChanged()
        }
        return {
          result: {
            playlistId: pid,
            playlistName: info?.name,
            before: all.length,
            after: unique.length,
            removedDuplicates: removed
          },
          summary:
            removed > 0
              ? `歌单「${info?.name}」去重完成：清理了 ${removed} 首重复歌曲，现存 ${unique.length} 首`
              : `歌单「${info?.name}」没有重复曲目（共 ${all.length} 首）`
        }
      }

      if (op === 'mergePlaylists') {
        const rawSrcIds = Array.isArray(args.sourcePlaylistIds)
          ? args.sourcePlaylistIds.map(String).filter(Boolean)
          : []
        if (rawSrcIds.length < 1) throw new Error('请提供要合并的 sourcePlaylistIds')
        const srcIds: string[] = []
        for (const rawSid of rawSrcIds) {
          const resolvedSrc = await resolveLocalPlaylist(rawSid)
          srcIds.push(resolvedSrc.id)
        }
        const mergedMap = new Map<string, any>()
        for (const sid of srcIds) {
          const songs = unwrapSongListResult<any[]>(await songListAPI.getSongs(sid))
          for (const s of songs) {
            const k = songKey(s as any)
            if (!mergedMap.has(k)) mergedMap.set(k, s)
          }
        }
        let targetId = typeof args.playlistId === 'string' ? args.playlistId.trim() : ''
        let targetName = typeof args.newPlaylistName === 'string' ? args.newPlaylistName.trim() : ''
        if (!targetId) {
          targetName = targetName || '合并精选歌单'
          const created = unwrapSongListResult<{ id: string }>(
            await songListAPI.create(targetName, String(args.description || ''), 'local')
          )
          targetId = created.id
        } else {
          const resolvedPl = await resolveLocalPlaylist(targetId)
          targetId = resolvedPl.id
          targetName = resolvedPl.info?.name || targetId
        }
        const finalSongs = JSON.parse(JSON.stringify([...mergedMap.values()]))
        if (finalSongs.length > 0) {
          unwrapSongListResult(await songListAPI.addSongs(targetId, finalSongs))
        }
        notifyLibraryChanged()
        return {
          result: {
            playlistId: targetId,
            playlistName: targetName,
            mergedSourceCount: srcIds.length,
            totalSongs: finalSongs.length
          },
          summary: `已将 ${srcIds.length} 个歌单合并去重至「${targetName}」（共 ${finalSongs.length} 首）`
        }
      }

      if (op === 'sortTracks') {
        const rawPid = String(args.playlistId || '')
        if (!rawPid) throw new Error('sortTracks 需要指定 playlistId')
        const sortBy = String(args.sortBy || 'artist')
        const resolvedPl = await resolveLocalPlaylist(rawPid)
        const pid = resolvedPl.id
        const info = resolvedPl.info
        const all = [...unwrapSongListResult<any[]>(await songListAPI.getSongs(pid))]
        all.sort((a, b) => {
          const fieldA =
            sortBy === 'title'
              ? a.name
              : sortBy === 'album'
                ? a.albumName
                : sortBy === 'source'
                  ? a.source
                  : a.singer
          const fieldB =
            sortBy === 'title'
              ? b.name
              : sortBy === 'album'
                ? b.albumName
                : sortBy === 'source'
                  ? b.source
                  : b.singer
          return String(fieldA || '').localeCompare(String(fieldB || ''), 'zh-CN')
        })
        unwrapSongListResult(await songListAPI.clearSongs(pid))
        if (all.length > 0) {
          unwrapSongListResult(await songListAPI.addSongs(pid, JSON.parse(JSON.stringify(all))))
        }
        notifyLibraryChanged()
        return {
          result: { playlistId: pid, playlistName: info?.name, sortedBy: sortBy, count: all.length },
          summary: `已按${sortBy === 'title' ? '歌名' : sortBy === 'album' ? '专辑' : sortBy === 'source' ? '音源' : '歌手'}重新整理歌单「${info?.name}」顺序`
        }
      }

      if (op === 'exportFile') {
        const rawPid = String(args.playlistId || '')
        if (!rawPid) throw new Error('exportFile 需要指定 playlistId')
        const format = args.exportFormat === 'cpl' ? 'cpl' : 'cmpl'
        const resolvedPl = await resolveLocalPlaylist(rawPid)
        const pid = resolvedPl.id
        const info = resolvedPl.info
        const songs = unwrapSongListResult<any[]>(await songListAPI.getSongs(pid))
        const safeName = String(info?.name || 'playlist').replace(/[\\/:*?"<>|]+/g, '_')
        await exportPlaylistToFile(
          JSON.parse(JSON.stringify(songs)),
          `CeruMusic-${safeName}.${format}`,
          format
        )
        return {
          result: { exported: true, playlistName: info?.name, format },
          summary: `已呼出歌单「${info?.name}」的 .${format} 文件导出保存框`
        }
      }

      throw new Error(`未知的大歌单治理指令: ${op}`)
    }

    case 'playlist_delete': {
      const resolvedPl = await resolveLocalPlaylist(String(args.playlistId || ''))
      const playlistId = resolvedPl.id
      const info = resolvedPl.info
      if (!info) throw new Error('目标歌单不存在或已被删除')
      await runPlaylistDelete(
        { id: playlistId, name: info.name },
        'local',
        async () => {
          unwrapSongListResult(await songListAPI.delete(playlistId))
          notifyLibraryChanged()
        },
        async () => {
          unwrapSongListResult(await songListAPI.delete(playlistId))
          notifyLibraryChanged()
        }
      )
      return {
        result: { deleted: true, playlistId, name: info.name },
        summary: `已删除歌单「${info.name}」`
      }
    }

    case 'favorites_toggle': {
      const liked = Boolean(args.liked)
      let targets = (Array.isArray(args.songs) ? args.songs : []) as SongList[]
      if (!targets.length) {
        const current = playStatus.player.songInfo
        if (current && current.songmid != null && current.source) {
          targets = [JSON.parse(JSON.stringify(current)) as SongList]
        }
      }
      if (!targets.length) {
        throw new Error('当前没有正在播放的歌曲，请先指定要收藏的曲目')
      }
      for (const song of targets) {
        await applyTrackFavorite(song, liked)
      }
      notifyLibraryChanged()
      return {
        result: { count: targets.length, liked },
        summary:
          targets.length === 1
            ? `已将《${targets[0].name}》${liked ? '加入' : '移出'}「我的喜欢」`
            : `已批量将 ${targets.length} 首歌曲${liked ? '加入' : '移出'}「我的喜欢」`
      }
    }

    case 'cloud_playlist_manage': {
      const auth = useAuthStore()
      if (!auth.isAuthenticated) {
        throw new Error('操作云端歌单需要先登录澜音账号（点击顶部栏右侧头像即可登录）')
      }
      const action = String(args.action || 'list')
      if (action === 'list') {
        const cloudLists = await cloudSongListAPI.getUserSongLists()
        return {
          result: { total: cloudLists.length, cloudPlaylists: cloudLists },
          summary: `账号下共有 ${cloudLists.length} 个云端同步歌单`
        }
      }
      if (action === 'uploadLocal') {
        let rawLocalId = String(args.localPlaylistId || '').trim()
        if (!rawLocalId) {
          const opened = collectAgentLiveContext(router).activeView?.openedCollection
          if (opened?.kind === 'local_playlist') {
            rawLocalId = opened.id
          }
        }
        if (!rawLocalId) throw new Error('请指定要上传的 localPlaylistId（本地歌单 ID 或歌单名称）')
        const resolvedPl = await resolveLocalPlaylist(rawLocalId)
        const localId = resolvedPl.id
        const info = resolvedPl.info
        const songs = unwrapSongListResult<any[]>(await songListAPI.getSongs(localId))
        const portable = mapSongsToCloud(songs.filter((s) => s.source !== 'local'))
        const firstTrackImg = portable.find(
          (s) => typeof s?.img === 'string' && /^https?:\/\//i.test(s.img)
        )?.img
        const effectiveCover =
          info.coverImgUrl && info.coverImgUrl !== 'default-cover'
            ? info.coverImgUrl
            : firstTrackImg || info.coverImgUrl

        if (
          (!info.coverImgUrl || info.coverImgUrl === 'default-cover') &&
          firstTrackImg
        ) {
          await songListAPI.updateCover(localId, firstTrackImg).catch(() => {})
        }

        const existingCloudLists = await cloudSongListAPI.getUserSongLists().catch(() => [])
        const existingCloud = existingCloudLists.find(
          (c) => c.localId === localId || (info.meta?.cloudId && c.id === info.meta.cloudId)
        )

        if (existingCloud) {
          const updated = await cloudSongListAPI.updateUserSongList({
            listId: existingCloud.id,
            localId,
            name: info.name,
            describe: (info.description || '').slice(0, 220),
            cover: effectiveCover,
            songlist: portable
          })
          const ts = updated?.updatedAt || new Date().toISOString()
          await syncLocalMetaWithCloudUpdate(localId, info.meta, ts).catch(() => {})
          notifyLibraryChanged()
          return {
            result: {
              cloudPlaylistId: existingCloud.id,
              updatedAt: ts,
              uploadedCount: portable.length,
              mode: 'updated'
            },
            summary: `已将本地歌单「${info.name}」（${portable.length} 首在线曲目）增量覆盖同步至云端`
          }
        }

        const res = await cloudSongListAPI.createUserSongList({
          localId,
          name: info.name,
          describe: (info.description || '').slice(0, 220),
          cover: effectiveCover,
          songlist: portable
        })
        await syncLocalMetaWithCloudUpdate(
          localId,
          info.meta,
          res.updatedAt || new Date().toISOString()
        ).catch(() => {})
        notifyLibraryChanged()
        return {
          result: { cloudPlaylist: res, uploadedCount: portable.length, mode: 'created' },
          summary: `已将歌单「${info.name}」（${portable.length} 首在线曲目）同步备份至云端`
        }
      }
      if (action === 'pullToLocal') {
        const cloudId = String(args.cloudPlaylistId || '')
        if (!cloudId) throw new Error('请指定 cloudPlaylistId')
        const cloudLists = await cloudSongListAPI.getUserSongLists()
        const meta = cloudLists.find((c) => c.id === cloudId)
        if (!meta) throw new Error('未找到对应的云端歌单')
        const allSongs: any[] = []
        let offset = 0
        while (true) {
          const page = await cloudSongListAPI.getSongListDetail(cloudId, 'asc', 100, offset)
          allSongs.push(...page.list)
          offset += page.list.length
          if (page.list.length < 100 || offset >= page.total || offset >= 5000) break
        }
        const created = unwrapSongListResult<{ id: string }>(
          await songListAPI.create(meta.name, meta.describe || '', 'local', { cloudId })
        )
        if (allSongs.length > 0) {
          unwrapSongListResult(await songListAPI.addSongs(created.id, allSongs as any))
        }
        notifyLibraryChanged()
        return {
          result: { localPlaylistId: created.id, name: meta.name, count: allSongs.length },
          summary: `已将云端歌单「${meta.name}」（${allSongs.length} 首）拉取到本地`
        }
      }
      throw new Error(`未知的云歌单操作: ${action}`)
    }

    // ==================== Social: Listen Together, Share & Community ====================
    case 'listen_together_manage': {
      const action = String(args.action || 'status')
      const auth = useAuthStore()

      if (action === 'status') {
        return {
          result: {
            inRoom: ltStore.isInRoom,
            connectionStatus: ltStore.connectionStatus,
            room: ltStore.meta,
            myRole: ltStore.myRole,
            members: ltStore.members.map((m: any) => ({
              username: m.username || m.nickname,
              role: m.role
            })),
            queueCount: ltStore.queue.length,
            recentChat: ltStore.chat.slice(-8)
          },
          summary: ltStore.isInRoom
            ? `当前在房间「${ltStore.meta?.name}」(口令: ${ltStore.meta?.code}，共 ${ltStore.members.length} 人在线)`
            : '当前未加入任何一起听房间'
        }
      }

      if (action === 'leaveRoom') {
        if (!ltStore.isInRoom) {
          return { result: { left: false }, summary: '当前本来就不在房间里' }
        }
        const prevName = ltStore.meta?.name || ltStore.meta?.code
        ltStore.leaveRoom()
        return { result: { left: true }, summary: `已退出一起听房间「${prevName}」` }
      }

      if (!auth.isAuthenticated) {
        throw new Error('使用「一起听」需要先登录澜音账号（点击顶部栏右侧头像即可登录）')
      }

      if (action === 'createRoom') {
        if (ltStore.isInRoom) {
          ltStore.leaveRoom()
        }
        const mode = args.mode === 'intimate' ? 'intimate' : 'group'
        const name =
          typeof args.roomName === 'string' && args.roomName.trim()
            ? args.roomName.trim()
            : undefined
        const maxMembers =
          mode === 'group' ? Math.max(2, Math.min(50, Number(args.maxMembers) || 12)) : undefined
        const created = (await ltStore.createAndJoin({
          mode,
          ...(name ? { name } : {}),
          ...(maxMembers ? { maxMembers } : {})
        })) as any
        const inviteText =
          created.shareText ||
          created.shareUrl ||
          `快来澜音和我一起听歌吧！房间口令：#${created.code}#`
        const copied = await copyTextSilently(inviteText)
        return {
          result: {
            code: created.code,
            name: created.name,
            mode: created.mode,
            shareUrl: created.shareUrl,
            shareText: inviteText,
            copiedToClipboard: copied
          },
          summary: `已创建并进入${mode === 'intimate' ? '双人私密' : '多人'}一起听房间「${created.name}」，口令 #${created.code}#${copied ? '（邀请文案已复制到剪贴板）' : ''}`
        }
      }

      if (action === 'joinRoom') {
        const input = String(args.roomCodeOrText || '').trim()
        if (!input) throw new Error('请提供 6 位房间口令或邀请文案')
        const room = await ltStore.resolveAndJoin(input)
        return {
          result: { code: room.code, name: room.name, mode: room.mode },
          summary: `已加入一起听房间「${room.name}」(#${room.code}#)`
        }
      }

      if (action === 'sendChat') {
        if (!ltStore.isInRoom) throw new Error('当前不在一起听房间内，无法发送房间消息')
        const msg = String(args.chatMessage || '').trim()
        if (!msg) throw new Error('消息内容不能为空')
        ltStore.sendChat('text', msg)
        return { result: { sent: true, text: msg }, summary: '已向一起听房间发送消息' }
      }

      if (action === 'requestTrack') {
        if (!ltStore.isInRoom) throw new Error('当前不在一起听房间内')
        let song = args.song as SongList | undefined
        if (!song) {
          const cur = playStatus.player.songInfo
          if (cur && cur.songmid != null && cur.source) song = cur as SongList
        }
        if (!song) throw new Error('请先指定要在房间内点播的歌曲')
        ltStore.requestSong({
          songmid: String(song.songmid),
          source: song.source,
          name: song.name,
          singer: song.singer,
          cover: song.img,
          albumName: song.albumName
        })
        return {
          result: { requested: `${song.name} - ${song.singer}` },
          summary: `已在房间点播《${song.name}》`
        }
      }

      throw new Error(`未知的一起听指令: ${action}`)
    }

    case 'share_create_link': {
      const auth = useAuthStore()
      if (!auth.isAuthenticated) {
        throw new Error('生成在线试听分享链接需要先登录澜音账号')
      }
      const kind = args.kind === 'playlist' ? 'playlist' : 'song'
      const ttlDays = Math.max(1, Math.min(7, Number(args.ttlDays) || 3))

      if (kind === 'playlist') {
        const rawPid = String(args.playlistId || '')
        if (!rawPid) throw new Error('分享歌单请提供本地歌单 ID 或名称 (playlistId)')
        const resolvedPl = await resolveLocalPlaylist(rawPid)
        const pid = resolvedPl.id
        const info = resolvedPl.info
        const songs = unwrapSongListResult<any[]>(await songListAPI.getSongs(pid))
        const portable = songs.filter((s) => s.source !== 'local')
        if (!portable.length) throw new Error('该歌单内没有可分享的在线音源歌曲')

        // Sync to cloud first if needed
        let cloudId = info?.meta?.cloudId
        if (!cloudId) {
          const uploaded = await cloudSongListAPI.createUserSongList({
            localId: pid,
            name: info.name,
            describe: info.description || '',
            songlist: JSON.parse(JSON.stringify(portable))
          })
          cloudId = uploaded.id
        }
        const shareRes = await shareAPI.createPlaylist({
          cloudPlaylistId: cloudId,
          allowWebPlayback: false,
          ttlDays
        })
        const copyText = shareRes.template || shareRes.url
        const copied = await copyTextSilently(copyText)
        return {
          result: {
            kind: 'playlist',
            playlistName: info.name,
            url: shareRes.url,
            shareText: copyText,
            copiedToClipboard: copied
          },
          summary: `已生成歌单「${info.name}」分享链接${copied ? '并复制到剪贴板' : ''}`
        }
      }

      // Song share
      let targetSong = args.song as any
      if (!targetSong) {
        const cur = playStatus.player.songInfo
        if (cur && cur.songmid != null && cur.source) {
          targetSong = JSON.parse(JSON.stringify(cur))
        }
      }
      if (!targetSong || targetSong.source === 'local') {
        throw new Error('只能为在线插件音源提供的歌曲生成网页试听分享链接')
      }

      const shareOut = await runShareCreate(
        targetSong,
        async (selectedSong) => {
          const resolver = await desktopBridge.api.share.exportResolver(
            selectedSong.source,
            selectedSong
          )
          const song = normalizeMusicItem({ ...selectedSong, ...resolver.musicInfo })
          const preferred =
            userStore.userInfo.sourceQualityMap?.[song.source] || userStore.userInfo.selectQuality
          const quality =
            preferred && resolver.qualities.includes(preferred) ? preferred : resolver.qualities[0]
          const uploaded = await ensureShareResolverUploaded(resolver, () => {})
          if (!uploaded) throw new Error('上传音源解析模块未完成')

          const hotComments = await collectShareComments(
            song,
            {
              song: playStatus.player.songInfo,
              comments: playStatus.player.comments.hotList
            },
            (method, input) => desktopBridge.api.music.requestSdk(method as any, input)
          ).catch(() => [])

          let lyricLrc = ''
          try {
            const lyricDoc = await desktopBridge.api.music.requestSdk('getLyric', {
              source: song.source,
              songInfo: song
            })
            if (lyricDoc?.lyric) lyricLrc = String(lyricDoc.lyric)
          } catch {}

          return shareAPI.create({
            pluginMd5: resolver.md5,
            source: song.source,
            quality,
            ttlDays,
            song: {
              ...song,
              songmid: song.songmid ?? song.hash ?? (song as any).id,
              name: song.name,
              singer: song.singer,
              source: song.source
            },
            lyric: lyricLrc ? { lrc: lyricLrc, format: 'lrc' } : undefined,
            hotComments
          })
        },
        () => {}
      )

      if (!shareOut) throw new Error('分享链接生成已取消')
      const copyText = (shareOut as any).template || shareOut.url
      const copied = await copyTextSilently(copyText)
      return {
        result: {
          kind: 'song',
          song: `${targetSong.name} - ${targetSong.singer}`,
          url: shareOut.url,
          shareText: copyText,
          ttlDays,
          copiedToClipboard: copied
        },
        summary: `已生成《${targetSong.name}》网页试听分享链接${copied ? '（已复制到剪贴板）' : ''}`
      }
    }

    case 'community_browse': {
      const action = String(args.action || 'listPosts')
      const extractedSongs: any[] = []

      if (action === 'getPostDetail') {
        const postId = String(args.postId || '')
        if (!postId) throw new Error('请提供 postId')
        const [post, comments] = await Promise.all([
          communityAPI.getPost(postId),
          communityAPI.listComments(postId, 1, 20)
        ])
        const hasSong = post.attachment?.type === 'song' && post.attachment.song
        if (hasSong) extractedSongs.push(post.attachment!.song)
        return {
          result: {
            post: {
              id: post.id,
              author: post.username,
              location: post.ipLocation,
              content: post.content,
              likeCount: post.likeCount,
              commentCount: post.commentCount,
              createdAt: post.createdAt,
              hasAttachedSong: Boolean(hasSong),
              attachmentSummary:
                post.attachment?.type === 'song'
                  ? `单曲: ${post.attachment.song?.name} - ${post.attachment.song?.singer}`
                  : post.attachment?.type === 'playlist'
                    ? `歌单: ${post.attachment.name} (${post.attachment.songCount || 0}首)`
                    : null
            },
            comments: comments.items.slice(0, 15).map((c) => ({
              id: c.id,
              author: c.username,
              content: c.content,
              likeCount: c.likeCount,
              replyTo: c.replyToUsername
            })),
            extractedSongs
          },
          summary: `已读取 @${post.username} 的社区帖子及 ${comments.items.length} 条评论`
        }
      }

      const sort = args.sort === 'latest' ? 'latest' : 'recommend'
      const page = Math.max(1, Number(args.page) || 1)
      const list = await communityAPI.listPosts({ sort, page, pageSize: 12 })
      const posts = list.items.map((p) => {
        const hasSong = Boolean(p.attachment?.type === 'song' && p.attachment.song)
        if (hasSong) extractedSongs.push(p.attachment!.song)
        return {
          id: p.id,
          author: p.username,
          content: p.content.slice(0, 260),
          likeCount: p.likeCount,
          commentCount: p.commentCount,
          createdAt: p.createdAt,
          hasAttachedSong: hasSong,
          attachmentSummary:
            p.attachment?.type === 'song'
              ? `单曲: ${p.attachment.song?.name} - ${p.attachment.song?.singer}`
              : p.attachment?.type === 'playlist'
                ? `歌单: ${p.attachment.name}`
                : undefined
        }
      })
      return {
        result: { total: list.total, page, sort, posts, extractedSongs },
        summary: `已获取澜音社区第 ${page} 页共 ${posts.length} 条动态`
      }
    }

    case 'community_publish_post': {
      const auth = useAuthStore()
      if (!auth.isAuthenticated) {
        throw new Error('发布社区动态需要先登录澜音账号')
      }
      const content = String(args.content || '').trim()
      if (!content) throw new Error('帖子正文不能为空')

      let attachment: PostAttachment | undefined
      if (args.song) {
        attachment = { type: 'song', song: JSON.parse(JSON.stringify(args.song)) }
      } else if (args.attachCurrentSong) {
        const cur = playStatus.player.songInfo
        if (cur && cur.songmid != null && cur.source && cur.source !== 'local') {
          attachment = { type: 'song', song: JSON.parse(JSON.stringify(cur)) }
        }
      } else if (typeof args.attachPlaylistId === 'string' && args.attachPlaylistId.trim()) {
        const rawTarget = args.attachPlaylistId.trim()
        const cloudLists = await cloudSongListAPI.getUserSongLists().catch(() => [])
        const directCloud = cloudLists.find(
          (c) => c.id === rawTarget || c.name.trim() === rawTarget
        )

        if (directCloud) {
          const detail = await cloudSongListAPI
            .getSongListDetail(directCloud.id, 'asc', 3)
            .catch(() => ({ list: [], total: 0 }))
          attachment = {
            type: 'playlist',
            listId: directCloud.id,
            name: directCloud.name,
            cover: directCloud.cover || '',
            songCount: detail.total,
            preview: JSON.parse(JSON.stringify(detail.list || []))
          }
        } else {
          const resolvedPl = await resolveLocalPlaylist(rawTarget)
          const pid = resolvedPl.id
          const info = resolvedPl.info
          const songs = unwrapSongListResult<any[]>(await songListAPI.getSongs(pid))
          const portable = mapSongsToCloud(songs.filter((s) => s.source !== 'local'))
          const firstImg = portable.find(
            (s) => typeof s?.img === 'string' && /^https?:\/\//i.test(s.img)
          )?.img
          const effectiveCover =
            info.coverImgUrl && info.coverImgUrl !== 'default-cover'
              ? info.coverImgUrl
              : firstImg || info.coverImgUrl

          const matchedCloud = cloudLists.find(
            (c) => c.localId === pid || (info.meta?.cloudId && c.id === info.meta.cloudId)
          )

          let cloudId = matchedCloud?.id || ''
          let cloudCover = matchedCloud?.cover || effectiveCover || ''
          if (!cloudId) {
            const created = await cloudSongListAPI.createUserSongList({
              localId: pid,
              name: info.name,
              describe: (info.description || '').slice(0, 220),
              cover: effectiveCover,
              songlist: portable
            })
            cloudId = created.id
            cloudCover = created.cover || cloudCover
            await syncLocalMetaWithCloudUpdate(
              pid,
              info.meta,
              created.updatedAt || new Date().toISOString()
            ).catch(() => {})
            notifyLibraryChanged()
          }

          attachment = {
            type: 'playlist',
            listId: cloudId,
            name: info.name,
            cover: cloudCover,
            songCount: portable.length,
            preview: JSON.parse(JSON.stringify(portable.slice(0, 3)))
          }
        }
      }

      const published = await communityAPI.createPost({
        content,
        ...(attachment ? { attachment } : {})
      })
      // Strictly honor mental-health review support modal rule from AGENTS.md
      showSupportNotice(published?.support)

      return {
        result: {
          postId: published.id,
          createdAt: published.createdAt,
          attached: attachment?.type || null
        },
        summary: '已成功将文章/动态发布到澜音社区'
      }
    }

    case 'community_interact': {
      const auth = useAuthStore()
      if (!auth.isAuthenticated) throw new Error('社区点赞与评论需要先登录澜音账号')
      const postId = String(args.postId || '')
      if (args.action === 'toggleLike') {
        const res = await communityAPI.toggleLike(postId)
        return {
          result: res,
          summary: res.liked ? '已为该社区帖子点赞' : '已取消点赞'
        }
      }
      const content = String(args.content || '').trim()
      if (!content) throw new Error('评论内容不能为空')
      const commented = await communityAPI.createComment({
        postId,
        content,
        parentId: args.parentCommentId ? String(args.parentCommentId) : undefined,
        replyToUsername: args.replyToUsername ? String(args.replyToUsername) : undefined
      })
      showSupportNotice(commented?.support)
      return {
        result: { commentId: commented.id },
        summary: '已在社区帖子下发表评论'
      }
    }

    // ==================== Audio DSP, Lyrics Sync, Devices/DLNA & Karaoke ====================
    case 'audio_dsp_control': {
      const eqStore = useEqualizerStore()
      const fxStore = useAudioEffectsStore()
      const playCfg = playSetting()
      const action = String(args.action || 'get')

      const syncLiveWebAudio = () => {
        const els = [
          audioStore.Audio.audio,
          (audioStore.Audio as any).audioA,
          (audioStore.Audio as any).audioB
        ].filter(Boolean) as HTMLAudioElement[]
        const uniqueEls = [...new Set(els)]
        const targetGains = eqStore.enabled ? eqStore.gains : new Array(10).fill(0)
        const targetBass = fxStore.bassBoost.enabled ? fxStore.bassBoost.gain : 0
        const targetSurround = fxStore.surround.enabled ? fxStore.surround.mode : 'off'
        const targetBalance = fxStore.balance.enabled ? fxStore.balance.value : 0
        for (const el of uniqueEls) {
          try {
            targetGains.forEach((gain, idx) => AudioManager.setEqualizerBand(el, idx, gain))
            AudioManager.setBassBoost(el, targetBass)
            AudioManager.setSurroundMode(el, targetSurround)
            AudioManager.setBalance(el, targetBalance)
            AudioManager.setLoudnessNormalization(el, {
              enabled: fxStore.loudness.enabled,
              target: fxStore.loudness.target
            })
          } catch {
            // Audio element may not yet have an attached source
          }
        }
      }

      if (action === 'reset') {
        eqStore.enabled = false
        eqStore.currentPreset = 'Flat(原声)'
        eqStore.gains = new Array(10).fill(0)
        fxStore.resetEffects()
        syncLiveWebAudio()
        return {
          result: { reset: true },
          summary: '已将均衡器与所有 DSP 音效重置为原声直通'
        }
      }

      if (action === 'set') {
        const applied: string[] = []
        if (typeof args.eqPreset === 'string' && args.eqPreset.trim()) {
          const resolvedName = resolveFuzzyEqPreset(
            args.eqPreset,
            eqStore.presets.map((p) => p.name)
          )
          const found = resolvedName
            ? eqStore.presets.find((p) => p.name === resolvedName)
            : undefined
          if (found) {
            eqStore.enabled = args.eqEnabled !== false
            eqStore.currentPreset = found.name
            eqStore.gains = [...found.gains]
            applied.push(`EQ -> ${found.name}`)
          }
        } else if (typeof args.eqEnabled === 'boolean') {
          eqStore.enabled = args.eqEnabled
          applied.push(args.eqEnabled ? '开启均衡器' : '关闭均衡器')
        }

        if (Array.isArray(args.customGains) && args.customGains.length === 10) {
          eqStore.enabled = true
          const cleanGains = args.customGains.map((n) => Math.max(-12, Math.min(12, Number(n) || 0)))
          eqStore.gains = cleanGains
          if (typeof args.savePresetName === 'string' && args.savePresetName.trim()) {
            const pName = args.savePresetName.trim()
            const existingIdx = eqStore.presets.findIndex((p) => p.name === pName && p.originalGains !== undefined)
            if (existingIdx >= 0) {
              eqStore.presets[existingIdx].gains = [...cleanGains]
            } else {
              eqStore.presets.push({
                name: pName,
                gains: [...cleanGains],
                originalGains: [...cleanGains]
              })
            }
            eqStore.currentPreset = pName
            applied.push(`保存并启用自定义 EQ 预设「${pName}」`)
          } else {
            eqStore.currentPreset = 'Custom(自定义)'
            applied.push('自定义 10 段频响')
          }
        }

        if (typeof args.bassBoostGain === 'number') {
          const g = Math.max(-12, Math.min(12, args.bassBoostGain))
          fxStore.bassBoost = { enabled: g !== 0, gain: g }
          applied.push(g === 0 ? '关闭低音增强' : `低音增强 ${g > 0 ? '+' : ''}${g}dB`)
        }

        if (typeof args.surroundMode === 'string') {
          const m = args.surroundMode as 'off' | 'small' | 'medium' | 'large'
          ;(fxStore as any).surround = { enabled: m !== 'off', mode: m }
          applied.push(m === 'off' ? '关闭环绕声' : `空间环绕(${m})`)
        }

        if (typeof args.balance === 'number') {
          const b = Math.max(-1, Math.min(1, Number(args.balance.toFixed(2))))
          fxStore.balance = { enabled: true, value: b }
          applied.push(
            b === 0
              ? '声道平衡居中校准'
              : `声道平衡偏${b < 0 ? '左' : '右'} ${Math.round(Math.abs(b) * 100)}%`
          )
        }

        if (typeof args.loudnessMode === 'string') {
          if (args.loudnessMode === 'off') {
            fxStore.loudness = { enabled: false, target: 'standard' }
            applied.push('关闭响度均衡')
          } else {
            fxStore.loudness = {
              enabled: true,
              target: args.loudnessMode as 'gentle' | 'standard' | 'strong'
            }
            applied.push(`响度均衡(${args.loudnessMode})`)
          }
        }

        if (typeof args.seamlessAutoMix === 'boolean') {
          playCfg.setIsSeamlessTransition(args.seamlessAutoMix)
          applied.push(args.seamlessAutoMix ? '开启切歌无感混音' : '关闭切歌无感混音')
        }

        if (typeof args.automixMaxAnalyzeTime === 'number') {
          playCfg.setAutomixMaxAnalyzeTime(args.automixMaxAnalyzeTime)
          applied.push(`混音最大节拍分析时长 ${playCfg.getAutomixMaxAnalyzeTime}s`)
        }

        if (typeof args.pauseTransition === 'boolean') {
          playCfg.setIsPauseTransition(args.pauseTransition)
          applied.push(args.pauseTransition ? '开启暂停渐隐过渡' : '关闭暂停渐隐过渡')
        }

        syncLiveWebAudio()

        return {
          result: {
            equalizer: {
              enabled: eqStore.enabled,
              preset: eqStore.currentPreset,
              gains: eqStore.gains
            },
            effects: {
              bassBoost: fxStore.bassBoost,
              surround: fxStore.surround,
              loudness: fxStore.loudness,
              balance: fxStore.balance
            },
            seamlessAutoMix: playCfg.isSeamlessTransition,
            automixMaxAnalyzeTime: playCfg.getAutomixMaxAnalyzeTime,
            pauseTransition: playCfg.isPauseTransition
          },
          summary: applied.length ? `已实时调好音效：${applied.join(' · ')}` : '音效参数已同步'
        }
      }

      return {
        result: {
          equalizer: {
            enabled: eqStore.enabled,
            preset: eqStore.currentPreset,
            gains: eqStore.gains,
            availablePresets: eqStore.presets.map((p) => p.name)
          },
          effects: {
            bassBoost: fxStore.bassBoost,
            surround: fxStore.surround,
            loudness: fxStore.loudness,
            balance: fxStore.balance
          },
          seamlessAutoMix: playCfg.isSeamlessTransition,
          automixMaxAnalyzeTime: playCfg.getAutomixMaxAnalyzeTime,
          pauseTransition: playCfg.isPauseTransition
        },
        summary: `当前 EQ: ${eqStore.enabled ? eqStore.currentPreset : '未开启'} · 无感混音: ${playCfg.isSeamlessTransition ? '开启' : '关闭'}`
      }
    }

    case 'lyric_adjust_control': {
      const lyricExtras = useLyricExtrasStore()
      const playCfg = playSetting()
      const ipc = desktopBridge.electron?.ipcRenderer
      const cur = playStatus.player.songInfo
      const changes: string[] = []

      if (args.action === 'get') {
        const [desktopOpen, desktopLocked, desktopOption, desktopBounds, workAreas] =
          await Promise.all([
            ipc?.invoke?.('get-lyric-open-state').catch(() => false),
            ipc?.invoke?.('get-lyric-lock-state').catch(() => false),
            ipc?.invoke?.('get-desktop-lyric-option').catch(() => null),
            ipc?.invoke?.('get-window-bounds').catch(() => null),
            ipc?.invoke?.('get-all-work-area').catch(() => [])
          ])
        return {
          result: {
            currentSongOffsetMs: cur?.songmid != null ? lyricExtras.getOffset(cur.songmid) : 0,
            fullPlayLyric: {
              fontFamily: settingsStore.settings.lyricFontFamily || 'PingFangSC-Semibold',
              fontSize: settingsStore.settings.lyricFontSize || 36,
              fontRate: settingsStore.settings.FullPlayLyricFontRate || 1.0,
              fontWeight: settingsStore.settings.lyricFontWeight || 700,
              layoutMode: playCfg.layoutMode,
              showLeftPanel: playCfg.showLeftPanel,
              immersiveLyricColor: playCfg.isImmersiveLyricColor,
              blurLyric: playCfg.isBlurLyric,
              jumpLyric: playCfg.isJumpLyric,
              seekLyricStagger: playCfg.isSeekLyricStagger,
              useAppleMusicStyle: playCfg.useAmlLyricRenderer,
              showRomanization: playCfg.showLyricRomanization,
              filterLyricMeta: playCfg.isGrepLyricInfo,
              strictFilterLyricMeta: playCfg.strictGrep
            },
            desktopLyric: {
              open: Boolean(desktopOpen),
              locked: Boolean(desktopLocked),
              bounds: desktopBounds,
              screenWorkAreas: workAreas,
              style: desktopOption
            }
          },
          summary: `桌面歌词：${desktopOpen ? (desktopLocked ? '已开启并锁定' : '已开启') : '已关闭'} · 虚化：${playCfg.isBlurLyric ? '开' : '关'} · 跳动：${playCfg.isJumpLyric ? '开' : '关'}`
        }
      }

      if (typeof args.offsetMs === 'number') {
        if (!cur || cur.songmid == null) {
          throw new Error('当前没有正在播放的歌曲，无法调整单曲歌词时间轴偏移')
        }
        lyricExtras.setOffset(cur.songmid, args.offsetMs)
        changes.push(
          args.offsetMs === 0
            ? '重置当前单曲歌词时间轴偏移'
            : `歌词时间轴${args.offsetMs > 0 ? '提前' : '延后'} ${Math.abs(args.offsetMs)}ms`
        )
      }

      if (args.clearAllOffsets === true) {
        lyricExtras.clearAllOffsets()
        changes.push('已清空所有历史单曲歌词偏移缓存')
      }

      if (typeof args.openCopyOverlay === 'boolean') {
        if (args.openCopyOverlay) lyricExtras.openCopy()
        else lyricExtras.closeCopy()
        changes.push(args.openCopyOverlay ? '已打开全文歌词复制面板' : '已关闭歌词复制面板')
      }

      if (typeof args.showRomanization === 'boolean') {
        playCfg.setShowLyricRomanization(args.showRomanization)
        changes.push(args.showRomanization ? '开启歌词罗马音注音' : '关闭歌词罗马音注音')
      }

      if (typeof args.blurLyric === 'boolean') {
        playCfg.setIsBlurLyric(args.blurLyric)
        changes.push(args.blurLyric ? '开启未唱行背景虚化' : '关闭未唱行背景虚化')
      }

      if (typeof args.jumpLyric === 'boolean') {
        playCfg.setIsDumpLyric(args.jumpLyric)
        changes.push(args.jumpLyric ? '开启逐字跳动歌词动效' : '关闭逐字跳动歌词动效')
      }

      if (typeof args.immersiveLyricColor === 'boolean') {
        playCfg.setIsImmersiveLyricColor(args.immersiveLyricColor)
        changes.push(args.immersiveLyricColor ? '开启沉浸色歌词染色' : '关闭沉浸色歌词染色')
      }

      if (typeof args.seekLyricStagger === 'boolean') {
        playCfg.setIsSeekLyricStagger(args.seekLyricStagger)
        changes.push(args.seekLyricStagger ? '开启跳转逐行错开动效' : '关闭跳转逐行错开动效')
      }

      if (typeof args.useAppleMusicStyle === 'boolean') {
        playCfg.setUseAmlLyricRenderer(args.useAppleMusicStyle)
        changes.push(args.useAppleMusicStyle ? '启用 Apple Music 风格歌词渲染' : '切换经典歌词渲染')
      }

      if (typeof args.filterLyricMeta === 'boolean') {
        playCfg.setIsGrepLyricInfo(args.filterLyricMeta)
        changes.push(args.filterLyricMeta ? '开启过滤作词作曲元信息行(下一首生效)' : '关闭歌词元信息过滤')
      }

      if (typeof args.showLeftPanel === 'boolean') {
        playCfg.setShowLeftPanel(args.showLeftPanel)
        changes.push(args.showLeftPanel ? '显示播放页左侧封面区' : '隐藏左侧封面进入纯享全屏歌词')
      }

      if (args.layoutMode === 'cd' || args.layoutMode === 'cover') {
        playCfg.setLayoutMode(args.layoutMode)
        changes.push(`播放页样式切换为${args.layoutMode === 'cd' ? '经典黑胶唱片' : '沉浸现代方封'}`)
      }

      const fontPatch: Record<string, unknown> = {}
      if (typeof args.lyricFontSize === 'number') {
        const size = Math.max(18, Math.min(72, Math.round(args.lyricFontSize)))
        fontPatch.lyricFontSize = size
        fontPatch.FullPlayLyricFontRate = Number(Math.max(0.4, Math.min(2.0, size / 36)).toFixed(2))
        changes.push(`全屏歌词字号 -> ${size}（倍率 ${fontPatch.FullPlayLyricFontRate}x）`)
      }
      if (typeof args.lyricFontRate === 'number') {
        const rate = Number(Math.max(0.2, Math.min(2.0, args.lyricFontRate)).toFixed(2))
        fontPatch.FullPlayLyricFontRate = rate
        fontPatch.lyricFontSize = Math.round(rate * 36)
        changes.push(`全屏歌词字体倍率 -> ${rate}x`)
      }
      if (typeof args.lyricFontWeight === 'number') {
        const weight = Math.max(100, Math.min(900, Math.round(args.lyricFontWeight / 100) * 100))
        fontPatch.lyricFontWeight = weight
        changes.push(`歌词字重 -> ${weight}`)
      }
      if (typeof args.lyricFontFamily === 'string' && args.lyricFontFamily.trim()) {
        fontPatch.lyricFontFamily = args.lyricFontFamily.trim()
        ipc?.send?.('set-desktop-lyric-font', fontPatch.lyricFontFamily)
        changes.push(`歌词字体 -> ${fontPatch.lyricFontFamily}`)
      }
      if (Object.keys(fontPatch).length > 0) {
        settingsStore.updateSettings(fontPatch as any)
      }

      // Real Electron IPC for Desktop Floating Lyric Window (open / lock / style)
      if (typeof args.desktopLyric === 'boolean') {
        ipc?.send?.('change-desktop-lyric', args.desktopLyric)
        changes.push(args.desktopLyric ? '已开启桌面悬浮歌词窗' : '已关闭桌面悬浮歌词窗')
      }

      if (typeof args.desktopLyricLocked === 'boolean') {
        if (args.desktopLyricLocked && args.desktopLyric !== false) {
          const currentlyOpen = await ipc?.invoke?.('get-lyric-open-state').catch(() => false)
          if (!currentlyOpen) {
            ipc?.send?.('change-desktop-lyric', true)
            changes.push('已开启桌面悬浮歌词窗')
          }
        }
        ipc?.send?.('toogleDesktopLyricLock', args.desktopLyricLocked)
        changes.push(args.desktopLyricLocked ? '已锁定桌面歌词（开启鼠标穿透）' : '已解锁桌面歌词')
      }

      const hasDesktopStylePatch = [
        args.desktopLyricFontSize,
        args.desktopLyricColor,
        args.desktopLyricDoubleLine,
        args.desktopLyricShowYrc,
        args.desktopLyricShowTranslation,
        args.desktopLyricPosition,
        args.desktopLyricAnimation,
        args.desktopLyricAlwaysShowInfo,
        args.desktopLyricBackgroundMask
      ].some((v) => v !== undefined)

      if (hasDesktopStylePatch && ipc) {
        const currentOpt = (await ipc.invoke?.('get-desktop-lyric-option').catch(() => ({}))) || {}
        const nextOpt = { ...currentOpt }
        if (typeof args.desktopLyricFontSize === 'number') {
          nextOpt.fontSize = Math.max(12, Math.min(96, Math.round(args.desktopLyricFontSize)))
          changes.push(`桌面歌词字号 -> ${nextOpt.fontSize}px`)
        }
        if (typeof args.desktopLyricColor === 'string' && args.desktopLyricColor.trim()) {
          nextOpt.mainColor = args.desktopLyricColor.trim()
          changes.push(`桌面歌词主色 -> ${nextOpt.mainColor}`)
        }
        if (typeof args.desktopLyricDoubleLine === 'boolean') {
          nextOpt.isDoubleLine = args.desktopLyricDoubleLine
          changes.push(args.desktopLyricDoubleLine ? '桌面歌词切换双行显示' : '桌面歌词切换单行显示')
        }
        if (typeof args.desktopLyricShowYrc === 'boolean') {
          nextOpt.showYrc = args.desktopLyricShowYrc
          changes.push(args.desktopLyricShowYrc ? '开启桌面逐字歌词' : '关闭桌面逐字歌词')
        }
        if (typeof args.desktopLyricShowTranslation === 'boolean') {
          nextOpt.showTran = args.desktopLyricShowTranslation
          changes.push(args.desktopLyricShowTranslation ? '开启桌面歌词翻译' : '关闭桌面歌词翻译')
        }
        if (typeof args.desktopLyricPosition === 'string') {
          nextOpt.position = args.desktopLyricPosition
          changes.push(`桌面歌词对齐 -> ${args.desktopLyricPosition}`)
        }
        if (typeof args.desktopLyricAnimation === 'boolean') {
          nextOpt.animation = args.desktopLyricAnimation
          changes.push(args.desktopLyricAnimation ? '开启桌面歌词过渡动画' : '关闭桌面歌词过渡动画')
        }
        if (typeof args.desktopLyricAlwaysShowInfo === 'boolean') {
          nextOpt.alwaysShowPlayInfo = args.desktopLyricAlwaysShowInfo
          changes.push(args.desktopLyricAlwaysShowInfo ? '常驻显示桌面歌词歌名歌手' : '自动隐藏桌面歌词歌名')
        }
        if (typeof args.desktopLyricBackgroundMask === 'boolean') {
          nextOpt.textBackgroundMask = args.desktopLyricBackgroundMask
          changes.push(args.desktopLyricBackgroundMask ? '开启桌面歌词底色遮罩' : '关闭桌面歌词底色遮罩')
        }
        ipc.send?.('set-desktop-lyric-option', nextOpt, true)
      }

      const hasDesktopBoundsPatch = [
        args.desktopLyricScreenAnchor,
        args.desktopLyricX,
        args.desktopLyricY,
        args.desktopLyricWidth,
        args.desktopLyricHeight
      ].some((v) => v !== undefined)

      if (hasDesktopBoundsPatch && ipc) {
        if (args.desktopLyric !== false) {
          const isOpenNow = await ipc.invoke?.('get-lyric-open-state').catch(() => false)
          if (!isOpenNow) {
            ipc.send?.('change-desktop-lyric', true)
            changes.push('已开启桌面悬浮歌词窗')
          }
        }
        const [curBounds, curOpt, workAreasRaw] = await Promise.all([
          ipc.invoke?.('get-window-bounds').catch(() => null),
          ipc.invoke?.('get-desktop-lyric-option').catch(() => ({})),
          ipc.invoke?.('get-all-work-area').catch(() => [])
        ])
        const workAreas: Array<{ x: number; y: number; width: number; height: number }> =
          Array.isArray(workAreasRaw) && workAreasRaw.length > 0
            ? workAreasRaw
            : [{ x: 0, y: 0, width: window.screen.availWidth || 1920, height: window.screen.availHeight || 1080 }]

        const baseW = Number(curBounds?.width || curOpt?.width || 800)
        const baseH = Number(curBounds?.height || curOpt?.height || 180)
        const baseX = Number(curBounds?.x ?? curOpt?.x ?? workAreas[0].x + 100)
        const baseY = Number(curBounds?.y ?? curOpt?.y ?? workAreas[0].y + 100)

        const centerX = baseX + baseW / 2
        const centerY = baseY + baseH / 2
        const area =
          workAreas.find(
            (a) =>
              centerX >= a.x &&
              centerX <= a.x + a.width &&
              centerY >= a.y &&
              centerY <= a.y + a.height
          ) || workAreas[0]

        const nextW =
          typeof args.desktopLyricWidth === 'number'
            ? Math.max(440, Math.min(1600, Math.round(args.desktopLyricWidth)))
            : baseW
        const nextH =
          typeof args.desktopLyricHeight === 'number'
            ? Math.max(120, Math.min(300, Math.round(args.desktopLyricHeight)))
            : baseH

        let nextX = baseX
        let nextY = baseY
        const margin = 24
        const anchor = typeof args.desktopLyricScreenAnchor === 'string' ? args.desktopLyricScreenAnchor : ''
        const anchorLabels: Record<string, string> = {
          'top-left': '屏幕左上角',
          'top-center': '屏幕顶部居中',
          'top-right': '屏幕右上角',
          center: '屏幕正中央',
          'bottom-left': '屏幕左下角',
          'bottom-center': '屏幕底部居中',
          'bottom-right': '屏幕右下角'
        }
        if (anchor && anchorLabels[anchor]) {
          if (anchor.endsWith('left')) nextX = area.x + margin
          else if (anchor.endsWith('right')) nextX = area.x + area.width - nextW - margin
          else nextX = Math.round(area.x + (area.width - nextW) / 2)

          if (anchor.startsWith('top')) nextY = area.y + margin
          else if (anchor.startsWith('bottom')) nextY = area.y + area.height - nextH - margin
          else nextY = Math.round(area.y + (area.height - nextH) / 2)

          changes.push(`桌面歌词窗口已移至${anchorLabels[anchor]}`)
        }
        if (typeof args.desktopLyricX === 'number') {
          nextX = Math.round(args.desktopLyricX)
        }
        if (typeof args.desktopLyricY === 'number') {
          nextY = Math.round(args.desktopLyricY)
        }
        if (!anchor && (typeof args.desktopLyricX === 'number' || typeof args.desktopLyricY === 'number')) {
          changes.push(`桌面歌词坐标 -> (${nextX}, ${nextY})`)
        }
        if (typeof args.desktopLyricWidth === 'number' || typeof args.desktopLyricHeight === 'number') {
          changes.push(`桌面歌词尺寸 -> ${nextW}×${nextH}`)
        }

        ipc.send?.('move-window', nextX, nextY, nextW, nextH)
      }

      const [desktopOpenAfter, desktopLockedAfter, desktopBoundsAfter] = await Promise.all([
        ipc?.invoke?.('get-lyric-open-state').catch(() => false),
        ipc?.invoke?.('get-lyric-lock-state').catch(() => false),
        ipc?.invoke?.('get-window-bounds').catch(() => null)
      ])

      return {
        result: {
          changes,
          desktopLyricOpen: Boolean(desktopOpenAfter),
          desktopLyricLocked: Boolean(desktopLockedAfter),
          desktopLyricBounds: desktopBoundsAfter
        },
        summary: changes.length ? `已更新歌词与播放视图：${changes.join('、')}` : '歌词设置未变更'
      }
    }

    case 'audio_device_and_dlna': {
      const outStore = useAudioOutputStore()
      const dlnaStore = useDlnaStore()
      const action = String(args.action || 'list')

      if (action === 'scanDlna') {
        await dlnaStore.startSearch()
        return {
          result: { dlnaDevices: dlnaStore.devices },
          summary: `局域网扫描完成，发现 ${dlnaStore.devices.length} 台 DLNA 投屏设备`
        }
      }

      if (action === 'castDlna') {
        const target = String(args.deviceId || '').toLowerCase()
        if (!dlnaStore.devices.length) await dlnaStore.startSearch()
        const dev = dlnaStore.devices.find(
          (d: any) =>
            d.location === args.deviceId || String(d.name || '').toLowerCase().includes(target)
        )
        if (!dev) throw new Error('未在局域网找到目标 DLNA 设备，请先扫描确认设备在线')
        await (dlnaStore as any).selectDevice?.(dev) ?? (dlnaStore as any).select?.(dev)
        return { result: { castingTo: dev.name }, summary: `已开始向「${dev.name}」DLNA 投屏播放` }
      }

      if (action === 'disconnectDlna') {
        if (dlnaStore.currentDevice) {
          await (dlnaStore as any).disconnect?.(dlnaStore.currentDevice.location)
        }
        return { result: { disconnected: true }, summary: '已断开 DLNA 投屏并切回本机播放' }
      }

      if (action === 'toggleAB') {
        ;(outStore as any).toggleAB?.()
        return {
          result: { activeChannel: outStore.activeABChannel, currentDevice: outStore.currentDeviceId },
          summary: `已切换至音频输出通道 ${outStore.activeABChannel}`
        }
      }

      if (action === 'playTestSound') {
        outStore.playTestSound(outStore.currentDeviceId)
        return {
          result: { testedDevice: outStore.currentDeviceLabel },
          summary: `已在「${outStore.currentDeviceLabel}」播放声道测试提示音`
        }
      }

      if (action === 'selectLocal') {
        await outStore.scanDevices()
        const target = String(args.deviceId || '')
        const matched = outStore.devices.find(
          (d) => d.deviceId === target || d.label.toLowerCase().includes(target.toLowerCase())
        )
        if (!matched) throw new Error(`未找到本机音频设备: ${target}`)
        await outStore.setDevice(matched.deviceId)
        return {
          result: { selected: matched.label },
          summary: `已切换音频输出设备至「${matched.label}」`
        }
      }

      await outStore.scanDevices()
      return {
        result: {
          currentLocalDeviceId: outStore.currentDeviceId,
          localDevices: outStore.devices.map((d) => ({ id: d.deviceId, name: d.label })),
          currentDlna: dlnaStore.currentDevice,
          dlnaDevices: dlnaStore.devices
        },
        summary: `发现 ${outStore.devices.length} 个本机输出设备、${dlnaStore.devices.length} 台 DLNA 设备`
      }
    }

    case 'karaoke_manage': {
      if (args.action === 'download' && args.packId) {
        const res = await desktopBridge.api.karaoke.download(args.packId as any)
        return { result: res, summary: `已开始下载卡拉OK伴奏分离模型 ${args.packId}` }
      }
      if (args.action === 'remove' && args.packId) {
        const res = await desktopBridge.api.karaoke.remove(args.packId as any)
        return { result: res, summary: `已删除卡拉OK伴奏分离模型 ${args.packId}` }
      }
      const status = await desktopBridge.api.karaoke.status()
      return { result: status }
    }

    case 'local_rescan': {
      const dirs = await desktopBridge.api.localMusic.getDirs()
      await desktopBridge.api.localMusic.scan(Array.isArray(dirs) ? dirs : [])
      return { result: { scanned: true, dirs }, summary: '已重新扫描本地音乐目录' }
    }

    case 'local_music_manage': {
      const action = String(args.action || 'getDirs')
      const localApi = desktopBridge.api.localMusic
      if (action === 'getDirs') {
        const dirs = await localApi.getDirs()
        const list = await localApi.getList().catch(() => [])
        return {
          result: {
            directories: dirs,
            totalIndexedTracks: Array.isArray(list) ? list.length : 0
          },
          summary: `当前监控 ${Array.isArray(dirs) ? dirs.length : 0} 个本地音乐目录`
        }
      }
      if (action === 'selectAndAddDirs') {
        const picked = await localApi.selectDirs()
        const added = Array.isArray(picked) ? picked : []
        if (!added.length) {
          return { result: { cancelled: true }, summary: '未选择新的本地音乐文件夹' }
        }
        const existing = await localApi.getDirs()
        const merged = [...new Set([...(Array.isArray(existing) ? existing : []), ...added])]
        await localApi.setDirs(merged)
        const scanned = await localApi.scan(merged)
        return {
          result: { addedDirs: added, allDirs: merged, totalTracks: scanned.length },
          summary: `已添加 ${added.length} 个本地文件夹并扫描到 ${scanned.length} 首本地音乐`
        }
      }
      if (action === 'removeDir') {
        const dirToRemove = String(args.directory || '').trim()
        if (!dirToRemove) throw new Error('请指定要移除的本地目录路径 directory')
        const existing = await localApi.getDirs()
        const nextDirs = (Array.isArray(existing) ? existing : []).filter((d: string) => d !== dirToRemove)
        await localApi.setDirs(nextDirs)
        const scanned = await localApi.scan(nextDirs)
        return {
          result: { removedDir: dirToRemove, allDirs: nextDirs, totalTracks: scanned.length },
          summary: `已移除本地音乐监控目录：${dirToRemove}`
        }
      }
      if (action === 'rescan') {
        const dirs = await localApi.getDirs()
        const scanned = await localApi.scan(Array.isArray(dirs) ? dirs : [])
        return {
          result: { dirs, totalTracks: scanned.length },
          summary: `已完成本地音乐重扫，共索引 ${scanned.length} 首音频文件`
        }
      }
      if (action === 'batchMatch') {
        let songmids = Array.isArray(args.songmids) ? args.songmids.map(String) : []
        if (!songmids.length) {
          const list = await localApi.getList().catch(() => [])
          songmids = (Array.isArray(list) ? list : [])
            .filter((s: any) => !s.hasCover || !s.lrc)
            .slice(0, 60)
            .map((s: any) => String(s.songmid))
        }
        if (!songmids.length) {
          return { result: { matched: 0 }, summary: '本地曲库所有歌曲均已有封面与歌词，无需匹配' }
        }
        const res = await localApi.batchMatch(songmids)
        return {
          result: { requested: songmids.length, detail: res },
          summary: `已对 ${songmids.length} 首本地歌曲发起在线歌词与封面自动匹配`
        }
      }
      if (action === 'readTags') {
        const songmid = String(args.songmid || '').trim()
        if (!songmid) throw new Error('读取本地音频标签请提供 songmid')
        const tags = await localApi.getTags(songmid, Boolean(args.includeLyrics))
        return {
          result: tags,
          summary: tags ? `已读取本地文件标签信息` : '未找到对应本地音频文件的标签'
        }
      }
      if (action === 'writeTags') {
        const filePath = String(args.filePath || '').trim()
        if (!filePath) throw new Error('写入本地音频标签缺少 filePath')
        const songInfo = {
          name: args.title ? String(args.title) : undefined,
          singer: args.artist ? String(args.artist) : undefined,
          albumName: args.album ? String(args.album) : undefined
        }
        const res = await localApi.writeTags(filePath, songInfo, {
          basicInfo: true,
          cover: false,
          lyrics: false
        })
        return {
          result: res,
          summary: `已更新本地音频文件元数据标签（${filePath}）`
        }
      }
      throw new Error(`未知的本地音乐管理指令: ${action}`)
    }

    // ==================== Navigation, Window Controls & Full Settings ====================
    case 'app_navigate': {
      const target = String(args.target || '/home/find')
      if (target === 'full-player' || target === 'close-full-player') {
        const wantOpen =
          target === 'close-full-player'
            ? false
            : args.fullPlayAction === 'close'
              ? false
              : args.fullPlayAction === 'toggle'
                ? !ltStore.fullPlayVisible
                : true
        if (wantOpen) {
          const cur = playStatus.player.songInfo
          if (!cur || cur.songmid == null) {
            throw new Error('当前播放器尚未加载任何歌曲，请先播放一首歌再展开全屏歌词播放页')
          }
          if (!router.currentRoute.value.path.startsWith('/home')) {
            await router.push('/home/find')
            await nextTick()
          }
        }
        window.dispatchEvent(
          new CustomEvent('global-music-control', {
            detail: { name: 'setFullPlay', open: wantOpen }
          })
        )
        return {
          result: { fullPlayOpen: wantOpen },
          summary: wantOpen ? '已展开全屏沉浸歌词播放页' : '已收起全屏歌词播放页'
        }
      }
      if (target === '/home/search') {
        const kw = String(args.searchKeyword || '').trim()
        if (kw) {
          const searchStore = useSearchStore()
          searchStore.setValue(kw)
          searchStore.submit(kw)
          searchStore.addHistory(kw)
        }
        await router.push('/home/search')
        return {
          result: { path: '/home/search', keyword: kw },
          summary: kw ? `已打开「${kw}」在线搜索结果页` : '已打开搜索页'
        }
      }
      if (target === 'playlist-detail') {
        const rawPid = String(args.playlistId || '')
        if (!rawPid) throw new Error('打开歌单详情需要提供 playlistId 或歌单名称')
        const resolvedPl = await resolveLocalPlaylist(rawPid)
        const playlistId = resolvedPl.id
        const info = resolvedPl.info
        await router.push({
          name: 'list',
          params: { id: playlistId },
          query: {
            title: info?.name || '歌单',
            source: info?.source || 'local',
            type: 'local'
          }
        })
        return {
          result: { target, playlistId, name: info?.name },
          summary: `已打开歌单「${info?.name || playlistId}」`
        }
      }
      if (target === '/settings') {
        const rawCat = args.settingsCategory ? String(args.settingsCategory) : undefined
        const category = normalizeSettingsCategory(rawCat) ?? rawCat
        if (ltStore.fullPlayVisible) {
          ltStore.requestCloseFullPlay()
        }
        await router.push({
          path: '/settings',
          query: category ? { category } : {}
        })
        return {
          result: { path: '/settings', category },
          summary: category ? `已打开设置中心 · ${category}` : '已打开设置中心'
        }
      }
      if (ltStore.fullPlayVisible && target.startsWith('/home/')) {
        ltStore.requestCloseFullPlay()
      }
      await router.push(target)
      return { result: { path: target }, summary: `已切换至页面 ${target}` }
    }

    case 'app_window_control': {
      const action = String(args.action || '')
      if (action === 'fullPlayOpen' || action === 'fullPlayClose') {
        const wantOpen = action === 'fullPlayOpen'
        if (wantOpen) {
          const cur = playStatus.player.songInfo
          if (!cur || cur.songmid == null) {
            throw new Error('当前播放器尚未加载任何歌曲，请先播放一首歌再展开全屏歌词页')
          }
          if (!router.currentRoute.value.path.startsWith('/home')) {
            await router.push('/home/find')
            await nextTick()
          }
        }
        window.dispatchEvent(
          new CustomEvent('global-music-control', {
            detail: { name: 'setFullPlay', open: wantOpen }
          })
        )
        return {
          result: { fullPlayOpen: wantOpen },
          summary: wantOpen ? '已展开全屏歌词播放页' : '已收起全屏歌词播放页'
        }
      }
      if (action === 'windowFullscreen') {
        desktopBridge.api.toggleFullscreen()
        return { result: { toggledWindowFullscreen: true }, summary: '已切换软件窗口系统级全屏模式' }
      }
      if (action === 'miniModeOn' || action === 'miniModeOff') {
        const mini = action === 'miniModeOn'
        desktopBridge.api.setMiniMode(mini)
        return { result: { miniMode: mini }, summary: mini ? '已进入迷你播放器窗口模式' : '已恢复标准主窗口尺寸' }
      }
      if (action === 'minimize') {
        desktopBridge.api.minimize()
        return { result: { minimized: true }, summary: '已最小化主窗口' }
      }
      if (action === 'maximize') {
        desktopBridge.api.maximize()
        return { result: { maximized: true }, summary: '已切换主窗口最大化状态' }
      }
      if (action === 'preventDisplaySleepOn') {
        const res = await (desktopBridge.api as any).powerSaveBlocker?.start?.()
        return { result: res ?? { blockingSleep: true }, summary: '已开启听歌防系统息屏保护' }
      }
      if (action === 'preventDisplaySleepOff') {
        const res = await (desktopBridge.api as any).powerSaveBlocker?.stop?.()
        return { result: res ?? { blockingSleep: false }, summary: '已关闭防系统息屏保护' }
      }
      if (action === 'checkForUpdates') {
        const res = await desktopBridge.api.autoUpdater.checkForUpdates()
        return { result: res ?? { checked: true }, summary: '已触发检查澜音新版本更新' }
      }
      if (action === 'openLogsDir') {
        const res = await desktopBridge.api.openLogsDirectory()
        return {
          result: res,
          summary: res?.path ? `已在资源管理器中打开应用日志目录：${res.path}` : '已打开应用运行日志目录'
        }
      }
      throw new Error(`未知的窗口/系统控制指令: ${action}`)
    }

    case 'app_get_settings': {
      const s = settingsStore.settings
      const playCfg = playSetting()
      const ipc = desktopBridge.electron?.ipcRenderer
      const [desktopOpen, desktopLocked, desktopOption, dirs, cachePolicy, trustCa, maxConcurrent] =
        await Promise.all([
          ipc?.invoke?.('get-lyric-open-state').catch(() => false),
          ipc?.invoke?.('get-lyric-lock-state').catch(() => false),
          ipc?.invoke?.('get-desktop-lyric-option').catch(() => null),
          desktopBridge.api.directorySettings.getDirectories().catch(() => s.directories || null),
          desktopBridge.api.musicCache.getPolicy().catch(() => null),
          desktopBridge.api.settings.getTrustSystemCertificates?.().catch(() => null),
          desktopBridge.api.download.getMaxConcurrent().catch(() => undefined)
        ])

      return {
        result: {
          appearance: {
            theme: s.theme || 'default',
            isDarkMode: Boolean(s.isDarkMode),
            followSystemTheme: Boolean(s.followSystemTheme),
            topBarStyle: userStore.userInfo.topBarStyle ? 'traffic-light' : 'windows',
            showFloatBall: Boolean(s.showFloatBall),
            springFestivalDisabled: Boolean(s.springFestivalDisabled),
            globalBackground: s.globalBackground
          },
          system: {
            closeToTray: Boolean(s.closeToTray),
            routePreloadEnabled: s.routePreloadEnabled !== false,
            smtcHiresCover: Boolean(playCfg.smtcHiresCover),
            macStatusBarLyricEnabled: Boolean(s.macStatusBarLyricEnabled)
          },
          playbackVisuals: {
            layoutMode: playCfg.layoutMode,
            showLeftPanel: playCfg.showLeftPanel,
            autoHideBottom: playCfg.autoHideBottom,
            bgPlaying: playCfg.bgPlaying,
            backgroundRenderer: playCfg.getBackgroundRenderer,
            isBackgroundBeat: playCfg.isBackgroundBeat,
            isAudioVisualizer: playCfg.isAudioVisualizer,
            isImmersiveLyricColor: playCfg.isImmersiveLyricColor,
            isJumpLyric: playCfg.isJumpLyric,
            isBlurLyric: playCfg.isBlurLyric,
            isSeekLyricStagger: playCfg.isSeekLyricStagger,
            useAmlLyricRenderer: playCfg.useAmlLyricRenderer,
            showLyricRomanization: playCfg.showLyricRomanization,
            isGrepLyricInfo: playCfg.isGrepLyricInfo,
            strictGrep: playCfg.strictGrep,
            isPauseTransition: playCfg.isPauseTransition,
            isSeamlessTransition: playCfg.isSeamlessTransition,
            automixMaxAnalyzeTime: playCfg.getAutomixMaxAnalyzeTime
          },
          lyrics: {
            lyricFontFamily: s.lyricFontFamily || 'PingFangSC-Semibold',
            lyricFontSize: s.lyricFontSize || 36,
            lyricFontRate: s.FullPlayLyricFontRate || 1.0,
            lyricFontWeight: s.lyricFontWeight || 700,
            desktopLyricOpen: Boolean(desktopOpen),
            desktopLyricLocked: Boolean(desktopLocked),
            desktopLyricStyle: desktopOption
          },
          musicSourcePreferences: {
            activeSource: userStore.userInfo.selectSources || '',
            defaultQuality: userStore.userInfo.selectQuality || '',
            sourceQualityMap: userStore.userInfo.sourceQualityMap || {},
            playbackFallback: fallbackPreferences(s.playbackFallback)
          },
          storageAndDownload: {
            autoCacheMusic: Boolean(s.autoCacheMusic),
            filenameTemplate: s.filenameTemplate || '%t - %s',
            tagWriteOptions: s.tagWriteOptions,
            directories: dirs,
            cachePolicy,
            maxConcurrentDownloads: maxConcurrent
          },
          trustSystemCertificates: trustCa
        }
      }
    }

    case 'app_update_settings': {
      const patch: Record<string, unknown> = {}
      const changes: string[] = []
      const playCfg = playSetting()
      const ipc = desktopBridge.electron?.ipcRenderer

      // 1. Appearance & Window Titlebar
      if (typeof args.theme === 'string') {
        const normalizedTheme = args.theme === 'green' ? 'default' : args.theme
        patch.theme = normalizedTheme
        changes.push(`主题色 -> ${normalizedTheme}`)
      }
      if (typeof args.isDarkMode === 'boolean') {
        patch.isDarkMode = args.isDarkMode
        if (args.followSystemTheme === undefined) {
          patch.followSystemTheme = false
        }
        changes.push(args.isDarkMode ? '开启暗黑模式' : '切换亮色模式')
      }
      if (typeof args.followSystemTheme === 'boolean') {
        patch.followSystemTheme = args.followSystemTheme
        changes.push(args.followSystemTheme ? '开启跟随系统亮暗' : '关闭跟随系统亮暗')
      }
      if (args.topBarStyle === 'windows' || args.topBarStyle === 'traffic-light') {
        userStore.userInfo.topBarStyle = args.topBarStyle === 'traffic-light'
        changes.push(`标题栏风格 -> ${args.topBarStyle === 'traffic-light' ? '红绿灯风格' : 'Windows 风格'}`)
      }
      if (typeof args.showFloatBall === 'boolean') {
        patch.showFloatBall = args.showFloatBall
        changes.push(args.showFloatBall ? '显示桌面悬浮球' : '隐藏桌面悬浮球')
      }
      if (typeof args.springFestivalDisabled === 'boolean') {
        patch.springFestivalDisabled = args.springFestivalDisabled
        changes.push(args.springFestivalDisabled ? '关闭春节限定主题特效' : '开启春节限定主题特效')
      }

      // 2. System & Integration (SMTC Hi-Res Cover, Route Preload, Tray, macOS Menu Bar Lyric)
      if (typeof args.smtcHiresCover === 'boolean') {
        playCfg.setSmtcHiresCover(args.smtcHiresCover)
        changes.push(
          args.smtcHiresCover ? '开启系统媒体控件(SMTC)高清封面' : '关闭系统媒体控件(SMTC)高清封面'
        )
      }
      if (typeof args.routePreloadEnabled === 'boolean') {
        patch.routePreloadEnabled = args.routePreloadEnabled
        changes.push(args.routePreloadEnabled ? '开启空闲页面预加载' : '关闭页面预加载')
      }
      if (typeof args.closeToTray === 'boolean') {
        patch.closeToTray = args.closeToTray
        patch.hasConfiguredCloseBehavior = true
        changes.push(args.closeToTray ? '关闭窗口时最小化到托盘' : '关闭窗口时直接退出应用')
      }
      if (typeof args.macStatusBarLyricEnabled === 'boolean') {
        patch.macStatusBarLyricEnabled = args.macStatusBarLyricEnabled
        ipc?.send?.('set-mac-status-bar-lyric-enabled', args.macStatusBarLyricEnabled)
        changes.push(args.macStatusBarLyricEnabled ? '开启 macOS 状态栏歌词' : '关闭 macOS 状态栏歌词')
      }

      // 3. Global Custom Background (Image/Video/Frosted Sidebar)
      if (args.globalBackground && typeof args.globalBackground === 'object') {
        const bgIn = args.globalBackground as Record<string, any>
        const currentBg = {
          enable: false,
          type: 'none' as 'image' | 'video' | 'none',
          url: '',
          opacity: 0.5,
          blur: 10,
          sidebarBlur: 10,
          sidebarOpacity: 0.2,
          sidebarColor: '',
          brightness: 0.8,
          ...(settingsStore.settings.globalBackground || {})
        }
        if (typeof bgIn.enable === 'boolean') {
          currentBg.enable = bgIn.enable
          changes.push(bgIn.enable ? '开启全局自定义背景' : '关闭全局自定义背景')
        }
        if (bgIn.pickLocalFile === true && ipc) {
          const picked = await ipc.invoke('dialog:openFile', {
            properties: ['openFile'],
            filters: [
              {
                name: 'Media Files',
                extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'webm', 'ogg']
              }
            ]
          })
          if (Array.isArray(picked) && picked.length > 0) {
            const p = String(picked[0])
            const ext = p.split('.').pop()?.toLowerCase() || ''
            const isVideo = ['mp4', 'webm', 'ogg'].includes(ext)
            const normalizedPath = p.replace(/\\/g, '/')
            const prefix = normalizedPath.startsWith('//')
              ? 'file:'
              : normalizedPath.startsWith('/')
                ? 'file://'
                : 'file:///'
            currentBg.type = isVideo ? 'video' : 'image'
            currentBg.url = `${prefix}${encodeURI(normalizedPath).replace(/[?#]/g, encodeURIComponent)}`
            currentBg.enable = true
            changes.push(`已选择全局背景文件 (${isVideo ? '视频' : '图片'})`)
          }
        } else if (typeof bgIn.filePath === 'string' && bgIn.filePath.trim()) {
          const rawP = bgIn.filePath.trim()
          const ext = rawP.split('.').pop()?.toLowerCase() || ''
          const isVideo = ['mp4', 'webm', 'ogg'].includes(ext)
          const normalizedPath = rawP.replace(/\\/g, '/')
          const url = normalizedPath.startsWith('file:')
            ? normalizedPath
            : `${normalizedPath.startsWith('/') ? 'file://' : 'file:///'}${encodeURI(normalizedPath)}`
          currentBg.type = isVideo ? 'video' : 'image'
          currentBg.url = url
          if (bgIn.enable !== false) currentBg.enable = true
          changes.push('已更新全局背景媒体路径')
        }
        if (typeof bgIn.opacity === 'number') {
          currentBg.opacity = Math.max(0, Math.min(1, bgIn.opacity))
          changes.push(`全局背景不透明度 -> ${Math.round(currentBg.opacity * 100)}%`)
        }
        if (typeof bgIn.blur === 'number') {
          currentBg.blur = Math.max(0, Math.min(50, Math.round(bgIn.blur)))
          changes.push(`全局背景模糊度 -> ${currentBg.blur}px`)
        }
        if (typeof bgIn.brightness === 'number') {
          currentBg.brightness = Math.max(0, Math.min(2, bgIn.brightness))
          changes.push(`全局背景亮度 -> ${Math.round(currentBg.brightness * 100)}%`)
        }
        if (typeof bgIn.sidebarBlur === 'number') {
          currentBg.sidebarBlur = Math.max(0, Math.min(50, Math.round(bgIn.sidebarBlur)))
          changes.push(`左侧栏毛玻璃模糊度 -> ${currentBg.sidebarBlur}px`)
        }
        if (typeof bgIn.sidebarOpacity === 'number') {
          currentBg.sidebarOpacity = Math.max(0, Math.min(1, bgIn.sidebarOpacity))
          changes.push(`左侧栏底色不透明度 -> ${Math.round(currentBg.sidebarOpacity * 100)}%`)
        }
        if (typeof bgIn.sidebarColor === 'string') {
          currentBg.sidebarColor = bgIn.sidebarColor.trim()
          changes.push(currentBg.sidebarColor ? `左侧栏颜色 -> ${currentBg.sidebarColor}` : '左侧栏颜色恢复跟随主题')
        }
        patch.globalBackground = currentBg
      }

      // 4. FullPlay Visuals & Animations
      if (typeof args.bgPlaying === 'boolean') {
        playCfg.setBgPlaying(args.bgPlaying)
        changes.push(args.bgPlaying ? '开启播放页流光动态背景' : '关闭播放页动态背景')
      }
      if (
        args.backgroundRenderer === 'pixi' ||
        args.backgroundRenderer === 'mesh' ||
        args.backgroundRenderer === 'isolation' ||
        args.backgroundRenderer === 'titanium'
      ) {
        playCfg.setBackgroundRenderer(args.backgroundRenderer)
        changes.push(`播放页背景渲染引擎 -> ${args.backgroundRenderer}`)
      }
      if (typeof args.isBackgroundBeat === 'boolean') {
        playCfg.setIsBackgroundBeat(args.isBackgroundBeat)
        changes.push(args.isBackgroundBeat ? '开启背景随低频鼓点律动' : '关闭背景鼓点律动')
      }
      if (typeof args.isAudioVisualizer === 'boolean') {
        playCfg.setIsAudioVisualizer(args.isAudioVisualizer)
        changes.push(args.isAudioVisualizer ? '开启播放页音频频谱可视化' : '关闭音频频谱可视化')
      }
      if (typeof args.autoHideBottom === 'boolean') {
        playCfg.setAutoHideBottom(args.autoHideBottom)
        changes.push(args.autoHideBottom ? '开启全屏闲置自动隐藏底栏' : '关闭自动隐藏底栏')
      }
      if (typeof args.showLeftPanel === 'boolean') {
        playCfg.setShowLeftPanel(args.showLeftPanel)
        changes.push(args.showLeftPanel ? '显示全屏左侧封面区' : '隐藏全屏左侧封面区')
      }
      if (args.layoutMode === 'cd' || args.layoutMode === 'cover') {
        playCfg.setLayoutMode(args.layoutMode)
        changes.push(`播放页样式 -> ${args.layoutMode === 'cd' ? '经典黑胶' : '沉浸方封'}`)
      }
      if (typeof args.lyricFontSize === 'number') {
        const sz = Math.max(18, Math.min(72, Math.round(args.lyricFontSize)))
        patch.lyricFontSize = sz
        patch.FullPlayLyricFontRate = Number(Math.max(0.4, Math.min(2.0, sz / 36)).toFixed(2))
        changes.push(`全屏歌词字号 -> ${sz}px`)
      }

      // 5. Storage, Cache & Download Tag Write Options
      if (typeof args.autoCacheMusic === 'boolean') {
        patch.autoCacheMusic = args.autoCacheMusic
        changes.push(args.autoCacheMusic ? '开启播放自动缓存' : '关闭播放自动缓存')
      }
      if (typeof args.filenameTemplate === 'string' && args.filenameTemplate.trim()) {
        patch.filenameTemplate = args.filenameTemplate.trim()
        changes.push(`下载命名模板 -> ${patch.filenameTemplate}`)
      }
      if (args.tagWriteOptions && typeof args.tagWriteOptions === 'object') {
        const tIn = args.tagWriteOptions as Record<string, any>
        const curTags = {
          basicInfo: true,
          cover: true,
          lyrics: true,
          downloadLyrics: false,
          lyricFormat: 'enhanced-lrc' as any,
          lyricExtensionMode: 'auto' as 'auto' | 'custom',
          lyricExtension: 'lrc',
          ...(settingsStore.settings.tagWriteOptions || {})
        }
        if (typeof tIn.basicInfo === 'boolean') {
          curTags.basicInfo = tIn.basicInfo
          changes.push(tIn.basicInfo ? '开启下载写入基础标签' : '关闭下载写入基础标签')
        }
        if (typeof tIn.cover === 'boolean') {
          curTags.cover = tIn.cover
          changes.push(tIn.cover ? '开启下载内嵌封面' : '关闭下载内嵌封面')
        }
        if (typeof tIn.lyrics === 'boolean') {
          curTags.lyrics = tIn.lyrics
          changes.push(tIn.lyrics ? '开启下载内嵌歌词' : '关闭下载内嵌歌词')
        }
        if (typeof tIn.downloadLyrics === 'boolean') {
          curTags.downloadLyrics = tIn.downloadLyrics
          changes.push(tIn.downloadLyrics ? '开启单独下载同名外置歌词文件' : '关闭单独下载外置歌词文件')
        }
        if (typeof tIn.lyricFormat === 'string') {
          const fmt = normalizeLyricFormat(tIn.lyricFormat)
          if (fmt) {
            curTags.lyricFormat = fmt
            changes.push(`下载歌词导出格式 -> ${fmt}`)
          }
        }
        if (tIn.lyricExtensionMode === 'auto' || tIn.lyricExtensionMode === 'custom') {
          curTags.lyricExtensionMode = tIn.lyricExtensionMode
        }
        if (typeof tIn.lyricExtension === 'string' && tIn.lyricExtension.trim()) {
          curTags.lyricExtension = tIn.lyricExtension.trim().replace(/^\./, '')
          curTags.lyricExtensionMode = 'custom'
          changes.push(`外置歌词文件后缀 -> .${curTags.lyricExtension}`)
        }
        patch.tagWriteOptions = curTags
      }

      if (Object.keys(patch).length > 0) {
        settingsStore.updateSettings(patch as any)
      }
      return {
        result: { updated: patch, smtcHiresCover: playCfg.smtcHiresCover, changes },
        summary: changes.length ? `已更新设置：${changes.join('、')}` : '设置未变更'
      }
    }

    case 'music_source_and_fallback_config': {
      const action = String(args.action || 'get')
      const curFallback = fallbackPreferences(settingsStore.settings.playbackFallback)
      const enabledSources = sourcePickerEntries.value.filter(
        (item) => !item.disabled && item.source !== 'local'
      )

      if (action === 'get') {
        return {
          result: {
            activeSource: userStore.userInfo.selectSources || '',
            defaultQuality: userStore.userInfo.selectQuality || '',
            sourceQualityMap: userStore.userInfo.sourceQualityMap || {},
            availableSources: enabledSources.map((e) => ({
              id: e.source,
              name: e.name,
              qualities: pluginQualityOrder(e.source)
            })),
            playbackFallback: curFallback
          },
          summary: `当前默认音质: ${userStore.userInfo.selectQuality || '自动'} · 自动换源: ${curFallback.enabled ? '开启' : '关闭'}`
        }
      }

      const changes: string[] = []
      if (typeof args.defaultQuality === 'string' && args.defaultQuality.trim()) {
        const targetSource =
          typeof args.sourceId === 'string' && args.sourceId.trim()
            ? args.sourceId.trim()
            : String(userStore.userInfo.selectSources || enabledSources[0]?.source || '')
        if (args.applyToAllSources) {
          userStore.userInfo.sourceQualityMap ??= {}
          const appliedTo: string[] = []
          for (const entry of enabledSources) {
            const pluginQs = pluginQualityOrder(entry.source)
            const negotiated = negotiateDownloadQuality({
              desiredQuality: args.defaultQuality,
              pluginQualities: pluginQs
            })
            userStore.userInfo.sourceQualityMap[entry.source] = negotiated.quality
            if (entry.source === userStore.userInfo.selectSources) {
              userStore.userInfo.selectQuality = negotiated.quality
            }
            appliedTo.push(`${entry.name}->${getQualityDisplayName(negotiated.quality)}`)
          }
          changes.push(`已统一更新所有音源默认播放音质（${appliedTo.join('、')}）`)
        } else if (targetSource) {
          const pluginQs = pluginQualityOrder(targetSource)
          const negotiated = negotiateDownloadQuality({
            desiredQuality: args.defaultQuality,
            pluginQualities: pluginQs
          })
          userStore.userInfo.sourceQualityMap ??= {}
          userStore.userInfo.sourceQualityMap[targetSource] = negotiated.quality
          if (targetSource === userStore.userInfo.selectSources) {
            userStore.userInfo.selectQuality = negotiated.quality
          }
          changes.push(
            `音源 ${targetSource} 默认播放音质 -> ${getQualityDisplayName(negotiated.quality)}(${negotiated.quality})`
          )
        }
      }

      const nextFallback = {
        ...curFallback,
        strategies: { ...curFallback.strategies }
      }
      let fallbackTouched = false
      if (typeof args.fallbackEnabled === 'boolean') {
        nextFallback.enabled = args.fallbackEnabled
        fallbackTouched = true
        changes.push(args.fallbackEnabled ? '开启播放失败自动换源' : '关闭播放失败自动换源')
      }
      if (typeof args.autoNextOnFail === 'boolean') {
        nextFallback.autoNext = args.autoNextOnFail
        fallbackTouched = true
        changes.push(args.autoNextOnFail ? '开启换源耗尽后自动跳下一首' : '关闭播放失败自动下一首')
      }
      if (typeof args.enableCrossPlugin === 'boolean') {
        nextFallback.strategies.plugin = args.enableCrossPlugin
        fallbackTouched = true
        changes.push(args.enableCrossPlugin ? '启用跨插件同平台解析兜底' : '停用跨插件解析兜底')
      }
      if (typeof args.enableCrossSource === 'boolean') {
        nextFallback.strategies.source = args.enableCrossSource
        fallbackTouched = true
        changes.push(args.enableCrossSource ? '启用跨音源平台匹配换源' : '停用跨音源平台换源')
      }
      if (typeof args.enableQualityDowngrade === 'boolean') {
        nextFallback.strategies.quality = args.enableQualityDowngrade
        fallbackTouched = true
        changes.push(args.enableQualityDowngrade ? '启用音质逐档自动降级重试' : '停用音质自动降级')
      }
      if (Array.isArray(args.strategyOrder) && args.strategyOrder.length === 3) {
        const valid = ['plugin', 'source', 'quality']
        if (valid.every((k) => args.strategyOrder && (args.strategyOrder as string[]).includes(k))) {
          nextFallback.order = args.strategyOrder as FallbackStrategy[]
          fallbackTouched = true
          changes.push(`换源策略优先级 -> ${(args.strategyOrder as string[]).join(' > ')}`)
        }
      }
      if (typeof args.pluginAttempts === 'number') {
        nextFallback.pluginAttempts = Math.max(1, Math.min(10, Math.round(args.pluginAttempts)))
        fallbackTouched = true
        changes.push(`跨插件尝试上限 -> ${nextFallback.pluginAttempts} 次`)
      }
      if (typeof args.sourceAttempts === 'number') {
        nextFallback.sourceAttempts = Math.max(1, Math.min(10, Math.round(args.sourceAttempts)))
        fallbackTouched = true
        changes.push(`跨音源尝试上限 -> ${nextFallback.sourceAttempts} 次`)
      }
      if (typeof args.preferPlatforms === 'boolean') {
        nextFallback.preferPlatforms = args.preferPlatforms
        fallbackTouched = true
        changes.push(args.preferPlatforms ? '按自定义平台优先级换源' : '按歌曲匹配相似度优先换源')
      }
      if (Array.isArray(args.platformOrder) && args.platformOrder.length > 0) {
        nextFallback.platformOrder = args.platformOrder.map(String)
        fallbackTouched = true
        changes.push(`换源平台优先顺序 -> ${nextFallback.platformOrder.join(' > ')}`)
      }

      if (fallbackTouched) {
        settingsStore.updateSettings({ playbackFallback: nextFallback })
      }

      return {
        result: {
          defaultQuality: userStore.userInfo.selectQuality,
          sourceQualityMap: userStore.userInfo.sourceQualityMap,
          playbackFallback: fallbackPreferences(settingsStore.settings.playbackFallback),
          changes
        },
        summary: changes.length ? `已更新音源与换源策略：${changes.join('、')}` : '音源与换源配置未变更'
      }
    }

    case 'network_proxy_manage': {
      const action = String(args.action || 'get')
      const settingsApi = desktopBridge.api.settings
      const currentCfg = (await settingsApi.getNetworkProxy?.().catch(() => null)) || {
        mode: 'direct',
        protocol: 'http',
        host: '',
        port: '',
        username: '',
        password: ''
      }
      const caInfo = await settingsApi.getTrustSystemCertificates?.().catch(() => null)

      if (action === 'get') {
        return {
          result: {
            proxy: {
              mode: currentCfg.mode,
              protocol: currentCfg.protocol,
              host: currentCfg.host,
              port: currentCfg.port,
              hasAuth: Boolean(currentCfg.username)
            },
            trustSystemCertificates: caInfo
          },
          summary: `当前网络模式: ${currentCfg.mode === 'direct' ? '直连(不使用代理)' : currentCfg.mode === 'system' ? '跟随系统代理' : `${currentCfg.protocol}://${currentCfg.host}:${currentCfg.port}`}`
        }
      }

      if (action === 'setTrustSystemCa') {
        const enabled = Boolean(args.trustSystemCa)
        const res = await settingsApi.setTrustSystemCertificates(enabled)
        if (!res?.success || res.applied === false) {
          throw new Error('当前运行环境不支持切换“信任系统根证书”')
        }
        return {
          result: { trustSystemCa: enabled },
          summary: enabled ? '已开启信任系统根证书库（兼容代理抓包）' : '已关闭信任系统根证书库'
        }
      }

      const merged: {
        mode: 'direct' | 'system' | 'custom'
        protocol: 'http' | 'socks5'
        host: string
        port: string
        username: string
        password: string
      } = {
        mode:
          args.mode === 'system' || args.mode === 'custom' || args.mode === 'direct'
            ? args.mode
            : currentCfg.mode === 'system' || currentCfg.mode === 'custom'
              ? currentCfg.mode
              : 'direct',
        protocol:
          args.protocol === 'socks5' || args.protocol === 'http'
            ? args.protocol
            : currentCfg.protocol === 'socks5'
              ? 'socks5'
              : 'http',
        host: args.host !== undefined ? String(args.host).trim() : String(currentCfg.host || ''),
        port: args.port !== undefined ? String(args.port).trim() : String(currentCfg.port || ''),
        username:
          args.username !== undefined ? String(args.username) : String(currentCfg.username || ''),
        password:
          args.password !== undefined ? String(args.password) : String(currentCfg.password || '')
      }

      if (action === 'test') {
        const testRes = await settingsApi.testNetworkProxy(merged)
        return {
          result: testRes,
          summary: testRes?.ok
            ? `代理连通性测试通过：${testRes.message}${testRes.elapsedMs ? ` (${testRes.elapsedMs}ms)` : ''}`
            : `代理连通性测试失败：${testRes?.message || '连接不可达'}`
        }
      }

      if (action === 'set') {
        if (merged.mode === 'custom' && (!merged.host || !merged.port)) {
          throw new Error('启用自定义代理(mode="custom")时必须提供 host 与 port（或先确认已有保存的代理地址）')
        }
        const saved = await settingsApi.setNetworkProxy(merged)
        if (!saved?.success) {
          throw new Error(saved?.error || '保存网络代理配置失败')
        }
        const modeDesc =
          merged.mode === 'direct'
            ? '直连（不使用代理）'
            : merged.mode === 'system'
              ? '使用系统代理'
              : `自定义代理 ${merged.protocol.toUpperCase()} ${merged.host}:${merged.port}`
        return {
          result: {
            mode: merged.mode,
            protocol: merged.protocol,
            host: merged.host,
            port: merged.port
          },
          summary: `网络代理已切换为「${modeDesc}」并立即生效`
        }
      }

      throw new Error(`未知的网络代理操作: ${action}`)
    }

    case 'hotkey_manage': {
      const action = String(args.action || 'get')
      const hkApi = desktopBridge.api.hotkeys
      const currentRes = await hkApi.get()
      const currentCfg = currentRes?.data || {
        enabled: true,
        bindings: { ...defaultHotkeyConfig.bindings }
      }

      if (action === 'get') {
        return {
          result: {
            enabled: Boolean(currentCfg.enabled),
            bindings: currentCfg.bindings || {},
            status: (currentRes as any)?.status
          },
          summary: `全局快捷键：${currentCfg.enabled ? '已启用' : '已禁用'}`
        }
      }

      if (action === 'resetDefault') {
        const res = await hkApi.set({
          enabled: Boolean(defaultHotkeyConfig.enabled),
          bindings: { ...(defaultHotkeyConfig.bindings || {}) }
        })
        return {
          result: { config: res?.data, status: (res as any)?.status },
          summary: '已将所有系统全局快捷键恢复为出厂默认配置'
        }
      }

      if (action === 'setEnabled') {
        const enabled = Boolean(args.enabled)
        const res = await hkApi.set({
          enabled,
          bindings: { ...(currentCfg.bindings || {}) }
        })
        return {
          result: { enabled, status: (res as any)?.status },
          summary: enabled ? '已开启系统级全局快捷键' : '已关闭系统级全局快捷键'
        }
      }

      if (action === 'setBinding' || action === 'clearBinding') {
        const hkAction = String(args.hotkeyAction || '') as HotkeyAction
        if (!hkAction) throw new Error('请指定要修改的快捷键动作 ID (hotkeyAction)')
        const accelerator = action === 'clearBinding' ? '' : String(args.accelerator || '').trim()
        if (action === 'setBinding' && !accelerator) {
          throw new Error('绑定快捷键请传入组合键字符串 accelerator，如 "CommandOrControl+Alt+L"')
        }
        const nextBindings = {
          ...(currentCfg.bindings || {}),
          [hkAction]: accelerator
        }
        const res = await hkApi.set({
          enabled: Boolean(currentCfg.enabled),
          bindings: nextBindings
        })
        const failed = (res as any)?.status?.failedActions?.includes?.(hkAction)
        return {
          result: {
            hotkeyAction: hkAction,
            accelerator,
            conflictDetected: Boolean(failed),
            status: (res as any)?.status
          },
          summary:
            action === 'clearBinding'
              ? `已清空「${hkAction}」的全局快捷键绑定`
              : failed
                ? `已写入「${hkAction} -> ${accelerator}」，但该热键被系统或其它软件占用冲突`
                : `已绑定全局快捷键「${hkAction} -> ${accelerator}」`
        }
      }

      throw new Error(`未知的快捷键操作: ${action}`)
    }

    case 'storage_and_cache_manage': {
      const action = String(args.action || 'inspect')
      const cacheApi = desktopBridge.api.musicCache
      const dirApi = desktopBridge.api.directorySettings

      if (action === 'setPolicy') {
        const curPolicy = (await cacheApi.getPolicy().catch(() => ({}))) || {}
        const patch: { maxBytes?: number; maxQuality?: string } = { ...curPolicy }
        const parts: string[] = []
        if (typeof args.maxSizeGb === 'number') {
          const gb = Math.max(1, Math.min(1024, Math.round(args.maxSizeGb)))
          patch.maxBytes = gb * 1024 * 1024 * 1024
          parts.push(`最大缓存容量上限 -> ${gb} GB`)
        }
        if (typeof args.maxQuality === 'string') {
          patch.maxQuality = args.maxQuality.trim()
          parts.push(
            patch.maxQuality
              ? `缓存音质上限 -> ${getQualityDisplayName(patch.maxQuality)}(${patch.maxQuality})`
              : '缓存音质上限 -> 不限制'
          )
        }
        await cacheApi.setPolicy(patch)
        return {
          result: { policy: patch },
          summary: parts.length ? `已更新本地缓存策略：${parts.join('、')}` : '缓存策略已保存'
        }
      }

      if (action === 'enforceLimit') {
        const res = await cacheApi.enforceLimit()
        const info = await cacheApi.getInfo()
        return {
          result: { enforceResult: res, cacheInfo: info },
          summary: `已按容量上限淘汰旧缓存，当前占用 ${info?.sizeFormatted || '0 B'}`
        }
      }

      if (action === 'openCacheDir' || action === 'openDownloadDir') {
        const dirs = await dirApi.getDirectories()
        const target = action === 'openCacheDir' ? dirs?.cacheDir : dirs?.downloadDir
        if (!target) throw new Error('未能读取目标存储目录路径')
        await dirApi.openDirectory(target)
        return {
          result: { openedPath: target },
          summary: `已在系统文件夹中打开${action === 'openCacheDir' ? '缓存' : '下载'}目录：${target}`
        }
      }

      if (action === 'selectDownloadDir' || action === 'selectCacheDir') {
        const chosenRes =
          action === 'selectDownloadDir'
            ? await dirApi.selectDownloadDir()
            : await dirApi.selectCacheDir()
        const chosenPath =
          typeof chosenRes === 'string' ? chosenRes : chosenRes?.success ? chosenRes.path || '' : ''
        if (!chosenPath) return { result: { cancelled: true }, summary: '未更改目录位置' }
        const curDirs = (await dirApi.getDirectories()) || { cacheDir: '', downloadDir: '' }
        const nextDirs = {
          cacheDir: action === 'selectCacheDir' ? chosenPath : curDirs.cacheDir || '',
          downloadDir: action === 'selectDownloadDir' ? chosenPath : curDirs.downloadDir || ''
        }
        await dirApi.saveDirectories(nextDirs)
        settingsStore.updateSettings({ directories: nextDirs })
        return {
          result: { directories: nextDirs },
          summary: `已将${action === 'selectDownloadDir' ? '下载' : '缓存'}目录更改为：${chosenPath}`
        }
      }

      if (action === 'resetDirectories') {
        const res = await dirApi.resetDirectories()
        return { result: res, summary: '已将缓存与下载目录恢复为默认路径' }
      }

      const [info, policy, dirs] = await Promise.all([
        cacheApi.getInfo().catch(() => null),
        cacheApi.getPolicy().catch(() => null),
        dirApi.getDirectories().catch(() => null)
      ])
      return {
        result: { cacheInfo: info, cachePolicy: policy, directories: dirs },
        summary: `当前缓存 ${info?.count ?? 0} 首（${info?.sizeFormatted || '0 B'}），下载目录：${dirs?.downloadDir || '默认'}`
      }
    }

    case 'notifications_manage': {
      const auth = useAuthStore()
      if (!auth.isAuthenticated) {
        throw new Error('查看消息通知中心需要先登录澜音账号')
      }
      const notifStore = useNotificationsStore()
      const action = String(args.action || 'counts')

      if (action === 'openDrawer') {
        notifStore.open = true
        void notifStore.synchronize()
        return { result: { drawerOpen: true }, summary: '已展开右侧消息通知中心抽屉' }
      }

      if (action === 'clearRead') {
        const ok = await notifStore.clearRead()
        return {
          result: { cleared: ok, unreadCounts: notifStore.counts },
          summary: '已清理已读互动消息通知'
        }
      }

      if (action === 'list') {
        const cat = (args.category as 'all' | 'notice' | 'interaction' | 'comment') || 'all'
        notifStore.category = cat
        await notifStore.refreshCounts()
        await notifStore.load(true)
        const slice = notifStore.items.slice(0, Math.max(1, Math.min(30, Number(args.limit) || 15)))
        return {
          result: {
            unreadCounts: notifStore.counts,
            category: cat,
            messages: slice
          },
          summary: `已读取消息中心（未读共 ${notifStore.counts.all} 条，当前展示 ${slice.length} 条）`
        }
      }

      await notifStore.refreshCounts()
      return {
        result: { unreadCounts: notifStore.counts },
        summary: `当前未读消息：总计 ${notifStore.counts.all} 条（公告 ${notifStore.counts.notice} · 点赞互动 ${notifStore.counts.interaction} · 评论回复 ${notifStore.counts.comment}）`
      }
    }

    // ==================== Plugin Market, Pages & Importers ====================
    case 'plugin_market_browse': {
      await Promise.all([
        syncInstalledMarketInventory().catch(() => ({})),
        syncMarketCatalog(Boolean(args.refresh))
      ])
      const state = marketCatalogState.value
      const entries = Array.isArray(state?.entries) ? state.entries : []
      const installedMap = installedMarketMap.value
      const updatableSet = new Set(updatablePlugins.value.map((u) => u.id))
      return {
        result: {
          hostVersion: state?.host?.appVersion,
          activeMirror: state?.active,
          routes: state?.routes ?? [],
          total: entries.length,
          updatableCount: updatablePlugins.value.length,
          plugins: entries.slice(0, 30).map((e: any) => ({
            id: e.id,
            name: e.name,
            version: e.version,
            installedVersion: installedMap[e.id]?.version ?? null,
            hasUpdate: updatableSet.has(e.id),
            apiVersion: e.apiVersion,
            author: e.author,
            description: e.description
          }))
        },
        summary:
          updatablePlugins.value.length > 0
            ? `插件市场共 ${entries.length} 款插件（发现 ${updatablePlugins.value.length} 款已装插件可更新）`
            : `插件市场共收录 ${entries.length} 款官方与社区插件`
      }
    }

    case 'plugin_market_probe_updates': {
      await Promise.all([syncInstalledMarketInventory(), syncMarketCatalog(true)])
      const state = marketCatalogState.value
      const targetQuery = String(args.pluginIdOrName || '').trim().toLowerCase()
      let candidates = [...updatablePlugins.value]
      if (targetQuery) {
        candidates = candidates.filter(
          (item) =>
            item.id.toLowerCase() === targetQuery ||
            item.entry.name.toLowerCase() === targetQuery ||
            item.entry.name.toLowerCase().includes(targetQuery)
        )
      }

      const incompatibleList = Object.entries(incompatibleUpdatesById.value).map(([id, info]) => ({
        id,
        name: info.entry.name,
        latestVersion: info.entry.version,
        reasons: info.compatibility.reasons
      }))

      return {
        result: {
          hostVersion: state?.host?.appVersion,
          activeRoute: state?.active ?? null,
          currentRoutePref: state?.preferences?.route ?? 'auto',
          routes: state?.routes ?? [],
          updatable: candidates.map((item) => ({
            id: item.id,
            name: item.entry.name,
            currentVersion: item.current.version,
            latestVersion: item.entry.version,
            apiVersion: item.entry.apiVersion,
            sha256: item.entry.sha256,
            description: item.entry.description
          })),
          incompatibleUpdates: incompatibleList
        },
        summary: `测速完成，发现 ${candidates.length} 款可更新插件`
      }
    }

    case 'plugin_market_execute_update': {
      const pluginIds: string[] = Array.isArray(args.pluginIds)
        ? args.pluginIds.map((x) => String(x))
        : []
      const mode = args.mode === 'full' ? 'full' : 'silent'
      const chosenRoute = typeof args.route === 'string' && args.route ? args.route : 'auto'

      await Promise.all([syncInstalledMarketInventory(), syncMarketCatalog(false)])
      let state = marketCatalogState.value
      if (
        state &&
        chosenRoute &&
        chosenRoute !== state.preferences?.route &&
        desktopBridge.api?.plugins?.marketPreferences
      ) {
        try {
          const updatedState = await desktopBridge.api.plugins.marketPreferences({
            route: chosenRoute,
            mirrors: state.preferences?.mirrors ?? []
          })
          marketCatalogState.value = updatedState
          state = await syncMarketCatalog(true)
        } catch {
          // Keep existing route preference if custom route validation rejects
        }
      }

      const targets = updatablePlugins.value.filter((item) => pluginIds.includes(item.id))
      const updatedItems: Array<{ id: string; name: string; version: string; method: string }> = []
      const reviewNeededItems: Array<{ id: string; name: string; version: string }> = []
      const failedItems: Array<{ id: string; name: string; error: string }> = []

      for (const item of targets) {
        if (mode === 'silent') {
          const outcome = await quickUpdatePlugin(item.entry, { silentSuccess: true })
          if (outcome === 'updated') {
            updatedItems.push({
              id: item.id,
              name: item.entry.name,
              version: item.entry.version,
              method: 'silent'
            })
          } else if (outcome === 'needs-review') {
            reviewNeededItems.push({
              id: item.id,
              name: item.entry.name,
              version: item.entry.version
            })
          } else {
            failedItems.push({
              id: item.id,
              name: item.entry.name,
              error: '静默更新失败'
            })
          }
        } else {
          const previous = `${item.current.runtime}/${item.current.version}`
          const ticket = crypto.randomUUID()
          try {
            await desktopBridge.api.plugins.marketPreview(ticket, {
              id: item.entry.id,
              apiVersion: item.entry.apiVersion,
              sha256: item.entry.sha256,
              previous
            })
            await desktopBridge.api.plugins.marketInstall(ticket)
            updatedItems.push({
              id: item.id,
              name: item.entry.name,
              version: item.entry.version,
              method: 'full'
            })
          } catch (err) {
            await desktopBridge.api.plugins.marketDismiss(ticket).catch(() => {})
            failedItems.push({
              id: item.id,
              name: item.entry.name,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        }
      }

      await Promise.all([
        syncInstalledMarketInventory().catch(() => {}),
        refreshPluginContributions(true).catch(() => {})
      ])

      const parts: string[] = []
      if (updatedItems.length) {
        parts.push(
          `已${mode === 'silent' ? '静默' : '全量'}更新 ${updatedItems.length} 款插件（${updatedItems.map((u) => `${u.name} v${u.version}`).join('、')}）`
        )
      }
      if (reviewNeededItems.length) {
        parts.push(`${reviewNeededItems.length} 款含新增权限需在插件市场弹窗确认`)
      }
      if (failedItems.length) {
        parts.push(`${failedItems.length} 款更新失败`)
      }

      return {
        result: {
          mode,
          route: chosenRoute,
          updated: updatedItems,
          needsPermissionReview: reviewNeededItems,
          failed: failedItems
        },
        summary: parts.join('；') || '未执行任何插件更新'
      }
    }

    case 'plugin_market_install': {
      const targetQuery = String(args.pluginIdOrName || '').trim()
      if (!targetQuery) throw new Error('请指定插件市场中的插件 ID 或名称')
      const state = await desktopBridge.api.plugins.marketState(true)
      const entries: any[] = Array.isArray(state?.entries) ? state.entries : []
      const lower = targetQuery.toLowerCase()
      const entry =
        entries.find((e) => String(e.id).toLowerCase() === lower) ??
        entries.find((e) => String(e.name).toLowerCase() === lower) ??
        entries.find((e) => String(e.name).toLowerCase().includes(lower))
      if (!entry) {
        throw new Error(`在澜音官方插件市场未找到「${targetQuery}」，请先调用 plugin_market_browse 确认插件列表`)
      }

      const installedList = await desktopBridge.api.plugins.contributions().catch(() => [])
      const existing = Array.isArray(installedList)
        ? installedList.find((p: any) => p.descriptor?.id === entry.id || p.pluginId === entry.id)
        : null
      const previous = existing ? `${existing.descriptor?.runtime || entry.apiVersion}/${existing.descriptor?.version || ''}` : null

      const ticket = crypto.randomUUID()
      try {
        await desktopBridge.api.plugins.marketPreview(ticket, {
          id: entry.id,
          apiVersion: entry.apiVersion,
          sha256: entry.sha256,
          previous
        })
        await desktopBridge.api.plugins.marketInstall(ticket)
        await refreshPluginContributions(true).catch(() => {})
        return {
          result: {
            installed: true,
            id: entry.id,
            name: entry.name,
            version: entry.version,
            upgradedFrom: previous
          },
          summary: `已从官方插件市场成功${previous ? '更新' : '安装'}插件「${entry.name} v${entry.version}」`
        }
      } catch (err) {
        await desktopBridge.api.plugins.marketDismiss(ticket).catch(() => {})
        throw err
      }
    }

    case 'plugin_open_page': {
      const pluginId = String(args.pluginId || '')
      const pageId = String(args.pageId || '')
      const entry = activePluginContributions.value.find(
        (item) =>
          item.pluginId === pluginId ||
          item.descriptor.id === pluginId ||
          item.descriptor.name === pluginId
      )
      if (!entry) throw new Error(`未找到处于运行状态的插件: ${pluginId}`)
      const page =
        entry.descriptor.pages.find((p: any) => p.id === pageId) ??
        entry.descriptor.pages.find((p: any) => String(p.title || '').includes(pageId))
      if (!page) throw new Error(`插件「${entry.descriptor.name}」不存在页面 ${pageId}`)
      if (ltStore.fullPlayVisible) {
        ltStore.requestCloseFullPlay()
      }
      if (entry.descriptor.runtime === 3) {
        await router.push({
          name: 'plugin-page',
          params: { pluginId: entry.pluginId, pageId: page.id }
        })
      } else {
        await desktopBridge.api.plugins.openSurface(entry.pluginId, page.view)
      }
      return {
        result: { opened: true, plugin: entry.descriptor.name, page: page.title },
        summary: `已打开「${entry.descriptor.name} · ${page.title}」`
      }
    }

    case 'plugin_import_playlist': {
      const value = String(args.value || '').trim()
      const explicitImporter = args.importerId ? String(args.importerId) : undefined
      const importers = playlistImporters.value
      if (!importers.length) {
        throw new Error('当前未安装任何支持外部歌单导入的插件，可前往设置 -> 插件市场安装歌单导入插件')
      }
      const chosenId = explicitImporter || importers[0].publicId
      await runPlaylistImport({ value, importerId: chosenId }, async (finalInput) => {
        await performPlaylistTool('playlist.import', finalInput, undefined, async () => chosenId)
      })
      return {
        result: { imported: true, importerId: chosenId },
        summary: '已通过插件成功导入外部歌单'
      }
    }

    default:
      throw new Error(`未知的前端 Agent 工具: ${toolName}`)
  }
}
