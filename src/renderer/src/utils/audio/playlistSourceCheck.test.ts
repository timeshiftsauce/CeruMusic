import { describe, expect, it, jest } from '@jest/globals'
import { desktopBridge } from '@renderer/services/desktopBridge'
import type { MusicItem } from '@common/musicItem'
import { getSongRealUrl } from '@renderer/utils/playlist/playlistManager'
import {
  checkSongSource,
  createCheckContext,
  probeErrorLabel
} from '@renderer/utils/audio/playlistSourceCheck'

// —— 与 playbackFallback.test.ts 相同的 mock 栈 ——
let settings: any = {}
jest.mock('@renderer/store/Settings', () => ({
  useSettingsStore: () => ({ settings })
}))
jest.mock('@renderer/store/LocalUserDetail', () => ({
  LocalUserDetailStore: () => ({ userInfo: {}, userSource: { quality: 'flac' } })
}))
jest.mock('@renderer/services/pluginState', () => ({
  activePluginContributions: {
    value: [
      {
        pluginId: 'a',
        descriptor: { name: 'A', providers: [{ id: 'one', qualities: ['128k', '320k', 'flac'] }] },
        providerMethods: { one: ['tracks.resolve'] }
      },
      {
        pluginId: 'b',
        descriptor: { name: 'B', providers: [{ id: 'two', qualities: ['flac'] }] },
        providerMethods: { two: ['tracks.resolve', 'tracks.search'] }
      }
    ]
  }
}))
let nextUrl = 'blob:probe-ok'
let failWith: { error?: string; blockPlugin?: boolean; pluginId?: string } | undefined
let failCandidate: { error?: string; blockPlugin?: boolean; pluginId?: string } | undefined
jest.mock('@renderer/utils/playlist/playlistManager', () => ({
  getSongRealUrl: jest.fn(async (_song: any, playback?: any) => {
    const fail = _song.source === 'one' ? failWith : failCandidate
    if (fail) {
      playback?.report({
        error: fail.error,
        blockPlugin: fail.blockPlugin,
        pluginId: fail.pluginId
      })
      throw new Error(fail.error ?? 'blocked')
    }
    playback?.report({ url: nextUrl, source: _song.source })
    return nextUrl
  })
}))
jest.mock('@renderer/services/desktopBridge', () => ({
  desktopBridge: { api: { music: { requestSdk: jest.fn() } } }
}))

const baseSong: MusicItem = {
  songmid: '1',
  name: 'Song',
  singer: 'Artist',
  source: 'one',
  albumName: '',
  albumId: '',
  interval: '03:00',
  img: '',
  lrc: null
}
const search = jest.mocked(desktopBridge.api.music.requestSdk)
const resolveUrl = jest.mocked(getSongRealUrl)

beforeEach(() => {
  settings = {}
  nextUrl = 'blob:probe-ok'
  failWith = undefined
  failCandidate = undefined
  search.mockReset()
  resolveUrl.mockClear()
})

describe('probeErrorLabel', () => {
  it('映射常见失败原因为用户可读短语', () => {
    expect(probeErrorLabel('throttled')).toBe('插件限流中')
    expect(probeErrorLabel('resolve 超时')).toBe('解析超时')
    expect(probeErrorLabel('非音频响应')).toBe('返回非音频内容')
    expect(probeErrorLabel('缺少插件权限')).toBe('缺少插件权限')
    expect(probeErrorLabel('未安装提供该音源的插件')).toBe('未安装对应插件')
    expect(probeErrorLabel('')).toBe('')
  })
})

describe('checkSongSource', () => {
  it('本地歌曲直接跳过，不发任何解析请求', async () => {
    const result = await checkSongSource({ ...baseSong, source: 'local' }, createCheckContext())
    expect(result.skipped).toBe('local')
    expect(result.verdict).toBe('keep')
    expect(resolveUrl).not.toHaveBeenCalled()
  })

  it('当前源可用 → keep，且不做跨平台搜索', async () => {
    const result = await checkSongSource(baseSong, createCheckContext())
    expect(result.verdict).toBe('keep')
    expect(result.original.usable).toBe(true)
    expect(search).not.toHaveBeenCalled()
  })

  it('当前源失败 → 搜索候选并实测，命中可用候选 → switch', async () => {
    failWith = { error: '无法解析' }
    search.mockResolvedValue({
      list: [{ songmid: '2', name: 'Song', singer: 'Artist', interval: '03:00', source: 'two' }]
    })
    const result = await checkSongSource(baseSong, createCheckContext())
    expect(search).toHaveBeenCalledWith(
      'search',
      expect.objectContaining({ source: 'two', ownerId: 'b' })
    )
    expect(result.verdict).toBe('switch')
    expect(result.decision.choice.source).toBe('two')
    expect(result.decision.choice.song.songmid).toBe('2')
  })

  it('当前源失败且候选全部解析失败 → unsuitable/all_failed', async () => {
    failWith = { error: '无法解析' }
    failCandidate = { error: '无法解析' }
    search.mockResolvedValue({
      list: [{ songmid: '2', name: 'Song', singer: 'Artist', interval: '03:00', source: 'two' }]
    })
    const ctx = createCheckContext()
    const result = await checkSongSource(baseSong, ctx)
    expect(result.verdict).toBe('unsuitable')
    expect(result.decision.reason).toBe('all_failed')
  })

  it('候选插件被封禁时跳过搜索 → unsuitable/no_candidates', async () => {
    failWith = { error: '无法解析' }
    const ctx = createCheckContext()
    ctx.blockedPlugins.add('b')
    const result = await checkSongSource(baseSong, ctx)
    expect(search).not.toHaveBeenCalled()
    expect(result.verdict).toBe('unsuitable')
    expect(result.decision.reason).toBe('no_candidates')
  })

  it('插件报告限流时记录 throttled 并进入封禁集合（供本轮退避）', async () => {
    failWith = { error: '请求过于频繁', blockPlugin: true, pluginId: 'a' }
    search.mockResolvedValue({ list: [] })
    const ctx = createCheckContext()
    const result = await checkSongSource(baseSong, ctx)
    expect(result.original.error).toBe('throttled')
    expect(ctx.blockedPlugins.has('a')).toBe(true)
    expect(result.platformNotes.some((note) => note.reason === '当前源插件限流')).toBe(true)
  })
})
