import type { MusicItem } from '@common/musicItem'
import { planSourceSwaps, type SourceSwap } from '@common/playlistSourceSwaps'
import { desktopBridge } from '@renderer/services/desktopBridge'

/** 全量写回只允许使用成功读取的完整歌单，不能回退到检测用的过滤快照。 */
export async function applyPlaylistSourceSwaps(playlistId: string, swaps: SourceSwap[]) {
  let snapshot: MusicItem[]
  try {
    const response = await desktopBridge.api.songList.getSongs(playlistId)
    if (!response?.success || !Array.isArray(response.data)) {
      throw new Error('读取歌单失败')
    }
    snapshot = structuredClone(response.data)
  } catch {
    throw new Error('读取歌单失败，未写回')
  }

  const plan = planSourceSwaps(snapshot, swaps)
  if (plan.outcomes.some((outcome) => outcome.applied)) {
    const response = await desktopBridge.api.songList.replaceSongs(playlistId, plan.songs)
    if (!response?.success) throw new Error(response?.error || '写回歌单失败')
  }
  return { snapshot, plan }
}
