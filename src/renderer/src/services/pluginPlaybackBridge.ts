import { sameSong, songKey } from '@common/musicItem'
import { assertContentPage, assertResourceRef } from '@shiqianjiang/ceru-plugin-sdk'
import type { ContentEntity, ResourceRef } from '@shiqianjiang/ceru-plugin-sdk'
import type { Router } from 'vue-router'
import { runQueue, runQueueRemoval } from '@renderer/plugin/operations'
import type { SongList } from '@renderer/types/audio'
import { toAppTrack, toPluginTrack } from '@common/pluginMusic'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import { ControlAudioStore } from '@renderer/store/ControlAudio'
import { useGlobalPlayStatusStore } from '@renderer/store/GlobalPlayStatus'
import { useListenTogetherStore } from '@renderer/store/ListenTogether'
import { PlayMode } from '@renderer/types/audio'
import {
  checkFavoritesMembership,
  normalizeFavoriteLookupRef
} from '@renderer/services/trackFavorites'
import songListAPI from '@renderer/api/songList'
import { desktopBridge } from '@renderer/services/desktopBridge'

export const pluginPlaybackMethods = [
  'music.play',
  'music.enqueue',
  'services.player.getState',
  'services.player.play',
  'services.player.pause',
  'services.player.next',
  'services.player.previous',
  'services.player.seek',
  'services.player.setVolume',
  'services.player.setMode',
  'services.queue.get',
  'services.queue.clear',
  'services.queue.append',
  'services.queue.replace',
  'services.queue.remove',
  'services.queue.reorder'
] as const

let queueRevision = crypto.randomUUID()

export function markPluginQueueChanged(): void {
  queueRevision = crypto.randomUUID()
}

/** Main has already checked player.control and the calling plugin's resource ownership. */
export async function handlePluginPlayback(method: string, args: unknown[], pluginId?:string): Promise<unknown> {
  const store = LocalUserDetailStore()
  if (!store.initialization) store.init()
  const currentSong = useGlobalPlayStatusStore().player.songInfo
  const currentRef = currentSong?.songmid != null ? toPluginTrack(currentSong).ref : undefined
  const queueState = () => ({
    items: store.list.map((song) => toPluginTrack(song)),
    currentIndex: currentRef ? store.list.findIndex((song) => sameSong(song, currentRef)) : -1,
    revision: queueRevision
  })
  if (method === 'music.play' || method === 'music.enqueue') {
    if (useListenTogetherStore().isInRoom) throw new Error('请先退出一起听，再修改本地播放队列')
    const items = args[0] as ContentEntity[]
    assertContentPage({ items })
    const songs = items.map(toAppTrack)
    const commit = (selected:SongList[],position:'next'|'end') => {
      if (useListenTogetherStore().isInRoom) throw Error('请先退出一起听，再修改本地播放队列')
      const unique = [...new Map(selected.map(song => [songKey(song),song])).values()]
      const keep = store.list.filter(song => !unique.some(item => sameSong(song,item)))
      const playing = useGlobalPlayStatusStore().player.songInfo
      const current = playing?.songmid != null ? keep.findIndex(song => sameSong(song,playing)) : -1
      if (position === 'next') keep.splice(current+1,0,...unique)
      else keep.push(...unique)
      store.list = keep
      markPluginQueueChanged()
    }
    if (method === 'music.play') await (await import('@renderer/utils/audio/globaPlayList')).playSong(songs[0],{pluginId,beforePlay:selected=>commit([selected],'end')})
    else await runQueue(songs,args[1]==='next'?'next':'end',store.list,pluginId,async (selected,position)=>commit(selected,position))
    return null
  }
  if (method === 'services.queue.get') return queueState()
  if (method.startsWith('services.queue.')) {
    if (useListenTogetherStore().isInRoom) throw new Error('请先退出一起听，再修改本地播放队列')
    if (method === 'services.queue.clear') {
      await runQueueRemoval('queue.clear', [...store.list], store.list, pluginId, async selected => {
        if (useListenTogetherStore().isInRoom) throw Error('请先退出一起听，再修改本地播放队列')
        const targets = new Set(selected)
        store.list = store.list.filter(song => !targets.has(song))
        markPluginQueueChanged()
      })
    } else if (method === 'services.queue.remove') {
      const refs = args[0] as ResourceRef[]
      const requested = store.list.filter(song => refs.some(ref => sameSong(song, ref)))
      await runQueueRemoval('queue.remove', requested, store.list, pluginId, async selected => {
        if (useListenTogetherStore().isInRoom) throw Error('请先退出一起听，再修改本地播放队列')
        const targets = new Set(selected)
        const kept = store.list.filter(song => !targets.has(song))
        if (kept.length !== store.list.length) { store.list = kept; markPluginQueueChanged() }
      })
      return queueState()
    } else if (method === 'services.queue.reorder') {
      if (args[1] !== queueRevision) throw new Error('播放队列已变化，请重新读取后再排序')
      const refs = args[0] as ResourceRef[]
      if (refs.length !== store.list.length || new Set(refs.map(songKey)).size !== refs.length)
        throw new Error('排序必须包含当前队列的全部歌曲')
      const reordered = refs.map((ref) => store.list.find((song) => sameSong(song, ref)))
      if (reordered.some((song) => !song)) throw new Error('排序包含不在当前队列中的歌曲')
      store.list = reordered as any[]
    } else {
      const items = args[0] as ContentEntity[]
      assertContentPage({ items })
      if (items.some((item) => item.ref.kind !== 'track')) throw new Error('播放队列只接收歌曲')
      const incoming = items.map(toAppTrack)
      if (method === 'services.queue.append') {
        await runQueue(incoming,'end',store.list,pluginId,async (selected,position)=>{
          if (useListenTogetherStore().isInRoom) throw Error('请先退出一起听，再修改本地播放队列')
          const keys = new Set(store.list.map(songKey))
          const fresh = selected.filter(song=>{const key=songKey(song);if(keys.has(key))return false;keys.add(key);return true})
          const now = useGlobalPlayStatusStore().player.songInfo
          const index = position==='next' ? store.list.findIndex(song=>sameSong(song,now))+1 : store.list.length
          store.list.splice(index,0,...fresh);markPluginQueueChanged()
        })
        return queueState()
      }
      store.list = incoming
      const seen = new Set<string>()
      store.list = store.list.filter((song) => {
        const key = songKey(song)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    }
    queueRevision = crypto.randomUUID()
    return queueState()
  }
  const audio = ControlAudioStore().Audio
  const playback = await import('@renderer/utils/audio/globaPlayList')
  if (method === 'services.player.getState') {
    const mode = playback.playMode.value
    const currentSong = useGlobalPlayStatusStore().player.songInfo
    const hasCurrent = currentSong?.songmid != null
    let liked = false
    if (hasCurrent) {
      try {
        const membership = await checkFavoritesMembership([currentSong])
        liked = Boolean(membership.results[0])
      } catch {
        liked = false
      }
    }
    return {
      status: audio.isPlay ? 'playing' : currentRef ? 'paused' : 'idle',
      track: hasCurrent ? toPluginTrack(currentSong) : null,
      liked,
      positionMs: Math.round((audio.currentTime || 0) * 1000),
      durationMs: Math.round((audio.duration || 0) * 1000),
      volume: Math.max(0, Math.min(1, (audio.volume || 0) / 100)),
      muted: !!audio.audio?.muted,
      repeat: mode === PlayMode.SINGLE ? 'one' : mode === PlayMode.SEQUENCE ? 'all' : 'off',
      shuffle: mode === PlayMode.RANDOM
    }
  }
  if (method === 'services.player.play') {
    if (args[0] == null) {
      await playback.handlePlay(pluginId)
      return null
    }
    const target = args[0] as any
    if (
      target &&
      typeof target === 'object' &&
      !Array.isArray(target) &&
      'ref' in target &&
      'metadata' in target
    ) {
      assertContentPage({ items: [target] })
      const appSong = toAppTrack(target)
      const existing = store.list.find((item) => sameSong(item, appSong))
      if (existing) {
        await playback.playSong(existing, { pluginId })
      } else {
        if (useListenTogetherStore().isInRoom) {
          throw new Error('请先退出一起听，再向本地播放队列添加新歌曲')
        }
        await playback.playSong(appSong, {
          pluginId,
          beforePlay: (selected: SongList) => {
            if (!store.list.some((item) => sameSong(item, selected))) {
              store.list = [...store.list, selected]
              markPluginQueueChanged()
            }
          }
        })
      }
      return null
    }
    const ref = normalizeFavoriteLookupRef(target)
    let song = store.list.find((item) => sameSong(item, ref))
    if (!song) {
      const candidates: any[] = [
        useGlobalPlayStatusStore().player.songInfo,
        ...useGlobalPlayStatusStore().history
      ]
      song = candidates.find((item) => item?.songmid != null && sameSong(item, ref))
    }
    if (!song) {
      try {
        const localSongs = await desktopBridge.api.localMusic.getList()
        if (Array.isArray(localSongs)) {
          song = localSongs.find((item: any) => sameSong(item, ref))
        }
      } catch {}
    }
    if (!song) {
      try {
        const lists = await songListAPI.getAll()
        if (lists.success && Array.isArray(lists.data)) {
          for (const list of lists.data) {
            const songsRes = await songListAPI.getSongs(list.id)
            if (songsRes.success && Array.isArray(songsRes.data)) {
              const hit = songsRes.data.find((item: any) => sameSong(item, ref))
              if (hit) {
                song = hit as unknown as SongList
                break
              }
            }
          }
        }
      } catch {}
    }
    if (!song) {
      throw new Error('歌曲不在播放队列或本地曲库中，请传入完整歌曲对象(ContentEntity)或先加入队列')
    }
    if (!store.list.some((item) => sameSong(item, song!))) {
      if (useListenTogetherStore().isInRoom) {
        throw new Error('请先退出一起听，再向本地播放队列添加新歌曲')
      }
      await playback.playSong(song, {
        pluginId,
        beforePlay: (selected: SongList) => {
          if (!store.list.some((item) => sameSong(item, selected))) {
            store.list = [...store.list, selected]
            markPluginQueueChanged()
          }
        }
      })
    } else {
      await playback.playSong(song, { pluginId })
    }
    return null
  }
  if (method === 'services.player.pause') await playback.handlePause(pluginId)
  else if (method === 'services.player.next') await playback.playNext(pluginId)
  else if (method === 'services.player.previous') await playback.playPrevious(pluginId)
  else if (method === 'services.player.seek') {
    if (typeof args[0] !== 'number' || !Number.isFinite(args[0]) || args[0] < 0)
      throw Error('无效的播放位置')
    await playback.seekTo(Math.round(args[0]) / 1000, pluginId)
  }
  else if (method === 'services.player.setVolume') {
    const volume = Number(args[0])
    if (!Number.isFinite(volume) || volume < 0 || volume > 1)
      throw new Error('音量必须在 0 到 1 之间')
    await playback.setVolume(volume * 100, pluginId)
  } else if (method === 'services.player.setMode') {
    const mode = (args[0] ?? {}) as any
    const target = mode.shuffle === true ? PlayMode.RANDOM : mode.repeat === 'one' ? PlayMode.SINGLE :
      mode.repeat === 'all' || mode.shuffle === false ? PlayMode.SEQUENCE : undefined
    if (target) await playback.setPlaybackMode(target, pluginId)
    if (typeof mode.muted === 'boolean' && audio.audio) audio.audio.muted = mode.muted
  } else throw new Error('不支持的插件播放操作')
  return null
}

export interface PluginPlaylistNavigationDetails {
  title?: string
  author?: string
  cover?: string
  total?: number | string
  description?: string
}

function sanitizePlaylistCoverUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 4096) return undefined
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined
  } catch {
    return undefined
  }
}

function sanitizePlaylistText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLen) : undefined
}

/** Extract deterministic playlist display metadata from `ui.navigation.open` payload or `ref.data`. */
export function extractPluginPlaylistDetails(
  payload?: unknown,
  ref?: ResourceRef
): PluginPlaylistNavigationDetails {
  const top =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {}
  const nested =
    top.details && typeof top.details === 'object' && !Array.isArray(top.details)
      ? (top.details as Record<string, unknown>)
      : {}
  const refData =
    ref?.data && typeof ref.data === 'object' && !Array.isArray(ref.data)
      ? (ref.data as Record<string, unknown>)
      : {}

  const title = sanitizePlaylistText(
    nested.title ?? top.title ?? refData.title ?? refData.name,
    300
  )
  const author = sanitizePlaylistText(nested.author ?? top.author ?? refData.author, 200)
  const cover = sanitizePlaylistCoverUrl(
    nested.cover ??
      nested.artworkUrl ??
      top.cover ??
      top.artworkUrl ??
      refData.cover ??
      refData.artworkUrl
  )
  const description = sanitizePlaylistText(
    nested.description ?? top.description ?? refData.description ?? refData.desc,
    2000
  )
  const rawTotal =
    nested.total ??
    nested.trackCount ??
    top.total ??
    top.trackCount ??
    refData.total ??
    refData.trackCount
  const numericTotal =
    typeof rawTotal === 'number' || typeof rawTotal === 'string' ? Number(rawTotal) : NaN
  const total =
    Number.isFinite(numericTotal) && numericTotal > 0 ? Math.floor(numericTotal) : undefined

  return {
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(cover ? { cover } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(description ? { description } : {})
  }
}

/** Standard playlist navigation. Platform-specific playlist metadata stays with the provider. */
export async function openPluginPlaylist(
  router: Router,
  ref: ResourceRef,
  details: PluginPlaylistNavigationDetails = {}
): Promise<void> {
  assertResourceRef(ref)
  if (ref.kind !== 'playlist') throw new Error('只能打开歌单资源')
  const mergedDetails = {
    ...extractPluginPlaylistDetails(undefined, ref),
    ...Object.fromEntries(
      Object.entries(details).filter(([, val]) => val !== undefined && val !== '')
    )
  }
  await router.push({
    name: 'list',
    params: { id: ref.id },
    query: { ...mergedDetails, source: ref.providerId, resourceRef: JSON.stringify(ref) }
  })
}

/** Preserve opaque provider data across navigation, reloads and playlist pagination. */
export function readPluginPlaylistRef(
  serialized: unknown,
  id: unknown,
  source: unknown
): ResourceRef | undefined {
  if (serialized === undefined) return undefined
  if (typeof serialized !== 'string') throw new Error('无效的歌单资源')
  const ref: unknown = JSON.parse(serialized)
  assertResourceRef(ref)
  if (ref.kind !== 'playlist' || ref.id !== id || ref.providerId !== source)
    throw new Error('歌单资源与页面不匹配')
  return ref
}
