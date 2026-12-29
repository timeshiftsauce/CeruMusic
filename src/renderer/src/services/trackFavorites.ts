import { toRaw } from 'vue'
import { isPublicTrackRef, SONG_KEY_PREFIX, songKey } from '@common/musicItem'
import type { ResourceRef } from '@shiqianjiang/ceru-plugin-sdk'
import { songListAPI } from '@renderer/api/songList'
import { cloudSongListAPI, type CloudSongDto, type CloudSongList } from '@renderer/api/cloudSongList'
import { mapCloudSongToLocal } from '@renderer/utils/playlist/cloudList'
import { desktopBridge } from './desktopBridge'
import type { SongList } from '@renderer/types/audio'

export type ActiveAccountConnectionLookup = (
  pluginId: string,
  providerId: string,
  connectionId: string
) => boolean

export interface FavoriteChangeDetail {
  id: string | null
  identity: string
  aliases?: string[]
  liked: boolean
  track: ResourceRef | null
}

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

function publicSongKeyOf(song: any): string | null {
  const ref = song?.pluginResource ?? (song?.kind === 'track' ? song : undefined)
  const providerId = String(ref?.providerId ?? song?.source ?? '').trim()
  const id = String(ref?.id ?? song?.songmid ?? '').trim()
  if (!providerId || providerId === 'local' || providerId === 'private' || !id) return null
  return SONG_KEY_PREFIX + JSON.stringify(['public', providerId, id])
}

function isSongOnActiveConnection(
  song: any,
  isActiveConnection?: ActiveAccountConnectionLookup
): boolean {
  if (!isActiveConnection) return false
  const ref = song?.pluginResource ?? (song?.kind === 'track' ? song : undefined)
  if (!ref || !ref.connectionId || !ref.pluginId) return false
  const providerId = String(ref.providerId ?? song?.source ?? '').trim()
  if (!providerId || providerId === 'local' || providerId === 'private') return false
  return isActiveConnection(String(ref.pluginId), providerId, String(ref.connectionId))
}

/**
 * Build the Host UI liked-key lookup set.
 * Unlike `checkFavoritesMembership` (which isolates `connectionId` for untrusted plugin RPCs),
 * the Host UI joins public `(providerId, id)` tracks with tracks belonging to the user's
 * currently active account connection so platform-synced favorites and account playlist songs
 * display consistent heart state.
 */
export function buildUiLikedKeySet(
  songs: readonly any[],
  isActiveConnection?: ActiveAccountConnectionLookup
): Set<string> {
  const set = new Set<string>()
  for (const song of songs) {
    try {
      set.add(songKey(song))
      const ref = song?.pluginResource
      if (ref?.connectionId && isSongOnActiveConnection(song, isActiveConnection)) {
        const pub = publicSongKeyOf(song)
        if (pub) set.add(pub)
      }
    } catch {
      // Ignore malformed row
    }
  }
  return set
}

export function matchesUiLikedSet(
  likedSet: ReadonlySet<string | number>,
  song: any,
  isActiveConnection?: ActiveAccountConnectionLookup
): boolean {
  if (!song) return false
  if (likedSet.has(songKey(song))) return true
  if (isSongOnActiveConnection(song, isActiveConnection)) {
    const pub = publicSongKeyOf(song)
    if (pub && likedSet.has(pub)) return true
  }
  return false
}

export function applyFavoriteChangeToUiSet(
  likedSet: Set<string | number>,
  detail: FavoriteChangeDetail
): void {
  const keys = detail.aliases?.length ? detail.aliases : [detail.identity]
  for (const key of keys) {
    if (detail.liked) likedSet.add(key)
    else likedSet.delete(key)
  }
}

export function matchesFavoriteChange(
  song: any,
  detail: FavoriteChangeDetail,
  isActiveConnection?: ActiveAccountConnectionLookup
): boolean {
  if (!song || !detail) return false
  const exact = songKey(song)
  const keys = detail.aliases?.length ? detail.aliases : [detail.identity]
  if (keys.includes(exact)) return true
  if (isSongOnActiveConnection(song, isActiveConnection)) {
    const pub = publicSongKeyOf(song)
    if (pub && keys.includes(pub)) return true
  }
  return false
}

export async function isUiTrackLiked(
  song: any,
  cachedFavoritesId?: string | null,
  isActiveConnection?: ActiveAccountConnectionLookup
): Promise<{ favoritesId: string | null; liked: boolean }> {
  if (!song) return { favoritesId: cachedFavoritesId ?? null, liked: false }
  const favoritesId = cachedFavoritesId || (await resolveFavoritesPlaylistId(false))
  if (!favoritesId) return { favoritesId: null, liked: false }
  const exact = songKey(song)
  const exactRes = await songListAPI.hasSong(favoritesId, exact)
  if (exactRes.success && exactRes.data) return { favoritesId, liked: true }
  if (isSongOnActiveConnection(song, isActiveConnection)) {
    const pub = publicSongKeyOf(song)
    if (pub && pub !== exact) {
      const pubRes = await songListAPI.hasSong(favoritesId, pub)
      if (pubRes.success && pubRes.data) return { favoritesId, liked: true }
    }
  } else if (!song?.pluginResource?.connectionId && isActiveConnection) {
    const pub = publicSongKeyOf(song)
    if (pub) {
      const songsRes = await songListAPI.getSongs(favoritesId)
      if (songsRes.success && Array.isArray(songsRes.data)) {
        const matched = buildUiLikedKeySet(songsRes.data, isActiveConnection).has(pub)
        if (matched) return { favoritesId, liked: true }
      }
    }
  }
  return { favoritesId, liked: false }
}

async function setFavorite(song:SongList,liked:boolean,signal?:AbortSignal):Promise<boolean> {
  const id = await resolveFavoritesPlaylistId(liked, signal)
  if (!id) return false
  const accounts = await import('./pluginAccounts')
  const activeLookup = accounts.isActivePluginAccountConnection
  const exactIdentity = songKey(song)
  const membership = await songListAPI.hasSong(id, exactIdentity)
  if (!membership.success) throw Error(membership.error || '读取收藏状态失败')
  let matchedIdentities: string[] = membership.data ? [exactIdentity] : []
  const pubKey = publicSongKeyOf(song)
  const onActiveConn = isSongOnActiveConnection(song, activeLookup)

  if (!matchedIdentities.length && pubKey) {
    if (onActiveConn && pubKey !== exactIdentity) {
      const pubRes = await songListAPI.hasSong(id, pubKey)
      if (pubRes.success && pubRes.data) matchedIdentities = [pubKey]
    } else if (!(song as any)?.pluginResource?.connectionId) {
      const songsRes = await songListAPI.getSongs(id)
      if (songsRes.success && Array.isArray(songsRes.data)) {
        matchedIdentities = songsRes.data
          .filter(
            (row: any) =>
              row?.pluginResource?.connectionId &&
              publicSongKeyOf(row) === pubKey &&
              isSongOnActiveConnection(row, activeLookup)
          )
          .map((row: any) => songKey(row))
      }
    }
  }

  const previous = matchedIdentities.length > 0
  if (previous !== liked) {
    signal?.throwIfAborted()
    const rawSong = toRaw(song) as any
    if (liked) {
      const result = await songListAPI.addSongs(id, [rawSong])
      if (!result.success) throw Error(result.error || '更新收藏失败')
    } else {
      for (const targetKey of matchedIdentities) {
        const result = await songListAPI.removeSong(id, targetKey)
        if (!result.success || !result.data) throw Error(result.error || '更新收藏失败')
      }
    }
    const aliases = Array.from(
      new Set([
        exactIdentity,
        ...matchedIdentities,
        ...(onActiveConn && pubKey ? [pubKey] : [])
      ])
    )
    const detail: FavoriteChangeDetail = {
      id,
      identity: matchedIdentities[0] ?? exactIdentity,
      aliases,
      liked,
      track: toPublicFavoriteEventRef(rawSong)
    }
    favoriteChanged.dispatchEvent(new CustomEvent('change', { detail }))
    signal?.throwIfAborted()
    await accounts.syncPlatformLike(song, liked)
    queueCloudFavoriteWrite(id, rawSong, aliases, liked)
  }
  return previous
}

export function applyTrackFavorite(song:SongList,liked:boolean,signal?:AbortSignal):Promise<boolean> {
  const write=writes.then(()=>setFavorite(song,liked,signal))
  writes=write.catch(()=>{})
  return write
}

const FAVORITES_CLOUD_LOCAL_IDS = new Set(['pl_liked', 'love', 'lx:love'])
const FAVORITES_CLOUD_TITLES = new Set(['我的喜欢', '我喜欢的音乐'])
const IMPORTED_CLOUD_LOCAL_ID_RE = /^(?:tx|wy|kg|kw|mg|bd)_/i

export function isCloudFavoritesCandidate(entry: Pick<CloudSongList, 'name' | 'localId' | 'isFavorites'>): boolean {
  if (entry.isFavorites) return true
  const lid = (entry.localId || '').trim()
  if (FAVORITES_CLOUD_LOCAL_IDS.has(lid)) return true
  const title = (entry.name || '').trim()
  if (!FAVORITES_CLOUD_TITLES.has(title)) return false
  if (title.includes('(导入)') || title.includes('（导入）')) return false
  if (IMPORTED_CLOUD_LOCAL_ID_RE.test(lid)) return false
  return true
}

export function findCloudFavorites(
  lists: readonly CloudSongList[],
  localFavoritesId?: string | null
): CloudSongList | null {
  if (!Array.isArray(lists) || lists.length === 0) return null
  const flagged = lists.find((c) => c.isFavorites)
  if (flagged) return flagged
  if (localFavoritesId) {
    const byLocal = lists.find((c) => c.localId === localFavoritesId)
    if (byLocal) return byLocal
  }
  const candidates = lists.filter(isCloudFavoritesCandidate)
  if (!candidates.length) return null
  const rank = (c: CloudSongList) => {
    const lid = (c.localId || '').trim()
    if (lid === 'pl_liked') return 0
    if (FAVORITES_CLOUD_TITLES.has((c.name || '').trim()) && lid !== 'love' && lid !== 'lx:love') {
      return 1
    }
    return 2
  }
  return [...candidates].sort((a, b) => {
    const r = rank(a) - rank(b)
    if (r !== 0) return r
    return (b.total ?? 0) - (a.total ?? 0)
  })[0]
}

interface FavoritesCloudBaseline {
  cloudId: string
  revision?: number
  updatedAt?: string
  keys: string[]
}

let authUserReader: (() => string | null) | null = null
let cloudSyncQueue: Promise<void> = Promise.resolve()
let activeReconcile: Promise<void> | null = null

export function setCloudFavoritesAuthReader(reader: (() => string | null) | null): void {
  authUserReader = reader
}

function activeCloudUserId(): string | null {
  try {
    return authUserReader ? authUserReader() : null
  } catch {
    return null
  }
}

function baselineStorageKey(userId: string): string {
  return `ceru:favorites:cloud-baseline:v1:${userId}`
}

function readFavoritesBaseline(userId: string): FavoritesCloudBaseline | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(baselineStorageKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed.cloudId !== 'string' || !Array.isArray(parsed.keys)) return null
    return parsed as FavoritesCloudBaseline
  } catch {
    return null
  }
}

function writeFavoritesBaseline(userId: string, baseline: FavoritesCloudBaseline): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(baselineStorageKey(userId), JSON.stringify(baseline))
  } catch {
    // Ignore storage quota errors
  }
}

function isSyncableCloudSong(song: any): boolean {
  if (!song || typeof song !== 'object') return false
  const src = String(song.pluginResource?.providerId ?? song.source ?? '').trim()
  const sid = String(song.pluginResource?.id ?? song.songmid ?? song.id ?? '').trim()
  return Boolean(src && src !== 'local' && src !== 'private' && src !== 'unavailable' && sid)
}

async function fetchAllCloudSongs(cloudId: string): Promise<{
  songs: CloudSongDto[]
  revision?: number
  updatedAt?: string
}> {
  let all: CloudSongDto[] = []
  let pos: number | undefined = undefined
  let revision: number | undefined = undefined
  let updatedAt: string | undefined = undefined
  const limit = 200
  for (let page = 0; page < 100; page++) {
    const res = await cloudSongListAPI.getSongListDetail(cloudId, 'asc', limit, pos)
    if (res.revision !== undefined) revision = res.revision
    if (res.updatedAt !== undefined) updatedAt = res.updatedAt
    const batch = res.list || []
    if (!batch.length) break
    all = all.concat(batch)
    if (all.length >= (res.total ?? batch.length) || batch.length < limit) break
    pos = batch[batch.length - 1]?.pos
    if (pos === undefined) break
  }
  return { songs: all, revision, updatedAt }
}

function queueCloudFavoriteWrite(
  localPlaylistId: string,
  rawSong: any,
  aliases: string[],
  liked: boolean
): void {
  const userId = activeCloudUserId()
  if (!userId) return
  cloudSyncQueue = cloudSyncQueue
    .then(async () => {
      if (activeCloudUserId() !== userId) return
      if (liked && !isSyncableCloudSong(rawSong)) return
      let baseline = readFavoritesBaseline(userId)
      let cloudId = baseline?.cloudId || null
      if (!cloudId) {
        const lists = await cloudSongListAPI.getUserSongLists()
        if (activeCloudUserId() !== userId) return
        const found = findCloudFavorites(lists, localPlaylistId)
        if (found) {
          cloudId = found.id
        } else if (liked) {
          const ensured = await cloudSongListAPI.ensureFavorites({
            localId: localPlaylistId,
            name: '我的喜欢',
            songs: [rawSong]
          })
          if (ensured?.id && activeCloudUserId() === userId) {
            writeFavoritesBaseline(userId, {
              cloudId: ensured.id,
              revision: ensured.revision,
              updatedAt: ensured.updatedAt,
              keys: [songKey(rawSong)]
            })
          }
          return
        } else {
          return
        }
      }

      if (liked) {
        const res = await cloudSongListAPI.addSongsToList(cloudId, [rawSong], undefined, { pos: 0 })
        if (activeCloudUserId() !== userId) return
        const key = songKey(rawSong)
        const nextKeys = baseline?.cloudId === cloudId
          ? [key, ...baseline.keys.filter((k) => k !== key)]
          : [key]
        writeFavoritesBaseline(userId, {
          cloudId,
          revision: res.revision ?? baseline?.revision,
          updatedAt: res.updatedAt || baseline?.updatedAt,
          keys: nextKeys
        })
      } else {
        const res = await cloudSongListAPI.removeSongKeysFromList(cloudId, aliases)
        if (activeCloudUserId() !== userId) return
        if (baseline?.cloudId === cloudId) {
          const removeSet = new Set(aliases)
          writeFavoritesBaseline(userId, {
            cloudId,
            revision: res.revision ?? baseline.revision,
            updatedAt: res.updatedAt || baseline.updatedAt,
            keys: baseline.keys.filter((k) => !removeSet.has(k))
          })
        }
      }
    })
    .catch((err) => {
      console.warn('[trackFavorites] incremental cloud sync deferred:', err)
    })
}

export function reconcileCloudFavorites(preloadedCloudLists?: CloudSongList[]): Promise<void> {
  if (activeReconcile) return activeReconcile
  const task = (async () => {
    await cloudSyncQueue.catch(() => {})
    const userId = activeCloudUserId()
    if (!userId) return
    const cloudLists = preloadedCloudLists ?? (await cloudSongListAPI.getUserSongLists())
    if (activeCloudUserId() !== userId) return

    let localFavId = await resolveFavoritesPlaylistId(false)
    let remote = findCloudFavorites(cloudLists, localFavId)

    if (!remote) {
      if (!localFavId) return
      const songsRes = await songListAPI.getSongs(localFavId)
      const localSyncable = (songsRes.success ? songsRes.data || [] : []).filter(isSyncableCloudSong)
      if (!localSyncable.length) return
      const created = await cloudSongListAPI.ensureFavorites({
        localId: localFavId,
        name: '我的喜欢',
        songs: localSyncable
      })
      if (created?.id && activeCloudUserId() === userId) {
        writeFavoritesBaseline(userId, {
          cloudId: created.id,
          revision: created.revision,
          updatedAt: created.updatedAt,
          keys: localSyncable.map((s) => songKey(s))
        })
      }
      return
    }

    if (!localFavId) {
      localFavId = await resolveFavoritesPlaylistId(true)
      if (!localFavId) return
    }

    const localSongsRes = await songListAPI.getSongs(localFavId)
    if (!localSongsRes.success) return
    const localSongs = localSongsRes.data || []
    const localSyncable = localSongs.filter(isSyncableCloudSong)
    const localKeys = localSyncable.map((s) => songKey(s))
    const localKeySet = new Set(localKeys)

    const baseline = readFavoritesBaseline(userId)
    const hasBaseline = baseline?.cloudId === remote.id
    if (
      hasBaseline &&
      remote.revision !== undefined &&
      baseline.revision === remote.revision &&
      baseline.keys.length === localKeySet.size &&
      baseline.keys.every((k) => localKeySet.has(k))
    ) {
      return
    }

    const detail = await fetchAllCloudSongs(remote.id)
    if (activeCloudUserId() !== userId) return

    let remoteSongs = detail.songs
    let currentRev = detail.revision ?? remote.revision
    let currentUpdatedAt = detail.updatedAt ?? remote.updatedAt
    const remoteKeys = remoteSongs.map((s) => songKey(s as any))
    const remoteKeySet = new Set(remoteKeys)
    const baseSet = hasBaseline ? new Set(baseline!.keys) : new Set<string>()

    const addedLocally = localSyncable.filter((s) => {
      const k = songKey(s)
      return (!hasBaseline || !baseSet.has(k)) && !remoteKeySet.has(k)
    })
    const removedLocally = hasBaseline
      ? [...baseSet].filter((k) => !localKeySet.has(k) && remoteKeySet.has(k))
      : []

    let pushed = false
    if (removedLocally.length > 0) {
      const delRes = await cloudSongListAPI.removeSongKeysFromList(remote.id, removedLocally)
      if (delRes.revision !== undefined) currentRev = delRes.revision
      if (delRes.updatedAt) currentUpdatedAt = delRes.updatedAt
      pushed = true
    }
    if (addedLocally.length > 0) {
      const addRes = await cloudSongListAPI.addSongsToList(remote.id, addedLocally as any, undefined, {
        pos: 0
      })
      if (addRes.revision !== undefined) currentRev = addRes.revision
      if (addRes.updatedAt) currentUpdatedAt = addRes.updatedAt
      pushed = true
    }

    const removedLocalSet = new Set(removedLocally)
    const remoteAddedSongs = remoteSongs
      .filter((s) => {
        const k = songKey(s as any)
        return !localKeySet.has(k) && !removedLocalSet.has(k)
      })
      .map(mapCloudSongToLocal)

    const remoteRemovedKeys = hasBaseline
      ? [...baseSet].filter((k) => localKeySet.has(k) && !remoteKeySet.has(k))
      : []

    if (remoteRemovedKeys.length > 0) {
      for (const k of remoteRemovedKeys) {
        const res = await songListAPI.removeSong(localFavId, k)
        if (res.success && res.data) {
          favoriteChanged.dispatchEvent(
            new CustomEvent('change', {
              detail: {
                id: localFavId,
                identity: k,
                aliases: [k],
                liked: false,
                track: null
              } satisfies FavoriteChangeDetail
            })
          )
        }
      }
    }

    if (remoteAddedSongs.length > 0) {
      const addLocalRes = await songListAPI.addSongs(localFavId, remoteAddedSongs as any)
      if (addLocalRes.success) {
        for (const s of remoteAddedSongs) {
          const k = songKey(s as any)
          favoriteChanged.dispatchEvent(
            new CustomEvent('change', {
              detail: {
                id: localFavId,
                identity: k,
                aliases: [k],
                liked: true,
                track: toPublicFavoriteEventRef(s)
              } satisfies FavoriteChangeDetail
            })
          )
        }
      }
    }

    if (pushed) {
      const refreshed = await fetchAllCloudSongs(remote.id)
      remoteSongs = refreshed.songs
      if (refreshed.revision !== undefined) currentRev = refreshed.revision
      if (refreshed.updatedAt) currentUpdatedAt = refreshed.updatedAt
    }

    writeFavoritesBaseline(userId, {
      cloudId: remote.id,
      revision: currentRev,
      updatedAt: currentUpdatedAt,
      keys: remoteSongs.map((s) => songKey(s as any))
    })

    if (currentUpdatedAt) {
      await songListAPI
        .edit(localFavId, { meta: { localUpdatedAt: currentUpdatedAt } })
        .catch(() => undefined)
    }
  })().catch((err) => {
    console.warn('[trackFavorites] reconcileCloudFavorites warning:', err)
  })

  activeReconcile = task.finally(() => {
    if (activeReconcile === task) activeReconcile = null
  })
  return activeReconcile
}
