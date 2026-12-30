import { ref } from 'vue'
import type { MusicItem } from '@common/musicItem'
import {
  checkSongSource,
  createCheckContext,
  probeErrorLabel,
  type SongCheckResult
} from '@renderer/utils/audio/playlistSourceCheck'

/**
 * 歌单音源体检编排（issue #146）。
 *
 * 有限并发 + 可取消 + 进度回调。某首歌抛错（如取消）不拖垮整轮：
 * abort 时直接终止；其余错误记入结果。
 */
export type CheckPhase = 'idle' | 'running' | 'done' | 'cancelled' | 'error'

export interface CheckProgress {
  done: number
  total: number
  current?: string
  skipped: number
}

export function usePlaylistSourceCheck(concurrency = 4) {
  const phase = ref<CheckPhase>('idle')
  const progress = ref<CheckProgress>({ done: 0, total: 0, skipped: 0 })
  const results = ref<SongCheckResult[]>([])
  let abort: AbortController | undefined

  async function run(songs: readonly MusicItem[]) {
    abort?.abort()
    const controller = new AbortController()
    abort = controller
    const ctx = createCheckContext(abort.signal)
    phase.value = 'running'
    progress.value = { done: 0, total: songs.length, skipped: 0 }
    results.value = []

    let cursor = 0
    async function worker() {
      while (cursor < songs.length && !abort?.signal.aborted) {
        const index = cursor++
        const song = songs[index]
        progress.value.current = `${song.name ?? '?'} - ${song.singer ?? ''}`
        try {
          const result = await checkSongSource(song, ctx)
          results.value.push(result)
          if (result.skipped) progress.value.skipped++
        } catch (error) {
          if (abort?.signal.aborted) break
          results.value.push({
            key: '',
            song,
            verdict: 'unsuitable',
            original: { usable: false, latencyMs: 0, source: song.source, error: '检测失败' },
            candidates: [],
            platformNotes: [
              { source: song.source, reason: (error as Error)?.message || '未知错误' }
            ],
            decision: { verdict: 'unsuitable', alternatives: [], reason: 'all_failed' }
          })
          progress.value.skipped++
        } finally {
          progress.value.done++
        }
      }
    }

    const workers = Array.from(
      { length: Math.max(1, Math.min(concurrency, songs.length || 1)) },
      () => worker()
    )
    await Promise.all(workers)
    phase.value = abort?.signal.aborted ? 'cancelled' : 'done'
  }

  function cancel() {
    abort?.abort()
    if (phase.value === 'running') phase.value = 'cancelled'
  }

  return { phase, progress, results, run, cancel, probeErrorLabel }
}
