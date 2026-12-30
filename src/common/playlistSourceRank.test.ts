import { describe, expect, it } from '@jest/globals'
import { decideSource, rankUsableCandidates, type SourceCandidate } from './playlistSourceRank'

function candidate(partial: Partial<SourceCandidate> = {}): SourceCandidate {
  const { probe, ...rest } = partial
  return {
    key: 'key',
    source: 'wy',
    isOriginal: false,
    probe: { usable: true, latencyMs: 100, ...probe },
    ...rest
  } as SourceCandidate
}

describe('rankUsableCandidates', () => {
  it('过滤不可用候选', () => {
    const ranked = rankUsableCandidates([
      candidate({ key: 'ok', probe: { usable: true, latencyMs: 300 } }),
      candidate({ key: 'bad', probe: { usable: false, latencyMs: 100 } })
    ])
    expect(ranked.map((item) => item.key)).toEqual(['ok'])
  })

  it('延迟升序，其次音质偏好，最后匹配分', () => {
    const ranked = rankUsableCandidates([
      candidate({
        key: 'slow',
        probe: { usable: true, latencyMs: 500, qualityPreference: 5 },
        matchScore: 1.2
      }),
      candidate({
        key: 'fastLowQ',
        probe: { usable: true, latencyMs: 200, qualityPreference: 1 },
        matchScore: 0.7
      }),
      candidate({
        key: 'fastHighQ',
        probe: { usable: true, latencyMs: 200, qualityPreference: 5 },
        matchScore: 0.7
      }),
      candidate({
        key: 'fastHighQBest',
        probe: { usable: true, latencyMs: 200, qualityPreference: 5 },
        matchScore: 1.0
      })
    ])
    expect(ranked.map((item) => item.key)).toEqual([
      'fastHighQBest',
      'fastHighQ',
      'fastLowQ',
      'slow'
    ])
  })
})

describe('decideSource', () => {
  const original = (usable: boolean, latencyMs = 1000) =>
    candidate({ isOriginal: true, source: 'wy', key: 'orig', probe: { usable, latencyMs } })

  it('原曲可用且无显著更快候选 → keep', () => {
    const decision = decideSource(original(true, 900), [
      candidate({ key: 'c1', probe: { usable: true, latencyMs: 800 } })
    ])
    expect(decision.verdict).toBe('keep')
    expect(decision.choice).toBeUndefined()
    expect(decision.alternatives.map((item) => item.key)).toEqual(['c1'])
  })

  it('候选比原曲快出 grace（200ms）以上 → switch', () => {
    const decision = decideSource(original(true, 900), [
      candidate({ key: 'c1', probe: { usable: true, latencyMs: 600 } })
    ])
    expect(decision.verdict).toBe('switch')
    expect(decision.choice?.key).toBe('c1')
  })

  it('候选不可用时即使更快也不换', () => {
    const decision = decideSource(original(true, 900), [
      candidate({ key: 'c1', probe: { usable: false, latencyMs: 100 } })
    ])
    expect(decision.verdict).toBe('keep')
  })

  it('原曲不可用且有可用候选 → switch 到最优候选', () => {
    const decision = decideSource(original(false), [
      candidate({ key: 'slow', probe: { usable: true, latencyMs: 600 } }),
      candidate({ key: 'fast', probe: { usable: true, latencyMs: 300 } })
    ])
    expect(decision.verdict).toBe('switch')
    expect(decision.choice?.key).toBe('fast')
    expect(decision.alternatives.map((item) => item.key)).toEqual(['slow'])
  })

  it('原曲不可用且无任何候选 → unsuitable/no_candidates', () => {
    const decision = decideSource(original(false), [])
    expect(decision.verdict).toBe('unsuitable')
    expect(decision.reason).toBe('no_candidates')
  })

  it('原曲不可用、候选全失败 → unsuitable/all_failed', () => {
    const decision = decideSource(original(false), [
      candidate({ probe: { usable: false, latencyMs: 1000, error: 'timeout' } })
    ])
    expect(decision.verdict).toBe('unsuitable')
    expect(decision.reason).toBe('all_failed')
  })

  it('原曲不可用、候选全部限流 → unsuitable/all_throttled', () => {
    const decision = decideSource(original(false), [
      candidate({ probe: { usable: false, latencyMs: 1000, error: 'throttled' } })
    ])
    expect(decision.reason).toBe('all_throttled')
  })
})
