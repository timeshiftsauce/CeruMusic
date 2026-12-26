import { describe, expect, it } from '@jest/globals'
import { songKey, type MusicItem } from './musicItem'
import { planSourceSwaps, type SourceSwap } from './playlistSourceSwaps'

function song(source: string, songmid: string | number, name = '曲'): MusicItem {
  return {
    songmid,
    source,
    name,
    singer: '歌手',
    albumName: '',
    albumId: '',
    interval: '03:00',
    img: '',
    lrc: null
  }
}

function swap(key: string, song: MusicItem): SourceSwap {
  return { key, song }
}

describe('planSourceSwaps', () => {
  const a = song('wy', 'a', '甲')
  const b = song('wy', 'b', '乙')
  const c = song('wy', 'c', '丙')

  it('按 songKey 原位替换，保持顺序', () => {
    const songs = [a, b, c]
    const mid = song('tx', 'b2', '乙-新源')
    const plan = planSourceSwaps(songs, [swap(songKey(b), mid)])
    expect(plan.songs.map((item) => item.name)).toEqual(['甲', '乙-新源', '丙'])
    expect(plan.outcomes).toEqual([{ key: songKey(b), index: 1, applied: true }])
    // 原始快照不被修改
    expect(songs[1]).toBe(b)
  })

  it('替换目标与歌单内已有歌曲重复时跳过', () => {
    const songs = [a, b, c]
    const plan = planSourceSwaps(songs, [swap(songKey(b), a)])
    expect(plan.songs).toEqual([a, b, c])
    expect(plan.outcomes[0]).toMatchObject({
      key: songKey(b),
      index: 1,
      applied: false,
      skipped: 'duplicate'
    })
  })

  it('替换为同一首歌（songKey 相同）视为空操作', () => {
    const songs = [a, b, c]
    const clone = { ...b, name: '乙-改歌名而已' }
    const plan = planSourceSwaps(songs, [swap(songKey(b), clone)])
    expect(plan.outcomes[0]).toMatchObject({ skipped: 'same_song' })
    expect(plan.songs[1]).toBe(b) // 未动原对象
  })

  it('找不到对应歌曲时记为 not_found', () => {
    const songs = [a, b]
    const plan = planSourceSwaps(songs, [swap('不存在的key', c)])
    expect(plan.outcomes).toEqual([
      { key: '不存在的key', index: -1, applied: false, skipped: 'not_found' }
    ])
    expect(plan.songs).toEqual([a, b])
  })

  it('缺少 source/songmid 的替换视为 invalid', () => {
    const songs = [a]
    const plan = planSourceSwaps(songs, [swap(songKey(a), { ...a, source: '' } as MusicItem)])
    expect(plan.outcomes[0]).toMatchObject({ skipped: 'invalid' })
  })

  it('多条替换依次生效，且互相能看到前一条的重复冲突', () => {
    const songs = [a, b, c]
    const bToC = song('tx', 'c', '乙假丙') // 与 c 同 songmid 同 source？不, tx/c 为不同 key
    const cToB = song('tx', 'b', '丙假乙')
    const plan = planSourceSwaps(songs, [swap(songKey(b), bToC), swap(songKey(c), cToB)])
    expect(plan.outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(plan.songs.map((item) => item.name)).toEqual(['甲', '乙假丙', '丙假乙'])
  })
})
