import { songKey } from '@common/musicItem'

const mockGetFavoritesId = jest.fn()
const mockSetFavoritesId = jest.fn()
const mockExists = jest.fn()
const mockSearch = jest.fn()
const mockCreate = jest.fn()
const mockGetSongs = jest.fn()

jest.mock('./desktopBridge', () => ({
  desktopBridge: {
    api: {
      songList: {
        getFavoritesId: (...args: any[]) => mockGetFavoritesId(...args),
        setFavoritesId: (...args: any[]) => mockSetFavoritesId(...args)
      }
    }
  }
}))

jest.mock('@renderer/api/songList', () => ({
  songListAPI: {
    exists: (...args: any[]) => mockExists(...args),
    search: (...args: any[]) => mockSearch(...args),
    create: (...args: any[]) => mockCreate(...args),
    getSongs: (...args: any[]) => mockGetSongs(...args)
  }
}))

import {
  applyFavoriteChangeToUiSet,
  buildUiLikedKeySet,
  checkFavoritesMembership,
  matchesFavoriteChange,
  matchesUiLikedSet,
  normalizeFavoriteLookupRef,
  resolveFavoritesPlaylistId,
  toPublicFavoriteEventRef
} from './trackFavorites'

describe('trackFavorites plugin lookup & membership', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('normalizeFavoriteLookupRef aligns public/local tracks with songKey even when scope is omitted', () => {
    // Online ResourceRef without explicit scope: 'provider' must produce identical songKey to saved public track
    const refWithoutScope = normalizeFavoriteLookupRef({
      kind: 'track',
      providerId: 'wy',
      id: '186016'
    })
    const savedOnlineSong = {
      songmid: '186016',
      source: 'wy',
      name: '晴天',
      singer: '周杰伦',
      pluginResource: { kind: 'track', scope: 'provider', providerId: 'wy', id: '186016' }
    }
    expect(refWithoutScope.scope).toBe('provider')
    expect(songKey(refWithoutScope)).toBe(songKey(savedOnlineSong as any))

    // Local track via { source: 'local', id } or local.library ref matches saved local song
    const localLookup = normalizeFavoriteLookupRef({ source: 'local', id: 'local-md5-abc' })
    const savedLocalSong = {
      songmid: 'local-md5-abc',
      source: 'local',
      name: '本地无损',
      singer: '未知歌手'
    }
    expect(songKey(localLookup)).toBe(songKey(savedLocalSong as any))

    // ContentEntity input extracts ref accurately
    const entityLookup = normalizeFavoriteLookupRef({
      ref: { kind: 'track', providerId: 'tx', id: '0039MnYb0qxYhV' },
      title: '晴天'
    })
    expect(entityLookup).toEqual({
      kind: 'track',
      scope: 'provider',
      providerId: 'tx',
      id: '0039MnYb0qxYhV'
    })
  })

  test('normalizeFavoriteLookupRef preserves private connectionId isolation and hides private tracks from public events', () => {
    const privateRef = normalizeFavoriteLookupRef({
      kind: 'track',
      pluginId: 'plugin.cloud',
      providerId: 'cloudsrc',
      connectionId: 'acc-1',
      id: '186016'
    })
    expect(privateRef.scope).toBeUndefined()
    expect(privateRef.connectionId).toBe('acc-1')
    expect(toPublicFavoriteEventRef({ pluginResource: privateRef })).toBeNull()

    const publicEventRef = toPublicFavoriteEventRef({
      songmid: '186016',
      source: 'wy'
    })
    expect(publicEventRef).toEqual({
      kind: 'track',
      scope: 'provider',
      providerId: 'wy',
      id: '186016'
    })
  })

  test('resolveFavoritesPlaylistId returns null without throwing or creating when favorites playlist does not exist yet', async () => {
    mockGetFavoritesId.mockResolvedValue({ success: true, data: null })
    mockSearch.mockResolvedValue({ success: true, data: [] })

    const id = await resolveFavoritesPlaylistId(false)
    expect(id).toBeNull()
    expect(mockCreate).not.toHaveBeenCalled()

    const membership = await checkFavoritesMembership([
      { source: 'wy', id: '186016' },
      { source: 'local', id: 'local-1' }
    ])
    expect(membership).toEqual({
      playlistId: null,
      results: [false, false]
    })
  })

  test('resolveFavoritesPlaylistId falls back to local "我的喜欢" playlist when stored hashId is stale', async () => {
    mockGetFavoritesId.mockResolvedValue({ success: true, data: 'stale-id' })
    mockExists.mockResolvedValue({ success: true, data: false })
    mockSearch.mockResolvedValue({
      success: true,
      data: [{ id: 'recovered-fav-id', name: '我的喜欢', source: 'local' }]
    })
    mockSetFavoritesId.mockResolvedValue({ success: true })

    const id = await resolveFavoritesPlaylistId(false)
    expect(id).toBe('recovered-fav-id')
    expect(mockSetFavoritesId).toHaveBeenCalledWith('recovered-fav-id')
  })

  test('checkFavoritesMembership matches local playlist tracks, local files, online tracks, and isolates private connectionId tracks', async () => {
    mockGetFavoritesId.mockResolvedValue({ success: true, data: 'fav-id' })
    mockExists.mockResolvedValue({ success: true, data: true })
    mockGetSongs.mockResolvedValue({
      success: true,
      data: [
        {
          songmid: '186016',
          source: 'wy',
          name: '晴天',
          singer: '周杰伦'
        },
        {
          songmid: 'local-track-1',
          source: 'local',
          name: '本地曲目',
          singer: 'Local Artist',
          pluginResource: {
            kind: 'track',
            pluginId: 'local.library',
            providerId: 'local',
            id: 'local-track-1'
          }
        },
        {
          songmid: 'shared-id-99',
          source: 'privsrc',
          name: '私有云盘曲目',
          singer: 'Private',
          pluginResource: {
            kind: 'track',
            pluginId: 'my.plugin',
            providerId: 'privsrc',
            connectionId: 'conn-a',
            id: 'shared-id-99'
          }
        }
      ]
    })

    const { playlistId, results } = await checkFavoritesMembership([
      // 1. Online track via lightweight lookup
      { source: 'wy', id: '186016' },
      // 2. Online track via ResourceRef without scope
      { kind: 'track', providerId: 'wy', id: '186016' },
      // 3. Local track via ContentEntity (as returned by playlists.getTracks / localMusic.list)
      {
        ref: { kind: 'track', scope: 'provider', providerId: 'local', id: 'local-track-1' },
        title: '本地曲目'
      },
      // 4. Unliked online track
      { providerId: 'tx', id: 'not-liked' },
      // 5. Public lookup against a private connectionId song with same providerId+id MUST NOT leak/match
      { providerId: 'privsrc', id: 'shared-id-99' },
      // 6. Exact same private connectionId DOES match
      {
        kind: 'track',
        pluginId: 'my.plugin',
        providerId: 'privsrc',
        connectionId: 'conn-a',
        id: 'shared-id-99'
      },
      // 7. Different connectionId on same plugin MUST NOT match
      {
        kind: 'track',
        pluginId: 'my.plugin',
        providerId: 'privsrc',
        connectionId: 'conn-b',
        id: 'shared-id-99'
      }
    ])

    expect(playlistId).toBe('fav-id')
    expect(results).toEqual([true, true, true, false, false, true, false])
  })

  test('UI liked set joins public tracks with the active account connection while keeping inactive accounts isolated', () => {
    const isActive = (pluginId: string, providerId: string, connectionId: string) =>
      pluginId === 'lemon.bodian-account' && providerId === 'bd' && connectionId === 'conn-active'

    const publicBodianSong = {
      songmid: '518940221',
      source: 'bd',
      name: 'Mine',
      singer: '世纪Official',
      pluginResource: {
        kind: 'track',
        scope: 'provider' as const,
        providerId: 'bd',
        id: '518940221'
      }
    }
    const activeAccountBodianSong = {
      songmid: '518940221',
      source: 'bd',
      name: 'Mine',
      singer: '世纪Official',
      pluginResource: {
        kind: 'track',
        pluginId: 'lemon.bodian-account',
        providerId: 'bd',
        connectionId: 'conn-active',
        id: '518940221'
      }
    }
    const otherAccountBodianSong = {
      ...activeAccountBodianSong,
      pluginResource: {
        ...activeAccountBodianSong.pluginResource,
        connectionId: 'conn-other'
      }
    }

    // Case 1: Favorites contains public track (e.g. synced via favorites.add) -> active connection song shows liked
    const setFromPublic = buildUiLikedKeySet([publicBodianSong], isActive)
    expect(matchesUiLikedSet(setFromPublic, publicBodianSong, isActive)).toBe(true)
    expect(matchesUiLikedSet(setFromPublic, activeAccountBodianSong, isActive)).toBe(true)
    expect(matchesUiLikedSet(setFromPublic, otherAccountBodianSong, isActive)).toBe(false)

    // Case 2: Favorites contains active connection track -> public search song shows liked, other connection stays unliked
    const setFromActivePrivate = buildUiLikedKeySet([activeAccountBodianSong], isActive)
    expect(matchesUiLikedSet(setFromActivePrivate, publicBodianSong, isActive)).toBe(true)
    expect(matchesUiLikedSet(setFromActivePrivate, activeAccountBodianSong, isActive)).toBe(true)
    expect(matchesUiLikedSet(setFromActivePrivate, otherAccountBodianSong, isActive)).toBe(false)

    // Case 3: FavoriteChangeDetail alias propagation updates both public and active-connection views
    const unlikeDetail = {
      id: 'fav-id',
      identity: songKey(publicBodianSong),
      aliases: [songKey(activeAccountBodianSong), songKey(publicBodianSong)],
      liked: false,
      track: null
    }
    expect(matchesFavoriteChange(activeAccountBodianSong, unlikeDetail, isActive)).toBe(true)
    expect(matchesFavoriteChange(otherAccountBodianSong, unlikeDetail, isActive)).toBe(false)
    applyFavoriteChangeToUiSet(setFromPublic, unlikeDetail)
    expect(matchesUiLikedSet(setFromPublic, activeAccountBodianSong, isActive)).toBe(false)
  })
})
