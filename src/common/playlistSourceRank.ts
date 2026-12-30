/**
 * 歌单音源体检的纯排序与决策（issue #146）。
 *
 * 与渲染层无关，便于单测；探测结果由调用方（检测引擎）填入。
 */
export interface SourceProbe {
  /** 是否可用（解析成功且媒体探测通过） */
  usable: boolean
  /** 可用时的总延迟（解析 + 媒体首包），单位 ms */
  latencyMs: number
  /** 实际使用的音质（用于展示与比较） */
  quality?: string
  /** 音质偏好值：越大越优（调用方按 qualityOrder 折算，下标越靠后值越大） */
  qualityPreference?: number
  /** 失败原因（用于「无合适音源」分组展示） */
  error?: string
}

export interface SourceCandidate {
  /** 歌曲身份：推荐结果的 songKey（原曲 probe 时为原 key） */
  key: string
  source: string
  isOriginal: boolean
  /** 候选相对原曲的元信息匹配分（0..~1.2）；原曲条目可省略 */
  matchScore?: number
  probe: SourceProbe
}

export type SourceVerdict = 'keep' | 'switch' | 'unsuitable'
export type UnsuitableReason = 'no_candidates' | 'all_failed' | 'all_throttled'

export interface SourceDecision {
  verdict: SourceVerdict
  /** verdict === 'switch' 时的推荐条目 */
  choice?: SourceCandidate
  /** 备选条目（已排序，最多 3 个） */
  alternatives: SourceCandidate[]
  /** verdict === 'unsuitable' 的原因 */
  reason?: UnsuitableReason
}

export interface SourceDecisionOptions {
  /** 候选延迟比原曲快出该值以上才建议换源，避免无意义抖动 */
  latencyGraceMs?: number
}

/** 可用隔离线：可用性 > 延迟 > 音质 > 匹配分 */
export function rankUsableCandidates(candidates: readonly SourceCandidate[]): SourceCandidate[] {
  return candidates
    .filter((candidate) => candidate.probe.usable)
    .sort((a, b) => {
      if (a.probe.latencyMs !== b.probe.latencyMs) return a.probe.latencyMs - b.probe.latencyMs
      const qa = a.probe.qualityPreference ?? 0
      const qb = b.probe.qualityPreference ?? 0
      if (qa !== qb) return qb - qa
      return (b.matchScore ?? 0) - (a.matchScore ?? 0)
    })
}

export function decideSource(
  original: SourceCandidate,
  candidates: readonly SourceCandidate[],
  options: SourceDecisionOptions = {}
): SourceDecision {
  const grace = options.latencyGraceMs ?? 200
  const ranked = rankUsableCandidates(candidates)

  if (original.probe.usable) {
    // 延迟接近（差距不超过 grace）时优先保留原音源
    const better = ranked.find(
      (candidate) => candidate.probe.latencyMs < original.probe.latencyMs - grace
    )
    if (!better) return { verdict: 'keep', alternatives: ranked.slice(0, 3) }
    return { verdict: 'switch', choice: better, alternatives: ranked.slice(0, 3) }
  }

  const choice = ranked[0]
  if (choice) return { verdict: 'switch', choice, alternatives: ranked.slice(1, 4) }
  // 无可用候选：区分「根本没搜到候选」与「有候选但全部探测失败」
  if (!candidates.length)
    return { verdict: 'unsuitable', alternatives: [], reason: 'no_candidates' }
  const throttled = candidates.filter((candidate) => candidate.probe.error === 'throttled').length
  const reason: UnsuitableReason =
    throttled > 0 && throttled === candidates.length ? 'all_throttled' : 'all_failed'
  return { verdict: 'unsuitable', alternatives: [], reason }
}
