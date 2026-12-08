export const HOST_API_VERSION = '3.2.0'
export const HOST_LOGIC_RUNTIME = 'ceru-js@1'

export interface PluginRequirements {
  appVersion?: string
  hostApi?: string
  logicRuntime?: string
}

export interface HostEnvironment {
  appVersion: string
  hostApi: string
  logicRuntime: string
}

export interface CompatibilityCheckItem {
  key: 'appVersion' | 'hostApi' | 'logicRuntime'
  label: string
  required: string
  current: string
  satisfied: boolean
}

export interface CompatibilityBadge {
  kind: 'appVersion' | 'hostApi' | 'logicRuntime'
  label: string
  ok: boolean
}

export interface PluginCompatibilityResult {
  compatible: boolean
  checks: CompatibilityCheckItem[]
  reasons: string[]
  shortReason?: string
  badges: CompatibilityBadge[]
}

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: (string | number)[]
}

interface Comparator {
  op: '=' | '>' | '>=' | '<' | '<='
  ver: ParsedSemver
  any?: boolean
}

const SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z.-]+)?$/

const PARTIAL_RE =
  /^(>=|<=|>|<|=)?\s*v?(x|X|\*|0|[1-9]\d*)(?:\.(x|X|\*|0|[1-9]\d*)(?:\.(x|X|\*|0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z.-]+)?)?)?$/

function parsePrerelease(raw?: string): (string | number)[] {
  if (!raw) return []
  return raw.split('.').map((part) => (/^(?:0|[1-9]\d*)$/.test(part) ? Number(part) : part))
}

export function parseSemver(input: string): ParsedSemver | null {
  if (typeof input !== 'string') return null
  const match = SEMVER_RE.exec(input.trim())
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (![major, minor, patch].every(Number.isSafeInteger)) return null
  return {
    major,
    minor,
    patch,
    prerelease: parsePrerelease(match[4])
  }
}

export function isValidSemver(input: string): boolean {
  return parseSemver(input) !== null
}

export function compareSemverParsed(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  const preA = a.prerelease
  const preB = b.prerelease
  if (!preA.length && !preB.length) return 0
  if (!preA.length) return 1
  if (!preB.length) return -1
  const len = Math.min(preA.length, preB.length)
  for (let i = 0; i < len; i++) {
    const x = preA[i]
    const y = preB[i]
    if (x === y) continue
    const xNum = typeof x === 'number'
    const yNum = typeof y === 'number'
    if (xNum !== yNum) return xNum ? -1 : 1
    return x < y ? -1 : 1
  }
  return preA.length - preB.length
}

const isWildcard = (token?: string) =>
  token === undefined || token === '*' || token === 'x' || token === 'X'

function ver(
  major: number,
  minor: number,
  patch: number,
  prerelease: (string | number)[] = []
): ParsedSemver {
  return { major, minor, patch, prerelease }
}

function zeroPre(major: number, minor: number, patch: number): ParsedSemver {
  return ver(major, minor, patch, [0])
}

function parseTilde(body: string): Comparator[] | null {
  const m = PARTIAL_RE.exec(body)
  if (!m || m[1]) return null
  const [, , maj, min, pat, pre] = m
  if (isWildcard(maj)) return [{ op: '>=', ver: ver(0, 0, 0), any: true }]
  const major = Number(maj)
  if (isWildcard(min)) {
    return [
      { op: '>=', ver: ver(major, 0, 0) },
      { op: '<', ver: zeroPre(major + 1, 0, 0) }
    ]
  }
  const minor = Number(min)
  const patch = isWildcard(pat) ? 0 : Number(pat)
  return [
    { op: '>=', ver: ver(major, minor, patch, parsePrerelease(pre)) },
    { op: '<', ver: zeroPre(major, minor + 1, 0) }
  ]
}

function parseCaret(body: string): Comparator[] | null {
  const m = PARTIAL_RE.exec(body)
  if (!m || m[1]) return null
  const [, , maj, min, pat, pre] = m
  if (isWildcard(maj)) return [{ op: '>=', ver: ver(0, 0, 0), any: true }]
  const major = Number(maj)
  if (isWildcard(min)) {
    return [
      { op: '>=', ver: ver(major, 0, 0) },
      { op: '<', ver: zeroPre(major + 1, 0, 0) }
    ]
  }
  const minor = Number(min)
  if (isWildcard(pat)) {
    const upper = major > 0 ? zeroPre(major + 1, 0, 0) : zeroPre(0, minor + 1, 0)
    return [
      { op: '>=', ver: ver(major, minor, 0) },
      { op: '<', ver: upper }
    ]
  }
  const patch = Number(pat)
  const lower = ver(major, minor, patch, parsePrerelease(pre))
  const upper =
    major > 0
      ? zeroPre(major + 1, 0, 0)
      : minor > 0
        ? zeroPre(0, minor + 1, 0)
        : zeroPre(0, 0, patch + 1)
  return [
    { op: '>=', ver: lower },
    { op: '<', ver: upper }
  ]
}

function parseHyphen(left: string, right: string): Comparator[] | null {
  const lm = PARTIAL_RE.exec(left)
  const rm = PARTIAL_RE.exec(right)
  if (!lm || !rm || lm[1] || rm[1]) return null
  const [, , lMaj, lMin, lPat, lPre] = lm
  const [, , rMaj, rMin, rPat, rPre] = rm
  const lower: Comparator = isWildcard(lMaj)
    ? { op: '>=', ver: ver(0, 0, 0), any: true }
    : {
        op: '>=',
        ver: ver(
          Number(lMaj),
          isWildcard(lMin) ? 0 : Number(lMin),
          isWildcard(lPat) ? 0 : Number(lPat),
          parsePrerelease(lPre)
        )
      }
  if (isWildcard(rMaj)) return [lower]
  const rMajor = Number(rMaj)
  if (isWildcard(rMin)) {
    return [lower, { op: '<', ver: zeroPre(rMajor + 1, 0, 0) }]
  }
  const rMinor = Number(rMin)
  if (isWildcard(rPat)) {
    return [lower, { op: '<', ver: zeroPre(rMajor, rMinor + 1, 0) }]
  }
  return [
    lower,
    { op: '<=', ver: ver(rMajor, rMinor, Number(rPat), parsePrerelease(rPre)) }
  ]
}

function parseSimpleToken(token: string): Comparator[] | null {
  if (token.startsWith('~')) return parseTilde(token.slice(1).trim())
  if (token.startsWith('^')) return parseCaret(token.slice(1).trim())
  const m = PARTIAL_RE.exec(token)
  if (!m) return null
  const op = (m[1] || '') as '' | '=' | '>' | '>=' | '<' | '<='
  const [, , maj, min, pat, pre] = m
  const hasWildcard = isWildcard(maj) || isWildcard(min) || isWildcard(pat)
  if (hasWildcard) {
    if (pre) return null
    if (isWildcard(maj)) {
      if (op === '>' || op === '<') return [{ op: '<', ver: zeroPre(0, 0, 0) }]
      return [{ op: '>=', ver: ver(0, 0, 0), any: true }]
    }
    const major = Number(maj)
    if (isWildcard(min)) {
      if (!op || op === '=') {
        return [
          { op: '>=', ver: ver(major, 0, 0) },
          { op: '<', ver: zeroPre(major + 1, 0, 0) }
        ]
      }
      if (op === '>=') return [{ op: '>=', ver: ver(major, 0, 0) }]
      if (op === '>') return [{ op: '>=', ver: ver(major + 1, 0, 0) }]
      if (op === '<') return [{ op: '<', ver: zeroPre(major, 0, 0) }]
      if (op === '<=') return [{ op: '<', ver: zeroPre(major + 1, 0, 0) }]
    }
    const minor = Number(min)
    if (!op || op === '=') {
      return [
        { op: '>=', ver: ver(major, minor, 0) },
        { op: '<', ver: zeroPre(major, minor + 1, 0) }
      ]
    }
    if (op === '>=') return [{ op: '>=', ver: ver(major, minor, 0) }]
    if (op === '>') return [{ op: '>=', ver: ver(major, minor + 1, 0) }]
    if (op === '<') return [{ op: '<', ver: zeroPre(major, minor, 0) }]
    if (op === '<=') return [{ op: '<', ver: zeroPre(major, minor + 1, 0) }]
  }
  const target = ver(Number(maj), Number(min), Number(pat), parsePrerelease(pre))
  return [{ op: op || '=', ver: target }]
}

function parseComparatorSet(clause: string): Comparator[] | null {
  const normalized = clause
    .trim()
    .replace(/([><=~^])\s+/g, '$1')
  if (!normalized) return [{ op: '>=', ver: ver(0, 0, 0), any: true }]
  const tokens = normalized.split(/\s+/)
  const comparators: Comparator[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i + 1] === '-' && tokens[i + 2] !== undefined) {
      const hyphen = parseHyphen(tokens[i], tokens[i + 2])
      if (!hyphen) return null
      comparators.push(...hyphen)
      i += 2
      continue
    }
    const parsed = parseSimpleToken(tokens[i])
    if (!parsed) return null
    comparators.push(...parsed)
  }
  return comparators.length ? comparators : null
}

function parseRange(range: string): Comparator[][] | null {
  if (typeof range !== 'string') return null
  const trimmed = range.trim()
  if (!trimmed || trimmed.length > 128) return null
  const branches = trimmed.split('||')
  const sets: Comparator[][] = []
  for (const branch of branches) {
    if (!branch.trim() && branches.length > 1) return null
    const set = parseComparatorSet(branch)
    if (!set) return null
    sets.push(set)
  }
  return sets.length ? sets : null
}

export function isValidSemverRange(range: string): boolean {
  return parseRange(range) !== null
}

function matchComparator(version: ParsedSemver, comp: Comparator): boolean {
  if (comp.any) return !version.prerelease.length
  const cmp = compareSemverParsed(version, comp.ver)
  switch (comp.op) {
    case '=':
      return cmp === 0
    case '>':
      return cmp > 0
    case '>=':
      return cmp >= 0
    case '<':
      return cmp < 0
    case '<=':
      return cmp <= 0
  }
}

export function satisfiesSemver(version: string, range: string): boolean {
  const parsedVer = parseSemver(version)
  const sets = parseRange(range)
  if (!parsedVer || !sets) return false
  return sets.some((set) => {
    if (!set.every((comp) => matchComparator(parsedVer, comp))) return false
    if (parsedVer.prerelease.length > 0) {
      return set.some(
        (comp) =>
          !comp.any &&
          comp.ver.prerelease.length > 0 &&
          comp.ver.major === parsedVer.major &&
          comp.ver.minor === parsedVer.minor &&
          comp.ver.patch === parsedVer.patch
      )
    }
    return true
  })
}

export function parsePluginRequirements(value: unknown): PluginRequirements | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const clean = (field: unknown) =>
    typeof field === 'string' && field.trim().length > 0 && field.trim().length <= 64
      ? field.trim()
      : undefined
  const appVersion = clean(record.appVersion)
  const hostApi = clean(record.hostApi)
  const logicRuntime = clean(record.logicRuntime)
  if (!appVersion && !hostApi && !logicRuntime) return undefined
  return {
    ...(appVersion ? { appVersion } : {}),
    ...(hostApi ? { hostApi } : {}),
    ...(logicRuntime ? { logicRuntime } : {})
  }
}

export function requirementsFromEngines(engines?: {
  hostApi?: string
  logicRuntime?: string
  ceruMusic?: string
}): PluginRequirements | undefined {
  if (!engines) return undefined
  return parsePluginRequirements({
    appVersion: engines.ceruMusic,
    hostApi: engines.hostApi,
    logicRuntime: engines.logicRuntime
  })
}

export function evaluatePluginCompatibility(
  requires: PluginRequirements | undefined,
  apiVersion: 2 | 3,
  host?: HostEnvironment
): PluginCompatibilityResult {
  const checks: CompatibilityCheckItem[] = []
  const reasons: string[] = []
  const badges: CompatibilityBadge[] = []
  let shortReason: string | undefined

  if (requires?.appVersion) {
    const ok = host ? satisfiesSemver(host.appVersion, requires.appVersion) : true
    if (host) {
      checks.push({
        key: 'appVersion',
        label: '澜音客户端',
        required: requires.appVersion,
        current: host.appVersion,
        satisfied: ok
      })
    }
    badges.push({
      kind: 'appVersion',
      label: `${ok ? '澜音' : '需澜音'} ${requires.appVersion}`,
      ok
    })
    if (!ok && host) {
      reasons.push(`需要澜音版本 ${requires.appVersion}（当前 v${host.appVersion}）`)
      shortReason = shortReason ?? '需升级澜音'
    }
  }

  if (apiVersion === 3) {
    const requiredApi = requires?.hostApi || '^3.0.0'
    const apiOk = host ? satisfiesSemver(host.hostApi, requiredApi) : true
    if (host) {
      checks.push({
        key: 'hostApi',
        label: '插件内核 API',
        required: requiredApi,
        current: host.hostApi,
        satisfied: apiOk
      })
    }
    if (requires?.hostApi || !apiOk) {
      badges.push({
        kind: 'hostApi',
        label: `API ${requiredApi}`,
        ok: apiOk
      })
    }
    if (!apiOk && host) {
      reasons.push(`需要插件内核 API ${requiredApi}（当前 ${host.hostApi}）`)
      shortReason = shortReason ?? '内核版本不满足'
    }

    const requiredRuntime = requires?.logicRuntime || HOST_LOGIC_RUNTIME
    const runtimeOk = host ? host.logicRuntime === requiredRuntime : true
    if (host) {
      checks.push({
        key: 'logicRuntime',
        label: '运行环境',
        required: requiredRuntime,
        current: host.logicRuntime,
        satisfied: runtimeOk
      })
    }
    if (!runtimeOk) {
      badges.push({
        kind: 'logicRuntime',
        label: requiredRuntime,
        ok: false
      })
      if (host) {
        reasons.push(`需要运行环境 ${requiredRuntime}（当前 ${host.logicRuntime}）`)
        shortReason = shortReason ?? '运行环境不兼容'
      }
    }
  }

  return {
    compatible: reasons.length === 0,
    checks,
    reasons,
    shortReason,
    badges
  }
}
