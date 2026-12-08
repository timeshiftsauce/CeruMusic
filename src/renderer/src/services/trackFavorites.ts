import { toRaw } from 'vue'
import { isPublicTrackRef, songKey } from '@common/musicItem'
import type { ResourceRef } from '@shiqianjiang/ceru-plugin-sdk'
import { songListAPI } from '@renderer/api/songList'
import { desktopBridge } from './desktopBridge'
import type { SongList } from '@renderer/types/audio'

export const favoriteChanged = new EventTarget()
let writes:Promise<unknown>=Promise.resolve()

const LEGACY_PUBLIC_OWNERS = new Set(['local.library', 'local.linglan-source'])

export async function resolveFavoritesPlaylistId(
  createIfMissing = false,
  signal?: AbortSignal
): Promise<string | null> {
  signal?.throwIfAborted()
  const stored = await desktopBridge.api.songList.getFavoritesId()
  if (!stored.success) throw Error(stored.error || '读取收藏歌单失败')
  let id = stored.data || null
  if (id) {
    const exists = await songListAPI.exists(id)
    if (!exists.success) throw Error(exists.error || '读取收藏歌单失败')
    if (!exists.data) id = null
  }
  if (!id) {
    const found = await songListAPI.search('我的喜欢', 'local')
    if (!found.success) throw Error(found.error || '查找收藏歌单失败')
    id = found.data?.find((row) => row.name === '我的喜欢' && row.source === 'local')?.id || null
    if (!id && !createIfMissing) return null
    if (!id) {
      signal?.throwIfAborted()
      const created = await songListAPI.create('我的喜欢', '', 'local')
      if (!created.success || !created.data?.id) throw Error(created.error || '创建收藏歌单失败')
      id = created.data.id
    }
    signal?.throwIfAborted()
    await desktopBridge.api.songList.setFavoritesId(id)
  }
  return id
}

export function normalizeFavoriteLookupRef(target: unknown): ResourceRef {
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    throw new Error('无效的歌曲收藏查询目标')
  }
  const obj = target as Record<string, any>
  const raw =
    obj.pluginResource && typeof obj.pluginResource === 'object'
      ? obj.pluginResource
      : obj.ref && typeof obj.ref === 'object'
        ? obj.ref
        : obj

  const providerId = String(raw.providerId ?? raw.source ?? obj.source ?? '').trim()
  const id = String(raw.id ?? raw.songmid ?? obj.songmid ?? '').trim()
  if (!providerId || !id) {
    throw new Error('歌曲缺少有效来源(providerId/source)或 ID')
  }

  const isPrivate =
    raw.connectionId !== undefined ||
    (typeof raw.pluginId === 'string' &&
      raw.pluginId.length > 0 &&
      raw.scope !== 'provider' &&
      !LEGACY_PUBLIC_OWNERS.has(raw.pluginId) &&
      !isPublicTrackRef(raw))

  if (isPrivate) {
    return {
      kind: 'track',
      ...(typeof raw.pluginId === 'string' && raw.pluginId ? { pluginId: raw.pluginId } : {}),
      providerId,
      ...(typeof raw.connectionId === 'string' && raw.connectionId
        ? { connectionId: raw.connectionId }
        : {}),
      id
    }
  }

  return {
    kind: 'track',
    scope: 'provider',
    providerId,
    id
  }
}

export function toPublicFavoriteEventRef(song: any): ResourceRef | null {
  if (!song || typeof song !== 'object') return null
  try {
    const ref = normalizeFavoriteLookupRef(song)
    if (ref.connectionId !== undefined || ref.scope !== 'provider') return null
    return ref
  } catch {
    return null
  }
}

export async function checkFavoritesMembership(
  targets: readonly unknown[]
): Promise<{ playlistId: string | null; results: boolean[] }> {
  const playlistId = await resolveFavoritesPlaylistId(false)
  if (!targets.length) return { playlistId, results: [] }
  if (!playlistId) return { playlistId: null, results: targets.map(() => false) }

  const normalizedRefs = targets.map((t) => normalizeFavoriteLookupRef(t))
  const songsRes = await songListAPI.getSongs(playlistId)
  if (!songsRes.success || !Array.isArray(songsRes.data) || songsRes.data.length === 0) {
    return { playlistId, results: normalizedRefs.map(() => false) }
  }

  const exactKeys = new Set<string>()
  const publicPairs = new Set<string>()
  for (const song of songsRes.data) {
    try {
      exactKeys.add(songKey(song))
      const res = (song as any)?.pluginResource
      if (!res?.connectionId) {
        const src = String(res?.providerId ?? (song as any)?.source ?? '').trim()
        const sid = String(res?.id ?? (song as any)?.songmid ?? '').trim()
        if (src && sid) {
          publicPairs.add(JSON.stringify([src, sid]))
        }
      }
    } catch {
      // Ignore malformed row
    }
  }

  const results = normalizedRefs.map((ref) => {
    if (exactKeys.has(songKey(ref))) return true
    if (ref.scope === 'provider' && ref.connectionId === undefined) {
      return publicPairs.has(JSON.stringify([ref.providerId, ref.id]))
    }
    return false
  })

  return { playlistId, results }
}

async function setFavorite(song:SongList,liked:boolean,signal?:AbortSignal):Promise<boolean> {
  const id = await resolveFavoritesPlaylistId(liked, signal)
  if (!id) return false
  const identity=songKey(song), membership=await songListAPI.hasSong(id,identity)
  if (!membership.success) throw Error(membership.error || '读取收藏状态失败')
  const previous=!!membership.data
  if (previous!==liked) {
    signal?.throwIfAborted()
    const rawSong = toRaw(song) as any
    const result=liked?await songListAPI.addSongs(id,[rawSong]):await songListAPI.removeSong(id,identity)
    if (!result.success || (!liked && !result.data)) throw Error(result.error || '更新收藏失败')
    favoriteChanged.dispatchEvent(
      new CustomEvent('change', {
        detail: {
          id,
          identity,
          liked,
          track: toPublicFavoriteEventRef(rawSong)
        }
      })
    )
    const accounts=await import('./pluginAccounts')
    signal?.throwIfAborted()
    await accounts.syncPlatformLike(song,liked)
  }
  return previous
}

export function applyTrackFavorite(song:SongList,liked:boolean,signal?:AbortSignal):Promise<boolean> {
  const write=writes.then(()=>setFavorite(song,liked,signal))
  writes=write.catch(()=>{})
  return write
}
