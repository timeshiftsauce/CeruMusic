import { songKey, type MusicItem } from './musicItem'

/**
 * 歌单音源换写计划（issue #146「歌单音源体检」）。
 *
 * 换源会改变歌曲身份（source / songmid → 新的 songKey），但歌单内顺序与
 * 去重约束必须保持不变。该纯函数在「当前歌单歌曲快照」上计算替换结果：
 * - 按 songKey 定位（不依赖数组下标，允许写入前歌单被重新拉取过）；
 * - 若替换后的 songKey 与歌单内其它歌曲重复，跳过该条（避免 INSERT OR IGNORE
 *   在主进程静默丢行、或位置错乱）；
 * - 顺序即为结果数组顺序，可直接交给主进程 songlist:replace-songs 落库。
 */
export type SwapSkipReason = 'not_found' | 'duplicate' | 'same_song' | 'invalid'

export interface SourceSwap {
  /** 被替换歌曲的 songKey（稳定身份） */
  key: string
  /** 替换后的歌曲（新音源 / 新 songmid） */
  song: MusicItem
}

export interface SourceSwapOutcome {
  key: string
  /** 命中时的原下标；not_found 时为 -1 */
  index: number
  applied: boolean
  skipped?: SwapSkipReason
}

export interface SourceSwapPlan {
  /** 完整新歌单（顺序与原快照一致，仅被应用的替换发生改变） */
  songs: MusicItem[]
  outcomes: SourceSwapOutcome[]
}

export function planSourceSwaps(
  current: readonly MusicItem[],
  swaps: readonly SourceSwap[]
): SourceSwapPlan {
  const songs = current.slice()
  const outcomes: SourceSwapOutcome[] = []
  for (const swap of swaps) {
    const index = songs.findIndex((song) => songKey(song) === swap.key)
    if (index === -1) {
      outcomes.push({ key: swap.key, index: -1, applied: false, skipped: 'not_found' })
      continue
    }
    let next: MusicItem
    try {
      next = normalizeSwapSong(swap.song)
    } catch {
      outcomes.push({ key: swap.key, index, applied: false, skipped: 'invalid' })
      continue
    }
    const nextKey = songKey(next)
    if (nextKey === swap.key) {
      outcomes.push({ key: swap.key, index, applied: false, skipped: 'same_song' })
      continue
    }
    const clash = songs.findIndex((song, i) => i !== index && songKey(song) === nextKey)
    if (clash !== -1) {
      outcomes.push({ key: swap.key, index, applied: false, skipped: 'duplicate' })
      continue
    }
    songs[index] = next
    outcomes.push({ key: swap.key, index, applied: true })
  }
  return { songs, outcomes }
}

function normalizeSwapSong(song: MusicItem) {
  // 与主进程 replaceSongs 的 normalizeMusicItem 保持一致的口径：写回前先规范化。
  // 延迟 import 无法在纯函数里使用顶部导入外的运行时校验，直接浅拷贝并校验关键字段。
  const next = { ...song }
  if (typeof next.source !== 'string' || !next.source.trim()) throw new Error('缺少 source')
  if (next.songmid === null || next.songmid === undefined || !String(next.songmid).trim())
    throw new Error('缺少 songmid')
  return next
}
