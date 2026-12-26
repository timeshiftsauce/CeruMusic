import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { songKey, type MusicItem } from '@common/musicItem'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { applyPlaylistSourceSwaps } from './playlistSourceWriteback'

jest.mock('@renderer/services/desktopBridge', () => ({
  desktopBridge: { api: { songList: { getSongs: jest.fn(), replaceSongs: jest.fn() } } }
}))

const read = jest.mocked(desktopBridge.api.songList.getSongs)
const replace = jest.mocked(desktopBridge.api.songList.replaceSongs)

function song(source: string, songmid: string): MusicItem {
  return {
    source,
    songmid,
    name: songmid,
    singer: '',
    albumName: '',
    albumId: '',
    interval: '',
    img: '',
    lrc: null
  }
}

const local = song('local', 'offline')
const original = song('wy', 'old')
const replacement = song('tx', 'new')
const added = song('wy', 'later')
const swaps = [{ key: songKey(original), song: replacement }]

beforeEach(() => {
  read.mockReset()
  replace.mockReset()
  replace.mockResolvedValue({ success: true })
})

describe('applyPlaylistSourceSwaps', () => {
  it('读取异常时拒绝写回', async () => {
    read.mockRejectedValue(new Error('read failed'))
    await expect(applyPlaylistSourceSwaps('playlist', swaps)).rejects.toThrow('读取歌单失败')
    expect(replace).not.toHaveBeenCalled()
  })

  it('读取返回失败或非数组时拒绝写回', async () => {
    for (const response of [
      { success: false, data: [original] },
      { success: true, data: null }
    ]) {
      read.mockResolvedValueOnce(response)
      await expect(applyPlaylistSourceSwaps('playlist', swaps)).rejects.toThrow('读取歌单失败')
    }
    expect(replace).not.toHaveBeenCalled()
  })

  it('成功读取空列表时不恢复已删除的歌曲', async () => {
    read.mockResolvedValue({ success: true, data: [] })
    const { snapshot, plan } = await applyPlaylistSourceSwaps('playlist', swaps)
    expect(snapshot).toEqual([])
    expect(plan.songs).toEqual([])
    expect(plan.outcomes[0]).toMatchObject({ applied: false, skipped: 'not_found' })
    expect(replace).not.toHaveBeenCalled()
  })

  it('只使用完整的新快照，原位换源并保留本地歌曲和新增歌曲', async () => {
    const current = [local, original, added]
    read.mockResolvedValue({ success: true, data: current })
    const { snapshot, plan } = await applyPlaylistSourceSwaps('playlist', swaps)
    expect(read).toHaveBeenCalledWith('playlist')
    expect(replace).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('playlist', [local, replacement, added])
    expect(snapshot).toEqual(current)
    expect(snapshot).not.toBe(current)
    expect(plan.songs).toEqual([local, replacement, added])
    expect(current).toEqual([local, original, added])
  })

  it('没有可应用建议时不写回', async () => {
    read.mockResolvedValue({ success: true, data: [local, added] })
    const { plan } = await applyPlaylistSourceSwaps('playlist', swaps)
    expect(plan.songs).toEqual([local, added])
    expect(replace).not.toHaveBeenCalled()
  })

  it('写回失败时抛出错误，不返回成功的应用结果', async () => {
    read.mockResolvedValue({ success: true, data: [local, original] })
    replace.mockResolvedValue({ success: false, error: 'write failed' })
    await expect(applyPlaylistSourceSwaps('playlist', swaps)).rejects.toThrow('write failed')
  })
})
