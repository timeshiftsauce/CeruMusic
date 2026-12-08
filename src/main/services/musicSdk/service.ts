import { calculateBestQuality } from '@common/utils/quality'
import { PlaybackProviderError, type PlaybackAttemptResult } from '@common/playbackAttempt'
import {
  SearchArg,
  SearchResult,
  GetMusicUrlArg,
  GetMusicPicArg,
  GetHiresPicArg,
  GetLyricArg,
  PlaylistResult,
  GetSongListDetailsArg,
  PlaylistDetailResult,
  DownloadSingleSongArgs,
  TipSearchResult,
  GetCommentArg,
  GetAlbumDetailArg
} from './type'
import pluginService from '../plugin/index'
import { searchLocal } from './localSource'
import { probeResolvedMedia } from './mediaHealth'
import { assertResourceRef, retargetTrackRef } from '@shiqianjiang/ceru-plugin-sdk'
import {
  isProviderTrackRef,
  normalizeAppTrackRef,
  targetAppTrackRef,
  toAppTrack
} from '@common/pluginMusic'
import { parseLocalLyrics, exportBuiltinLyrics } from '@common/localLyrics'
import { filterLyricInfo } from '@common/pluginLyrics'
import { normalizeTypes } from '@common/utils/quality'
import { resolveLocalLyrics } from '../localLyrics'
import { localMusicIndexService } from '../LocalMusicIndex'
import { readTags } from '../../utils/tagUtils'
import { musicCacheService } from '../musicCache'
import download from '../../utils/downloadSongs'
import { randomUUID } from 'node:crypto'
import { interceptsResolve, resolveBus } from '../plugin/operations/bus'
import { interceptsLyrics } from '../plugin/operations/bus'
import { runLyrics } from '../plugin/operations/lyrics'
import { runDownloadTasks } from '../plugin/operations/downloads'
import type { CrLyric, OperationSource } from '@shiqianjiang/ceru-plugin-sdk'

const v2Track = toAppTrack

async function enqueueDownloads(tasks:DownloadSingleSongArgs[],from?:string,eager=false) {
  const host=from?pluginService.getPluginById(from):undefined
  if(from&&(!host||host.isDisabled()))throw Error('发起下载的插件已停止')
  const descriptor=host?.getDescriptor()
  const lifetime=host?.getAccessSignal()
  const source:OperationSource=descriptor?{kind:'plugin',pluginId:descriptor.id,runtime:descriptor.runtime}:{kind:'ui',location:'download'}
  const assertActive=()=>{
    lifetime?.throwIfAborted()
    if(host&&(host.isDisabled()||pluginService.getPluginById(from!)!==host))throw Error('发起下载的插件已停止')
    if(host&&!descriptor?.permissions.some(permission=>permission.name==='downloads.create'&&host.getGrantedPermissions().includes(permission.key)))throw Error('创建下载的权限已撤销')
  }
  assertActive()
  return runDownloadTasks(tasks,source,async (selected,bypassHooks=false)=>{
    const results:any[]=[]
    for(const task of selected) {
      try {
        assertActive()
        let url=task.lazy?task.songInfo.typeUrl?.[task.quality]??'':''
        if(eager&&!url) {
          const resolved=await main(task.songInfo.source).getMusicUrl(task)
          if(typeof resolved!=='string'||!resolved)throw Error('无法获取歌曲下载链接')
          url=resolved
        }
        const result=await download({...task.songInfo},url,task.tagWriteOptions??{},task.pluginId,task.quality,task.path,source,assertActive,bypassHooks)
        results.push({success:true,songmid:task.songInfo.songmid,...result})
      } catch(error:any) {results.push({success:false,songmid:task.songInfo.songmid,error:error.message||String(error)})}
    }
    return results
  })
}

/**
 * 判定一个歌词文档是否真的有可显示内容。
 *
 * 插件在「歌词确实存在但解析不出行」时会返回空文档，这种空结果若被当成
 * 正常成功缓存下来，用户改天再播这首歌会直接命中空白缓存、永远看不到歌词。
 */
function hasLyricContent(document: any): boolean {
  if (!document || typeof document !== 'object') return false
  const lines = Array.isArray(document.lines) ? document.lines : null
  if (lines && lines.length > 0) return true
  return [document.plainText, document.raw, document.content, document.text].some(
    (text) => typeof text === 'string' && text.trim().length > 0
  )
}

/**
 * 「这首歌有歌词」的标记 key。
 *
 * 用缓存（kind 仍是 lyric）记住上一次成功取到的歌词。插件在并发下偶发失败时，
 * 下一次请求就能直接命中，不必再走一遍 TTML 探测 + 平台接口的串行网络。
 */
function lyricMarkerKey(lyricKey: string): string {
  return 'lyric-has:' + lyricKey
}

/** Queued/batch downloads use the same current provider routing and cache as playback. */
export async function resolveDownloadUrl(task: {
  pluginId?: string
  songInfo?: GetMusicUrlArg['songInfo']
  quality?: string
}): Promise<string> {
  if (!task.songInfo || !task.quality) throw new Error('Task missing song or quality')
  const result = await main(task.songInfo.source).getMusicUrl({
    pluginId: task.pluginId ?? '',
    songInfo: task.songInfo,
    quality: task.quality,
    // 下载任务没有渲染层的音源音质表，退而用歌曲自身声明的音质做顺序
    qualityOrder: normalizeTypes(task.songInfo.types)
  })
  if (typeof result !== 'string') throw new Error(result.error)
  return result
}

function v2Page(result: any): any {
  const items = Array.isArray(result?.items) ? result.items : []
  return {
    list: items.map((item: any) =>
      item?.ref?.kind === 'track'
        ? v2Track(item)
        : {
            id: item?.ref?.id,
            name: item?.title || '',
            author: item?.playlist?.author || item?.subtitle || '',
            total: item?.playlist?.trackCount || 0,
            desc: item?.playlist?.description || '',
            img: item?.playlist?.artworkUrl || '',
            source: item?.ref?.providerId,
            pluginResource: item?.ref
          }
    ),
    total: result?.totalEstimate ?? items.length,
    limit: items.length || 20,
    nextCursor: result?.nextCursor,
    info: {
      name: result.name || '',
      img: result.playlist?.artworkUrl || '',
      author: result.playlist?.author || '',
      desc: result.playlist?.description || ''
    }
  }
}

function main(source: string = 'wy') {
  // `all` 是宿主保留的内置聚合音源 id，v2 模式不实现它（插件需另取一个 id，例如 `mix`）。
  if (source === 'all') throw new Error('v2 模式不支持内置聚合音源，请安装提供多个 Provider 的插件')
  const requireV2 = (method?: string) => {
    const provider = pluginService.getV2Provider(source, undefined, method)
    if (!provider) throw new Error(`未安装提供「${source}」的音源插件，请先安装插件`)
    return provider
  }
  const songActionTarget = (action: string, songInfo: any) => {
    const resource = normalizeAppTrackRef(songInfo?.pluginResource)
    if (resource && !isProviderTrackRef(resource)) assertResourceRef(resource)
    const currentSource = resource?.providerId || songInfo?.source || source
    const provider = pluginService.getV2Action(
      currentSource,
      action,
      resource?.scope === 'provider' ? undefined : resource?.pluginId
    )
    const song =
      resource && provider
        ? {
            ...songInfo,
            source: currentSource,
            pluginResource: isProviderTrackRef(resource)
              ? targetAppTrackRef(resource, provider.host.getPluginInfo().id)
              : retargetTrackRef(resource, provider.host.getPluginInfo().id)
          }
        : songInfo
    return { provider, song, currentSource }
  }
  const optionalAction = async (action: string, songInfo: any, input: any, fallback: any) => {
    const { provider, song, currentSource } = songActionTarget(action, songInfo)
    if (!provider) return fallback
    return provider.host.invokeV2Action(action, { ...input, song, source: currentSource })
  }
  type AttemptOptions = {
    ownerId?: string
    blockedPluginIds?: string[]
    scopedRecovery?: boolean
    skipCachedAudio?: boolean
    preferredQuality?: string
  }
  const resolveMusicUrl = async (
    { songInfo, quality, isCache, qualityOrder }: GetMusicUrlArg,
    options: AttemptOptions = {}
  ): Promise<PlaybackAttemptResult> => {
    let target: PlaybackAttemptResult = { source, quality }
    try {
      const resource = normalizeAppTrackRef(songInfo.pluginResource)
      if (resource) {
        if (!isProviderTrackRef(resource)) assertResourceRef(resource)
        if (resource.kind !== 'track') throw new Error('只能播放歌曲资源')
      }
      const currentSource = resource?.providerId || songInfo.source || source
      target = { ...target, source: currentSource }
      if (currentSource === 'local') {
        const url = localMusicIndexService.getUrlById(resource?.id ?? songInfo.songmid)
        return url ? { ...target, url } : { ...target, error: '未找到本地文件' }
      }
      const privateOwner = resource && !isProviderTrackRef(resource) ? resource.pluginId : undefined
      const ownerId = options.ownerId ?? privateOwner
      const provider = pluginService.getV2Provider(
        currentSource,
        ownerId,
        'tracks.resolve'
      )
      if (!provider) throw new Error('请先安装提供该音源的插件')
      target.pluginId = provider.pluginId
      // Capability routing can use a different implementation from the selected
      // platform owner. Resolve and cache against the actual provider's quality ladder.
      if (options.scopedRecovery) {
        const advertised = provider.host.getDescriptor().providers.find(({ id }) => id === currentSource)?.qualities
        if (advertised?.length) {
          qualityOrder = advertised
          if (options.preferredQuality !== undefined) {
            quality = calculateBestQuality(songInfo.types, options.preferredQuality, advertised) ??
              advertised.at(-1) ?? quality
            target.quality = quality
          }
        }
      }
      if (privateOwner && ownerId && provider.host.getPluginInfo().id !== privateOwner &&
          provider.pluginId !== privateOwner) {
        throw new Error('私有歌曲只能由原插件解析')
      }
      if (options.blockedPluginIds?.includes(provider.pluginId)) {
        return { ...target, error: '插件已拦截本轮换源', blockPlugin: true }
      }
      const effectiveRef = resource
        ? isProviderTrackRef(resource)
          ? targetAppTrackRef(resource, provider.host.getPluginInfo().id)
          : retargetTrackRef(resource, provider.host.getPluginInfo().id)
        : undefined
      // Resolve selection first: changing playback implementations must also change the cache.
      //
      // 一首歌一个 key（不含 connectionId），音频文件 / 歌词 / 封面共用。
      // 本地音乐不缓存（文件本就在磁盘上）。
      const cacheable = isCache !== false && musicCacheService.isCacheable(songInfo)
      const songId = JSON.stringify([
        'plugin-audio',
        provider.pluginId,
        effectiveRef?.connectionId ?? null,
        musicCacheService.songCacheKey(songInfo)
      ])

      // 先检查缓存（带上音质：缓存音质低于本次请求时视为未命中，会回源重取）
      if (cacheable && !options.skipCachedAudio) {
        const cachedUrl = await musicCacheService.getCachedMusicUrl(
          songId,
          quality,
          qualityOrder ?? []
        )
        if (cachedUrl) {
          return { ...target, url: cachedUrl }
        }
      }

      // 没有缓存时才发起网络请求
      const originalUrl = await provider.host.getMusicUrl(
        currentSource,
        effectiveRef ? { ...songInfo, pluginResource: effectiveRef } : songInfo,
        quality,
        options.scopedRecovery
      )
      await probeResolvedMedia(originalUrl, songInfo)
      // 按需异步缓存，不阻塞返回
      if (cacheable) {
        musicCacheService
          .cacheMusic(songId, originalUrl, quality, qualityOrder ?? [])
          .catch((error) => {
            console.warn('缓存歌曲失败:', error)
          })
      }

      return { ...target, url: originalUrl }
    } catch (e: any) {
      return {
        ...target,
        error: '获取歌曲失败 ' + (e.message || e.error || String(e)),
        blockPlugin: e instanceof PlaybackProviderError && e.blockPlugin
      }
    }
  }

  const playbackAttempt = async (args: GetMusicUrlArg, options: AttemptOptions = {}) => {
    if (!interceptsResolve()) return resolveMusicUrl(args, options)
    const song = args.songInfo
    const ref = normalizeAppTrackRef(song.pluginResource)
    const provider = String(ref?.providerId ?? song.source ?? source)
    const raw = String(ref?.id ?? song.songmid ?? '')
    const portable = provider !== 'local' && provider !== 'private' &&
      (!ref || isProviderTrackRef(ref)) && /^[\w.-]{1,128}$/.test(provider) && /^[\w.-]{1,256}$/.test(raw)
    const track = {
      ref: { kind: 'track' as const, providerId: portable ? provider : 'private', id: portable ? raw : randomUUID() },
      title: String(song.name ?? '').slice(0, 512),
      metadata: { artists: String(song.singer ?? '').split('、').filter(Boolean).slice(0, 32).map(artist => artist.slice(0, 256)) }
    }
    let result: PlaybackAttemptResult = { source, error: '未能解析播放地址' }
    await resolveBus.run('player.resolve', { track, quality: args.quality }, { kind: 'system', location: 'playback' }, async (selected) => {
      const same = track.ref.providerId === selected.track.ref.providerId && track.ref.id === selected.track.ref.id
      const songInfo = same ? song : toAppTrack({ ...selected.track, ref: { ...selected.track.ref, scope: 'provider' } })
      result = await resolveMusicUrl(
        { ...args, songInfo, quality: selected.quality, qualityOrder: same ? args.qualityOrder : undefined },
        {
          ...options,
          ownerId: provider === selected.track.ref.providerId || same ? options.ownerId : undefined,
          preferredQuality: same && selected.quality === args.quality ? options.preferredQuality : undefined
        }
      )
      return { ok: !!result.url }
    })
    return result
  }

  return {
    async search({ keyword, page = 1, limit = 30, cursor, ownerId }: SearchArg) {
      if (source === 'local') {
        const offset = (page-1)*limit
        const result = await searchLocal({query:keyword,kinds:['track'],filters:{},cursor:String(offset),limit})
        return v2Page({...result,totalEstimate:offset+result.items.length+(result.nextCursor ? 1 : 0)}) as SearchResult
      }
      const provider = ownerId
        ? pluginService.getV2Provider(source, ownerId, 'tracks.search')
        : requireV2('tracks.search')
      if (!provider) throw new Error('插件不支持此平台的歌曲搜索')
      const result = await provider.host.invokeV2Provider(source, 'tracks.search', [
        {
          query: keyword,
          kinds: ['track'],
          filters: {},
          cursor: cursor ?? (page > 1 ? String(page) : undefined),
          limit
        }
      ])
      return v2Page(result) as SearchResult
    },

    async tipSearch({ keyword }: { keyword: string }) {
      const tracks = pluginService.getV2Provider(source, undefined, 'tracks.suggest')
      if (tracks) {
        try { return await tracks.host.invokeV2Provider(source,'tracks.suggest',[keyword]) as TipSearchResult }
        catch { return [] as TipSearchResult }
      }
      const provider = pluginService.getV2Action(source, 'search.tips')
      if (!provider) return [] as TipSearchResult
      try {
        const result = await provider.host.invokeV2Action('search.tips', { source, query: keyword })
        return result as TipSearchResult
      } catch {
        return [] as TipSearchResult
      }
    },

    async getPlaybackUrl(args: GetMusicUrlArg): Promise<string | { error: string }> {
      const { url, error } = await playbackAttempt(args)
      return url ?? { error: error ?? '未能解析播放地址' }
    },

    async getPlaybackAttempt(args: GetMusicUrlArg & Omit<AttemptOptions, 'scopedRecovery'>) {
      const { ownerId, blockedPluginIds, skipCachedAudio, preferredQuality } = args
      return playbackAttempt(args, {
        ownerId, blockedPluginIds, skipCachedAudio, preferredQuality, scopedRecovery: true
      })
    },

    async getMusicUrl(args: GetMusicUrlArg): Promise<string | { error: string }> {
      const { url, error } = await resolveMusicUrl(args)
      return url ?? { error: error ?? '未能解析播放地址' }
    },

    async getPic({ songInfo }: GetMusicPicArg) {
      try {
        const { provider, song, currentSource } = songActionTarget('artwork.get', songInfo)
        // 优先向插件要「新鲜」链接。不能优先用 songInfo.img —— 歌单里存的多是
        // 带签名的临时链接，重启后多半已过期，直接用它会导致封面加载失败。
        // 只在插件拿不到时才退回 songInfo.img。
        const fresh = await provider?.host.getPic(currentSource, song)
        // 注意：UI/低清封面保持原样 —— 高清封面走「高清封面协议」
        // （`getHiresPic`），只在系统媒体控件需要时按设置单独调用。
        return (typeof fresh === 'string' && fresh ? fresh : songInfo.img) || ''
      } catch (e: any) {
        return {
          error: '获取歌曲失败 ' + (e.message || e.error || String(e))
        }
      }
    },

    /**
     * 高清封面协议（可选）。带给系统媒体控件（SMTC）用的大图，仅当插件
     * 实现了 `tracks.artworkHires` 时才生效。未实现 / 取不到 / 出错都返回空字符串，
     * 调用方据此回落原有封面，绝不因此打断播放或抛出。
     *
     * 画质不限定：`targetSize` 只是提示，最终用插件返回的地址。
     */
    async getHiresPic({ songInfo, artworkUrl, targetSize }: GetHiresPicArg) {
      const label = `[SMTC-高清] [${songInfo?.source ?? '?'}] 「${songInfo?.name ?? '未知歌曲'}」`
      try {
        // 注意：`tracks.artworkHires` 是 **provider 方法**（不是 action），
        // 必须走 getV2Provider（带 method 才会校验 supportsV2Provider）——
        // 用 getV2Action('artwork.hires') 会因插件未注册同名 action 而路由失败。
        const resource = normalizeAppTrackRef(songInfo?.pluginResource)
        if (resource && !isProviderTrackRef(resource)) assertResourceRef(resource)
        const currentSource = resource?.providerId || songInfo?.source || source
        const provider = pluginService.getV2Provider(
          currentSource,
          resource?.scope === 'provider' ? undefined : resource?.pluginId,
          'tracks.artworkHires'
        )
        if (!provider) {
          console.log(
            `${label} 无插件实现 tracks.artworkHires（音源 ${currentSource}）→ 回落原封面`
          )
          return ''
        }
        const ownerId = provider.host.getPluginInfo().id
        const song =
          resource && provider
            ? {
                ...songInfo,
                source: currentSource,
                pluginResource: isProviderTrackRef(resource)
                  ? targetAppTrackRef(resource, ownerId)
                  : retargetTrackRef(resource, ownerId)
              }
            : songInfo
        console.log(`${label} 命中插件 ${provider.pluginId}；调用 tracks.artworkHires`)
        const hires = await provider.host.getHiresPic(
          currentSource,
          song,
          artworkUrl || '',
          targetSize
        )
        if (typeof hires === 'string' && hires) {
          const changed = hires !== artworkUrl
          console.log(`${label} 插件返回高清封面（${changed ? '已改写' : '与原一致'}）: ${hires}`)
          return hires
        }
        console.log(`${label} 插件未返回可用高清（返回空/未实现）→ 回落原封面`)
        return ''
      } catch (e: any) {
        // 高清封面是「增强」而非必需：任何失败都静默回落，不报错。
        console.warn(`${label} 获取高清封面失败，回落原封面:`, e?.message || e)
        return ''
      }
    },

    async getLyric(args:GetLyricArg):Promise<any> {
      if(!interceptsLyrics()) return this.getRawLyric(args)
      if(args.useFormat != null) {
        try {
          const lyric=await runLyrics(args.songInfo,async()=>{
            const original=await this.getRawLyric({...args,useFormat:null,grepLyricInfo:false})
            if(original.error) throw Error(original.error)
            return hasLyricContent(original.crlyric)?original.crlyric:null
          })
          if(!lyric) return ''
          const exported=await this.exportLyrics({document:lyric,format:args.useFormat})
          return exported?.text ?? ''
        } catch (e: any) {
          return { error: '获取歌词失败 ' + (e?.error || e?.message || e) }
        }
      }
      let original:any
      const lyric=await runLyrics(args.songInfo,async()=>{
        original=await this.getRawLyric({...args,grepLyricInfo:false})
        if(original.error) throw Error(original.error)
        return hasLyricContent(original.crlyric)?original.crlyric:null
      }).catch(error=>({error:String(error)}))
      if(lyric && 'error' in lyric) return lyric
      return {crlyric:lyric && args.grepLyricInfo?filterLyricInfo(lyric,args.useStrictMode??false):lyric}
    },
    async getRawLyric({
      songInfo,
      grepLyricInfo = false,
      useStrictMode = false,
      useFormat = null
    }: GetLyricArg): Promise<any> {
      try {
        const resource = normalizeAppTrackRef(songInfo.pluginResource)
        if (resource) {
          if (!isProviderTrackRef(resource)) assertResourceRef(resource)
          if (resource.kind !== 'track') throw new Error('只能获取歌曲资源的歌词')
        }
        const currentSource = resource?.providerId || songInfo.source || source
        const provider = pluginService.getV2Provider(
          currentSource,
          resource?.scope === 'provider' ? undefined : resource?.pluginId,
          'tracks.lyrics'
        )
        if (!provider) throw new Error('请安装这首歌曲所需的插件')

        // 缓存「原始」结构化歌词（不含过滤结果）。
        // 关键：过滤（grepLyricInfo / useStrictMode）是展示层偏好，会随设置变化，
        // 若把过滤后的结果写进缓存，用户一改设置就得重新联网取。
        // 因此这里只要求是「播放展示用」（非导出格式）且可缓存（非本地音乐），
        // 过滤照旧由渲染层做。
        const isDisplayLyric =
          useFormat === null && musicCacheService.isCacheable(songInfo)
        // 与音频、封面同一个 key：同一首歌的元信息只有一份，与音质无关。
        const lyricKey = isDisplayLyric ? musicCacheService.songCacheKey(songInfo) : ''
        if (isDisplayLyric) {
          let cached = await musicCacheService.getCachedLyricObject<CrLyric>(lyricKey)
          if (!hasLyricContent(cached)) {
            cached = await musicCacheService.getCachedLyricObject<CrLyric>(lyricMarkerKey(lyricKey))
          }
          if (cached && hasLyricContent(cached)) {
            return { crlyric: grepLyricInfo ? filterLyricInfo(cached, useStrictMode) : cached }
          }
        }

        const res = await provider.host.invokeV2Provider(currentSource, 'tracks.lyrics', [
          resource
            ? isProviderTrackRef(resource)
              ? targetAppTrackRef(resource, provider.host.getPluginInfo().id)
              : retargetTrackRef(resource, provider.host.getPluginInfo().id)
            : {
                pluginId: provider.host.getPluginInfo().id,
                providerId: currentSource,
                kind: 'track',
                id: String(songInfo.songmid || songInfo.hash || (songInfo as any).id),
                data: { song: songInfo }
              }
        ])
        if (useFormat !== null) {
          const builtin = exportBuiltinLyrics(res, useFormat)
          if (builtin) return builtin.text
          return (
            await provider.host.convertLyrics('export', {
              document: res,
              format: useFormat
            })
          ).text
        }
        // 与封面缓存一致：写一份「这首歌取过歌词」的标记。
        // 当插件返回空文档、或插件侧请求在并发下失败时，渲染层拿不到歌词就会
        // 守着同一个 inFlightMetadataKey 不再重试 —— 用户看到「这次播放没有歌词」，
        // 切走再切回来（inFlightMetadataKey 已换）才重新拉一次。
        // 有了标记，下一次请求可以直接绕过插件用缓存补齐。
        if (isDisplayLyric && hasLyricContent(res)) {
          musicCacheService.cacheLyricObject(lyricKey, res)
          musicCacheService.cacheLyricObject(lyricMarkerKey(lyricKey), res)
        }
        return { crlyric: grepLyricInfo ? filterLyricInfo(res, useStrictMode) : res }
      } catch (e: any) {
        return {
          error: '获取歌词失败 ' + (e.error || e.message || e)
        }
      }
    },

    async getHotSonglist() {
      const provider = requireV2('playlists.list')
      return v2Page(
        await provider.host.invokeV2Provider(source, 'playlists.list', [
          { pluginId: provider.pluginId, providerId: source, kind: 'playlist-category', id: 'hot' },
          '1'
        ])
      ) as PlaylistResult
    },
    async parseLyrics({ text, track, songInfo }: { text: string; track: any; songInfo?:GetLyricArg['songInfo'] }): Promise<any> {
      if(songInfo && interceptsLyrics()) return runLyrics(songInfo,()=>this.parseLyrics({text,track}))
      if (source === 'local') {
        const song = localMusicIndexService.getSongById(String(track?.id ?? ''))
        if (song?.path)
          return resolveLocalLyrics({
            audioPath: song.path,
            embedded: readTags(song.path, true).lrc || '',
            track: {
              pluginId: 'local.library',
              providerId: 'local',
              kind: 'track',
              id: String(track.id)
            },
            converters: pluginService.getLyricConverters().flatMap((host) =>
              (host.getDescriptor().lyricConverters).map((converter: any) => ({
                formats: converter.formats,
                parse: (request: import('@shiqianjiang/ceru-plugin-sdk').LyricParseRequest) =>
                  host.convertLyrics('parse', request, converter.id, 3000)
              }))
            )
          })
      }
      try {
        const local = parseLocalLyrics(text, track)
        if (local) return local
      } catch {
        /* Unsupported or malformed input can still be handled by a converter. */
      }
      const converter = pluginService.getLyricConverter()
      if (!converter) throw new Error('内嵌歌词已读取，请先使用支持歌词转换的插件后重试')
      return converter.convertLyrics('parse', { text, format: 'auto', track })
    },
    async exportLyrics({ document, format }: { document: any; format: string }): Promise<any> {
      const builtin = exportBuiltinLyrics(document, format)
      if (builtin) return builtin
      const converter = pluginService.getLyricConverter()
      if (!converter) throw new Error('请安装歌词转换插件')
      return converter.convertLyrics('export', { document, format })
    },

    async getPlaylistTags() {
      const provider = pluginService.getV2Provider(source, undefined, 'playlists.categories')
      if (!provider) throw new Error(`未安装提供「${source}」歌单分类的音源插件`)
      const result = await provider.host.invokeV2Provider(source, 'playlists.categories', [])
      const groups = new Map<string, any[]>()
      const hotTag: any[] = []
      for (const item of result.items) {
        const group = item.extensions?.group || item.subtitle || '分类'
        const tag = { id: item.ref.id, name: item.title }
        if (item.extensions?.hot || group === '热门') hotTag.push(tag)
        const list = groups.get(group) ?? []
        list.push(tag)
        groups.set(group, list)
      }
      return { tags: [...groups].map(([name, list]) => ({ name, list })), hotTag }
    },

    async getCategoryPlaylists({
      sortId = '',
      tagId = '',
      page = 1,
      limit = 30
    }: {
      sortId?: string
      tagId?: string
      page?: number
      limit?: number
    }) {
      const provider = pluginService.getV2Provider(source, undefined, 'playlists.list')
      if (!provider) throw new Error(`未安装提供「${source}」歌单的音源插件`)
      const res = await provider.host.invokeV2Provider(source, 'playlists.list', [
        {
          pluginId: provider.pluginId,
          providerId: source,
          kind: 'playlist-category',
          id: tagId || '全部',
          data: { sortId, limit },
          scope: 'provider'
        },
        String(page)
      ])
      return { category: { id: tagId || 'hot', name: tagId || '热门' }, ...v2Page(res) }
    },

    async getPlaylistDetail({ id, page, ref, cursor }: GetSongListDetailsArg) {
      if (ref) {
        assertResourceRef(ref)
        if (ref.kind !== 'playlist' || ref.id !== id || ref.providerId !== source)
          throw new Error('歌单资源与请求不匹配')
      }
      const provider = pluginService.getV2Provider(
        source,
        ref?.scope === 'provider' ? undefined : ref?.pluginId,
        'playlists.get'
      )
      if (!provider) throw new Error('未安装提供此歌单的插件，请先安装并启用原插件')
      const res = await provider.host.invokeV2Provider(source, 'playlists.get', [
        ref ?? {
          pluginId: provider.host.getPluginInfo().id,
          providerId: source,
          kind: 'playlist',
          id,
          scope: 'provider'
        },
        ref ? cursor : String(page)
      ])
      return v2Page(res) as PlaylistDetailResult
    },

    async downloadSingleSong(args: DownloadSingleSongArgs & {from?:string}) {
      const [result]=await enqueueDownloads([args],args.from,true)
      if(!result)return {cancelled:true,message:'下载已由插件取消'}
      if(result.success===false)throw Error(result.error)
      return result
    },

    async downloadBatchSongs({ tasks,from }: { tasks: DownloadSingleSongArgs[];from?:string }) {
      return enqueueDownloads(tasks,from)
    },

    async parsePlaylistId({ url }: { url: string }) {
      try {
        const provider = pluginService.getV2Action(source, 'playlist.parse')
        if (!provider) throw new Error('未安装歌单链接解析能力')
        return await provider.host.invokeV2Action('playlist.parse', { source, url })
      } catch (e: any) {
        return {
          error: '解析歌单链接失败 ' + (e.error || e.message || e)
        }
      }
    },

    async getPlaylistDetailById(id: string, page: number = 1) {
      try {
        const provider = requireV2('playlists.get')
        const result = await provider.host.invokeV2Provider(source, 'playlists.get', [
          { pluginId: provider.pluginId, providerId: source, kind: 'playlist', id },
          String(page)
        ])
        return v2Page(result)
      } catch (e: any) {
        return {
          error: '获取歌单详情失败 ' + (e.error || e.message || e)
        }
      }
    },
    async searchPlaylist({ keyword, page = 1, limit = 30, cursor }: SearchArg) {
      const provider = requireV2('playlists.search')
      const result = await provider.host.invokeV2Provider(source, 'playlists.search', [
        {
          query: keyword,
          kinds: ['playlist'],
          filters: {},
          cursor: cursor ?? (page > 1 ? String(page) : undefined),
          limit
        }
      ])
      return v2Page(result) as PlaylistResult
    },

    async getLeaderboards() {
      const provider = pluginService.getV2Provider(source, undefined, 'charts.list')
      if (!provider) throw new Error(`未安装提供「${source}」排行榜的音源插件`)
      const result = await provider.host.invokeV2Provider(source, 'charts.list', [])
      return (result?.items || []).map((item: any) => ({
        id: item.ref?.id,
        board_id: item.ref?.id,
        name: item.title,
        pic: item.chart?.artworkUrl,
        update_frequency: item.chart?.updateFrequency,
        source: item.ref.providerId
      }))
    },

    async getLeaderboardDetail({ id, page }: { id: string; page: number }) {
      const provider = pluginService.getV2Provider(source, undefined, 'charts.getTracks')
      if (!provider) throw new Error(`未安装提供「${source}」排行榜的音源插件`)
      const result = await provider.host.invokeV2Provider(source, 'charts.getTracks', [
        { pluginId: provider.pluginId, providerId: source, kind: 'chart', id, scope: 'provider' },
        String(page)
      ])
      return v2Page(result) as PlaylistDetailResult
    },
    // 热门评论
    async getHotComment({ songInfo, page = 1, limit = 100 }: GetCommentArg) {
      return optionalAction(
        'comments.hot',
        songInfo,
        {
          source,
          song: songInfo,
          page,
          limit
        },
        { source, comments: [], total: 0, page, limit, maxPage: 0 }
      )
    },
    // 最新评论
    async getComment({ songInfo, page = 1, limit = 20 }: GetCommentArg) {
      return optionalAction(
        'comments.get',
        songInfo,
        {
          source,
          song: songInfo,
          page,
          limit
        },
        { source, comments: [], total: 0, page, limit, maxPage: 0 }
      )
    },
    // 听歌识曲
    async recognize({ fp, duration }: { fp: string; duration: number }) {
      const provider = pluginService.getV2Action(source, 'recognize')
      if (!provider) throw new Error('未安装听歌识曲能力')
      return await provider.host.invokeV2Action('recognize', { source, fp, duration })
    },
    // 获取专辑列表
    async getAlbumList({ songInfo, page = 1, limit = 10 }: GetAlbumDetailArg) {
      const { provider, song, currentSource } = songActionTarget('album.list', songInfo)
      if (!provider) throw new Error('未安装专辑列表能力')
      return await provider.host.invokeV2Action('album.list', {
        source: currentSource,
        song,
        page,
        limit
      })
    }
  }
}
export default main
