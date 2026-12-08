import { desktopBridge } from '@renderer/services/desktopBridge'
import { sameSong, songKey } from '@common/musicItem'
import { useGlobalPlayStatusStore } from '@renderer/store/GlobalPlayStatus'
import type { ContentEntity, ResourceRef } from '@shiqianjiang/ceru-plugin-sdk'
import { toAppTrack, toPluginTrack } from '@common/pluginMusic'
import songListAPI from '@renderer/api/songList'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import { useSettingsStore, type SettingsState } from '@renderer/store/Settings'
import { useListenTogetherStore } from '@renderer/store/ListenTogether'
import { useAudioOutputStore } from '@renderer/store/audioOutput'
import { useDlnaStore } from '@renderer/store/dlna'
import { projectOperationTrack } from '@renderer/plugin/operations'
import {
  checkFavoritesMembership,
  normalizeFavoriteLookupRef,
  resolveFavoritesPlaylistId
} from '@renderer/services/trackFavorites'
import type { SongList } from '@renderer/types/audio'

const PUBLIC_SETTINGS = new Set<keyof SettingsState>([
  'showFloatBall',
  'autoCacheMusic',
  'filenameTemplate',
  'autoImportPlaylistOnOpen',
  'suppressImportPrompt',
  'lyricFontFamily',
  'lyricFontSize',
  'FullPlayLyricFontRate',
  'lyricFontWeight',
  'theme',
  'isDarkMode',
  'followSystemTheme',
  'springFestivalDisabled',
  'routePreloadEnabled',
  'macStatusBarLyricEnabled'
])

const unwrap = (result: any) => {
  if (!result?.success) throw new Error(result?.error || result?.message || '操作失败')
  return result.data
}

const taskStatus = (status: string) => {
  const statuses: Record<string, string> = {
    queued: 'queued',
    downloading: 'running',
    paused: 'paused',
    completed: 'completed',
    error: 'failed',
    cancelled: 'cancelled'
  }
  const mapped = statuses[status]
  if (!mapped) throw new Error('未知下载状态')
  return mapped
}

export const toPluginDownloadTask = (task: any) => ({
  id: task.id,
  track: toPluginTrack(task.songInfo),
  status: taskStatus(task.status),
  receivedBytes: Number(task.downloadedSize) || 0,
  ...(Number(task.totalSize) > 0 ? { totalBytes: Number(task.totalSize) } : {}),
  ...(task.error ? { error: { code: 'DOWNLOAD_FAILED', message: String(task.error) } } : {})
})

const sameRef = sameSong

export async function prepareFavoriteSongs(targets: unknown[], liked: boolean) {
  const byKey = new Map<string, SongList>()
  const byPublicPair = new Map<string, SongList>()
  const registerCandidate = (song: SongList | null | undefined) => {
    if (!song || song.songmid == null) return
    try {
      const k = songKey(song)
      if (!byKey.has(k)) byKey.set(k, song)
      const res = (song as any).pluginResource
      if (!res?.connectionId) {
        const src = String(res?.providerId ?? song.source ?? '').trim()
        const sid = String(res?.id ?? song.songmid ?? '').trim()
        if (src && sid) {
          const pair = JSON.stringify([src, sid])
          if (!byPublicPair.has(pair)) byPublicPair.set(pair, song)
        }
      }
    } catch {}
  }

  for (const item of targets) {
    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      'ref' in item &&
      'metadata' in item
    ) {
      try {
        registerCandidate(toAppTrack(item) as SongList)
      } catch {}
    }
  }

  if (liked) {
    registerCandidate(useGlobalPlayStatusStore().player.songInfo as SongList | undefined)
    for (const song of LocalUserDetailStore().list) registerCandidate(song)
    for (const song of useGlobalPlayStatusStore().history) registerCandidate(song as SongList)
  } else {
    const id = await resolveFavoritesPlaylistId(false)
    const favSongs: SongList[] = id ? unwrap(await songListAPI.getSongs(id)) : []
    for (const song of favSongs) registerCandidate(song)
  }

  const normalizedRefs = targets.map((t) => normalizeFavoriteLookupRef(t))
  let loadedLocalExtras = false
  const ensureLocalAndPlaylistCandidates = async () => {
    if (loadedLocalExtras || !liked) return
    loadedLocalExtras = true
    try {
      const localSongs = await desktopBridge.api.localMusic.getList()
      if (Array.isArray(localSongs)) {
        for (const song of localSongs) registerCandidate(song as SongList)
      }
    } catch {}
    try {
      const allLists = await songListAPI.getAll()
      if (allLists.success && Array.isArray(allLists.data)) {
        for (const list of allLists.data) {
          const songsRes = await songListAPI.getSongs(list.id)
          if (songsRes.success && Array.isArray(songsRes.data)) {
            for (const song of songsRes.data) registerCandidate(song as unknown as SongList)
          }
        }
      }
    } catch {}
  }

  const seenKeys = new Set<string>()
  const out: { song: SongList; track: ReturnType<typeof projectOperationTrack> }[] = []
  for (const ref of normalizedRefs) {
    const key = songKey(ref)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)

    const pair =
      ref.scope === 'provider' && ref.connectionId === undefined
        ? JSON.stringify([ref.providerId, ref.id])
        : ''
    let song = byKey.get(key) ?? (pair ? byPublicPair.get(pair) : undefined)
    if (!song && liked) {
      await ensureLocalAndPlaylistCandidates()
      song = byKey.get(key) ?? (pair ? byPublicPair.get(pair) : undefined)
    }
    if (song) {
      out.push({ song, track: projectOperationTrack(song) })
    } else if (liked) {
      throw Error('未找到待收藏歌曲的完整元数据，请传入完整歌曲对象(ContentEntity)或先检索/加载该曲目')
    }
  }
  return out
}

export async function resolveToggleFavoriteTarget(target: unknown): Promise<{
  track: ReturnType<typeof projectOperationTrack>
  song: SongList
  nextLiked: boolean
}> {
  let effectiveTarget = target
  if (effectiveTarget == null) {
    const currentSong = useGlobalPlayStatusStore().player.songInfo
    if (!currentSong || currentSong.songmid == null) {
      throw new Error('当前没有正在播放的歌曲')
    }
    effectiveTarget = currentSong
  }
  const { results } = await checkFavoritesMembership([effectiveTarget])
  const currentLiked = Boolean(results[0])
  const nextLiked = !currentLiked
  if (
    effectiveTarget &&
    typeof effectiveTarget === 'object' &&
    'songmid' in (effectiveTarget as Record<string, unknown>) &&
    (effectiveTarget as any).songmid != null
  ) {
    const song = effectiveTarget as SongList
    return { song, track: projectOperationTrack(song), nextLiked }
  }
  const prepared = await prepareFavoriteSongs([effectiveTarget], nextLiked)
  if (!prepared.length) {
    // Unliking a song that was concurrently removed: synthesize projection so operation stays idempotent
    const fallback = await prepareFavoriteSongs([effectiveTarget], true).catch(() => [])
    if (fallback.length) {
      return { song: fallback[0].song, track: fallback[0].track, nextLiked }
    }
    throw new Error('未找到待切换收藏状态的歌曲元数据')
  }
  return { song: prepared[0].song, track: prepared[0].track, nextLiked }
}

function parseCursorOffset(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0
  const text = String(raw).trim()
  if (!/^\d+$/.test(text)) throw new Error('分页游标无效')
  const parsed = Number.parseInt(text, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('分页游标无效')
  return parsed
}

async function resolvePluginTrackSong(target: unknown): Promise<SongList | undefined> {
  if (
    target &&
    typeof target === 'object' &&
    !Array.isArray(target) &&
    'ref' in target &&
    'metadata' in target
  ) {
    return toAppTrack(target) as SongList
  }
  const ref = normalizeFavoriteLookupRef(target)
  const current = useGlobalPlayStatusStore().player.songInfo as SongList | undefined
  if (current?.songmid != null && sameRef(current, ref)) return current
  const inQueue = LocalUserDetailStore().list.find((item) => sameRef(item, ref))
  if (inQueue) return inQueue
  const inHistory = (useGlobalPlayStatusStore().history as SongList[]).find(
    (item) => item?.songmid != null && sameRef(item, ref)
  )
  if (inHistory) return inHistory
  try {
    const local = await desktopBridge.api.localMusic.getList()
    if (Array.isArray(local)) {
      const hit = local.find((item: any) => sameRef(item, ref))
      if (hit) return hit as SongList
    }
  } catch {}
  try {
    const lists = await songListAPI.getAll()
    if (lists.success && Array.isArray(lists.data)) {
      for (const list of lists.data) {
        const songsRes = await songListAPI.getSongs(list.id)
        if (songsRes.success && Array.isArray(songsRes.data)) {
          const hit = songsRes.data.find((item: any) => sameRef(item, ref))
          if (hit) return hit as unknown as SongList
        }
      }
    }
  } catch {}
  return undefined
}

function historyItems(): ContentEntity[] {
  return useGlobalPlayStatusStore().history.map((song) => toPluginTrack(song))
}

export function recordPluginHistory(song: any): void {
  useGlobalPlayStatusStore().recordHistory(song)
}

const lyricTimestamp = (milliseconds: number) => {
  const total = Math.max(0, Math.round(milliseconds))
  const minutes = Math.floor(total / 60_000)
  const seconds = Math.floor((total % 60_000) / 1000)
  const fraction = String(total % 1000).padStart(3, '0')
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${fraction}]`
}

const lyricsToLrc = (lyrics: any): string => {
  if (typeof lyrics?.plainText === 'string' && !lyrics.lines?.length) return lyrics.plainText
  if (!Array.isArray(lyrics?.lines)) throw new Error('歌词格式无效')
  return lyrics.lines
    .map(
      (line: any) =>
        `${lyricTimestamp(Number(line.startTimeMs) + (Number(lyrics.offsetMs) || 0))}${String(line.text || '')}`
    )
    .join('\n')
}

export function getPluginRoomState() {
  const room = useListenTogetherStore()
  return room.meta
    ? {
        joined: true,
        id: room.meta.code,
        title: room.meta.name,
        role: room.myRole === 'owner' ? 'owner' : 'member',
        members: room.members.length
      }
    : { joined: false }
}

export function getPluginDevices() {
  const local = useAudioOutputStore()
  const dlna = useDlnaStore()
  return [
    ...local.devices.map((device) => ({
      id: 'local:' + device.deviceId,
      name: device.label,
      kind: 'local' as const,
      selected: !dlna.currentDevice && local.currentDeviceId === device.deviceId,
      available: true
    })),
    ...dlna.devices.map((device: any) => ({
      id: 'dlna:' + (device.location || device.id),
      name: device.name || device.friendlyName || 'DLNA',
      kind: 'dlna' as const,
      selected: dlna.currentDevice?.location === device.location,
      available: true
    }))
  ]
}

export function getPluginPublicSettings(): Record<string, unknown> {
  const settings = useSettingsStore().settings
  return Object.fromEntries([...PUBLIC_SETTINGS].map((key) => [key, settings[key]]))
}

export async function handlePluginHostService(method: string, args: any[],from?:string): Promise<any> {
  if (method === 'services.history.list') {
    const items = historyItems()
    const offset = parseCursorOffset(args[0])
    const page = items.slice(offset, offset + 50)
    return {
      items: page,
      totalEstimate: items.length,
      ...(offset + page.length < items.length ? { nextCursor: String(offset + page.length) } : {})
    }
  }
  if (method.startsWith('services.favorites.')) {
    const name = method.slice('services.favorites.'.length)
    if (name === 'contains') {
      const targets = (args[0] ?? []) as unknown[]
      const { results } = await checkFavoritesMembership(targets)
      return results
    }
    if (name === 'isLiked') {
      const { results } = await checkFavoritesMembership([args[0]])
      return Boolean(results[0])
    }
    if (name === 'getCurrent') {
      const currentSong = useGlobalPlayStatusStore().player.songInfo
      if (currentSong?.songmid != null) {
        const { playlistId, results } = await checkFavoritesMembership([currentSong])
        return {
          track: toPluginTrack(currentSong),
          liked: Boolean(results[0]),
          playlistId
        }
      }
      const playlistId = await resolveFavoritesPlaylistId(false)
      return {
        track: null,
        liked: false,
        playlistId
      }
    }
    if (name === 'list') {
      const playlistId = await resolveFavoritesPlaylistId(false)
      if (!playlistId) {
        return { items: [], totalEstimate: 0 }
      }
      const allSongs = unwrap(await songListAPI.getSongs(playlistId)) as any[]
      const offset = parseCursorOffset(args[0])
      const page = allSongs.slice(offset, offset + 100).map((song) => toPluginTrack(song))
      return {
        items: page,
        totalEstimate: allSongs.length,
        ...(offset + page.length < allSongs.length
          ? { nextCursor: String(offset + page.length) }
          : {})
      }
    }
    // Legacy v2 write path (v3 add/remove goes through `HostServices.namedFavorites` + `track.like` hook bus)
    const targets = (args[0] ?? []) as unknown[]
    if (name === 'add') {
      const prepared = await prepareFavoriteSongs(targets, true)
      const favoritesId = await resolveFavoritesPlaylistId(true)
      if (!favoritesId) throw new Error('尚未创建我喜欢的音乐歌单')
      unwrap(
        await songListAPI.addSongs(
          favoritesId,
          prepared.map((item) => item.song as any)
        )
      )
      return null
    }
    const favoritesId = await resolveFavoritesPlaylistId(false)
    if (!favoritesId) return null
    const keys = targets.map((t) => songKey(normalizeFavoriteLookupRef(t)))
    unwrap(await songListAPI.removeSongs(favoritesId, keys))
    return null
  }
  if (method.startsWith('services.downloads.')) {
    const name = method.slice('services.downloads.'.length)
    if (name === 'create') {
      const request = args[0] ?? {}
      const rawTracks = (request.tracks ?? []) as unknown[]
      const songs: SongList[] = []
      const refs: ResourceRef[] = []
      for (const item of rawTracks) {
        const song = await resolvePluginTrackSong(item)
        const ref = normalizeFavoriteLookupRef(item)
        if (!song) {
          throw new Error(`无法解析下载歌曲: ${ref.id}（请传入完整歌曲对象 ContentEntity 或先检索该曲目）`)
        }
        songs.push(song)
        refs.push(ref)
      }
      const settings = useSettingsStore().settings
      const results = await desktopBridge.api.music.requestSdk('downloadBatchSongs', {
        source: songs[0]?.source,
        from,
        tasks: songs.map((song, index) => {
          const ref = refs[index]
          const firstQuality = song.types?.[0]
          const quality =
            request.quality ||
            (typeof firstQuality === 'object' ? firstQuality?.type : firstQuality) ||
            (song as any).pluginResource?.data?.quality ||
            '128k'
          return {
            pluginId: ref.pluginId,
            source: ref.providerId,
            quality,
            path: request.internalDirectoryPath,
            // Queue entries and nested metadata can be Vue proxies; IPC needs a data snapshot.
            songInfo: JSON.parse(
              JSON.stringify({ ...song, template: settings.filenameTemplate || '%t - %s' })
            ),
            tagWriteOptions: JSON.parse(JSON.stringify(settings.tagWriteOptions ?? {})),
            lazy: false
          }
        })
      })
      const created = results.filter((result: any) => result.success).map(toPluginDownloadTask)
      if (!created.length && results.some((result:any)=>result.success===false)) throw new Error(results[0]?.error || '创建下载任务失败')
      return created
    }
    const tasks = await desktopBridge.api.download.getTasks()
    if (name === 'list') return tasks.map(toPluginDownloadTask)
    if (name === 'reveal') {
      const task = tasks.find((item: any) => item.id === args[0])
      if (!task) throw new Error('下载任务不存在')
      await desktopBridge.api.download.openFileLocation(task.filePath)
      return null
    }
    const ids = args[0] as string[]
    for (const id of ids) {
      if (!tasks.some((task: any) => task.id === id)) throw new Error('下载任务不存在')
      if (name === 'pause') await desktopBridge.api.download.pauseTask(id)
      else if (name === 'resume') await desktopBridge.api.download.resumeTask(id)
      else if (name === 'cancel') await desktopBridge.api.download.cancelTask(id)
      else if (name === 'retry') await desktopBridge.api.download.retryTask(id)
      else throw new Error('不支持的下载操作')
    }
    return null
  }
  if (method.startsWith('services.localMusic.')) {
    const name = method.slice('services.localMusic.'.length)
    if (name === 'list') {
      const songs = await desktopBridge.api.localMusic.getList()
      const offset = parseCursorOffset(args[0])
      const items = songs.slice(offset, offset + 100).map((song: any) => toPluginTrack(song))
      return {
        items,
        totalEstimate: songs.length,
        ...(offset + items.length < songs.length
          ? { nextCursor: String(offset + items.length) }
          : {})
      }
    }
    if (name === 'scan') {
      await desktopBridge.api.localMusic.scan(args[0])
      return { taskId: crypto.randomUUID() }
    }
    if (name === 'getTags') return (await desktopBridge.api.localMusic.getTags(args[0].id, true)) ?? {}
    if (name === 'writeTags') {
      const songs = await desktopBridge.api.localMusic.getList()
      const song = songs.find((item: any) => String(item.songmid) === String(args[0].id))
      if (!song?.path) throw new Error('本地歌曲不存在')
      const tags = args[1] ?? {}
      const result = await desktopBridge.api.localMusic.writeTags(
        song.path,
        {
          ...song,
          name: tags.title ?? song.name,
          singer: tags.artists?.join('、') ?? song.singer,
          albumName: tags.album ?? song.albumName,
          lrc: tags.lyrics ? lyricsToLrc(tags.lyrics) : song.lrc
        },
        {
          basicInfo: true,
          lyrics: !!tags.lyrics,
          cover: false,
          downloadLyrics: false,
          lyricFormat: 'lrc'
        }
      )
      if (!result?.success) throw new Error(result?.message || '写入标签失败')
      return null
    }
  }
  if (method.startsWith('services.settings.')) {
    const store = useSettingsStore()
    if (method.endsWith('.get')) {
      if (!Array.isArray(args[0]) || args[0].length > 50) throw new Error('设置项列表无效')
      return Object.fromEntries(
        (args[0] as string[])
          .filter((key) => PUBLIC_SETTINGS.has(key as keyof SettingsState))
          .map((key) => [key, (store.settings as any)[key]])
      )
    }
    const values = args[0] ?? {}
    if (!values || typeof values !== 'object' || Array.isArray(values))
      throw new Error('设置值无效')
    if (JSON.stringify(values).length > 32_768) throw new Error('设置数据过大')
    if (Object.keys(values).some((key) => !PUBLIC_SETTINGS.has(key as keyof SettingsState)))
      throw new Error('包含不可由插件修改的设置')
    store.updateSettings(values)
    return null
  }
  if (method.startsWith('services.rooms.')) {
    const room = useListenTogetherStore()
    if (method.endsWith('.getState')) return getPluginRoomState()
    if (method.endsWith('.join')) {
      await room.resolveAndJoin(String(args[0]))
      return getPluginRoomState()
    }
    if (method.endsWith('.leave')) {
      room.leaveRoom()
      return null
    }
    if (method.endsWith('.requestTrack')) {
      const song = await resolvePluginTrackSong(args[0])
      if (!song) {
        throw new Error('未找到点播歌曲元数据，请传入完整歌曲对象(ContentEntity)或先检索该曲目')
      }
      if (song.source === 'local' || (song as any).pluginResource?.providerId === 'local') {
        throw new Error('一起听房间不支持点播本地音乐文件')
      }
      room.requestSong({
        songmid: String(song.songmid),
        source: song.source,
        name: song.name,
        singer: song.singer,
        cover: song.img,
        albumName: song.albumName
      })
      return null
    }
  }
  if (method.startsWith('services.devices.')) {
    const local = useAudioOutputStore()
    const dlna = useDlnaStore()
    if (method.endsWith('.list')) {
      await local.scanDevices()
      return getPluginDevices()
    }
    const id = String(args[0])
    if (method.endsWith('.refreshDlna')) {
      await dlna.startSearch()
      return getPluginDevices().filter(device => device.kind === 'dlna')
    }
    if (method.endsWith('.disconnectDlna')) return id.startsWith('dlna:') && dlna.disconnect(id.slice(5))
    if (!method.endsWith('.select')) throw Error('未知的设备操作')
    if (id.startsWith('local:')) {
      if (dlna.currentDevice) await dlna.disconnect(dlna.currentDevice.location)
      await local.setDevice(id.slice(6))
    }
    else if (id.startsWith('dlna:')) {
      const target = id.slice(5)
      const device = dlna.devices.find((item: any) => (item.location || item.id) === target)
      if (!device) throw new Error('音频设备不可用')
      await dlna.select(device)
    } else throw new Error('音频设备不存在')
    return null
  }
  if (method === 'services.ai.generate') {
    const request = args[0] ?? {}
    const prompt = String(request.prompt || '')
    if (!prompt || prompt.length > 20_000)
      throw new Error('AI 提示词长度必须在 1 到 20000 字符之间')
    const limit = request.maxOutputChars == null ? 20_000 : Number(request.maxOutputChars)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50_000)
      throw new Error('AI 输出上限必须在 1 到 50000 字符之间')
    const result = await desktopBridge.api.ai.ask(prompt)
    const text = typeof result === 'string' ? result : (result?.text ?? result?.content)
    if (typeof text !== 'string') throw new Error('AI 服务返回了无效结果')
    return { text: text.slice(0, limit) }
  }
  if (method === 'services.window.control') throw new Error('迷你播放器模式尚未提供')
  throw new Error('尚未接入的宿主业务能力: ' + method)
}
