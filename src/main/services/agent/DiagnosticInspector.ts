import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { app } from 'electron'
import pluginService from '../plugin'

export type DiagnosticLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type DiagnosticLevelFilter = 'all' | 'info' | 'warn' | 'error' | 'debug'

export interface FormattedLogEntry {
  time?: string
  level: DiagnosticLogLevel
  scope?: string
  message: string
  repeatCount?: number
}

export interface PluginLogInspectionItem {
  pluginId: string
  manifestId?: string
  name: string
  version?: string
  runtime: number | string
  status: 'installed' | 'broken' | 'blocked'
  enabled: boolean
  requestedEnabled: boolean
  loadError?: string
  providers: Array<{ id: string; name: string; qualities: string[] }>
  logStats: {
    totalEntries: number
    errorCount: number
    warnCount: number
    infoCount: number
  }
  entries: FormattedLogEntry[]
}

export interface InspectPluginLogsOptions {
  pluginIdOrName?: string
  level?: DiagnosticLevelFilter
  keyword?: string
  limit?: number
}

export interface InspectPluginLogsResult {
  totalInstalledPlugins: number
  matchedPluginsCount: number
  appliedFilter: {
    pluginQuery: string | null
    level: DiagnosticLevelFilter
    keyword: string | null
    limit: number
  }
  diagnosticHints: string[]
  plugins: PluginLogInspectionItem[]
}

export interface InspectAppLogsOptions {
  level?: DiagnosticLevelFilter
  scope?: string
  keyword?: string
  limit?: number
}

export interface InspectAppLogsResult {
  logsDirectory: string
  availableLogFiles: Array<{
    fileName: string
    sizeBytes: number
    updatedAt: string
  }>
  inspectedFiles: string[]
  appliedFilter: {
    level: DiagnosticLevelFilter
    scope: string | null
    keyword: string | null
    limit: number
  }
  stats: {
    scannedEntries: number
    errorCount: number
    warnCount: number
    matchedCount: number
  }
  entries: FormattedLogEntry[]
}

const SENSITIVE_QUERY_PARAM_RE =
  /([?&](?:token|access_token|refresh_token|id_token|vkey|sign|sig|signature|auth|key|apikey|api_key|cookie|secret|password|passwd|ticket|wsSecret|txSecret|guid|uin|session|sid)=)([^&#\s"']+)/gi

const SENSITIVE_KV_JSON_RE =
  /((?:["']?\b(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|token|vkey|sign|signature|key|client[_-]?secret|private[_-]?key|secret|password|passwd|authorization|cookie|set-cookie|x-api-key|session[_-]?id)\b["']?)\s*[:=]\s*)(?!\[REDACTED)("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi

const BEARER_OR_BASIC_RE = /(\b(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{8,}/gi
const API_KEY_PREFIX_RE = /\b(?:sk|rk|pk|ak|ghp|gho|github_pat|glpat|xoxb|xoxp)-[A-Za-z0-9_-]{10,}\b/g
const ENCRYPTED_BLOB_RE = /\benc:(?:safe|aes256):[A-Za-z0-9+/=_-]+/g
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g
const URL_BASIC_AUTH_RE = /\b(https?:\/\/)([^/\s:@]+:[^/\s@]+)(@)/gi

/**
 * Scrubs sensitive credentials, API keys, cookies, Bearer/JWT tokens, encrypted blobs,
 * and signed query parameters so diagnostic logs are safe to send to an LLM.
 */
export function redactDiagnosticText(input: string): string {
  if (!input) return ''
  return String(input)
    .replace(ENCRYPTED_BLOB_RE, '[REDACTED_ENCRYPTED]')
    .replace(JWT_TOKEN_RE, '[REDACTED_JWT]')
    .replace(API_KEY_PREFIX_RE, '[REDACTED_API_KEY]')
    .replace(BEARER_OR_BASIC_RE, '$1[REDACTED_TOKEN]')
    .replace(URL_BASIC_AUTH_RE, '$1[REDACTED_AUTH]$3')
    .replace(SENSITIVE_QUERY_PARAM_RE, '$1[REDACTED]')
    .replace(SENSITIVE_KV_JSON_RE, (_match, prefix: string, val: string) =>
      val.startsWith('"') || val.startsWith("'") ? `${prefix}"[REDACTED]"` : `${prefix}[REDACTED]`
    )
}

function formatEpochTimestamp(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return ''
  const d = new Date(epochMs)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

function normalizeLogLevel(raw: unknown): DiagnosticLogLevel {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
  if (s === 'error' || s === 'err' || s === 'fatal') return 'error'
  if (s === 'warn' || s === 'warning') return 'warn'
  if (s === 'debug' || s === 'verbose' || s === 'silly' || s === 'trace') return 'debug'
  return 'info'
}

function matchesLevelFilter(level: DiagnosticLogLevel, filter: DiagnosticLevelFilter): boolean {
  if (filter === 'all' || filter === 'debug') return true
  if (filter === 'error') return level === 'error'
  if (filter === 'warn') return level === 'warn' || level === 'error'
  // filter === 'info'
  return level === 'info' || level === 'warn' || level === 'error'
}

function clampSingleMessage(text: string, maxChars = 650): string {
  const clean = redactDiagnosticText(text).replace(/\r\n/g, '\n').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars)} …[截断 ${clean.length - maxChars} 字]`
}

function collapseConsecutiveDuplicates(entries: FormattedLogEntry[]): FormattedLogEntry[] {
  const out: FormattedLogEntry[] = []
  for (const item of entries) {
    const prev = out[out.length - 1]
    if (
      prev &&
      prev.level === item.level &&
      prev.scope === item.scope &&
      prev.message === item.message
    ) {
      prev.repeatCount = (prev.repeatCount ?? 1) + 1
      if (item.time) prev.time = item.time
    } else {
      out.push({ ...item })
    }
  }
  return out
}

/**
 * Parses a plugin log returned by `pluginService.getPluginLog(pluginId)` (`string[]` of NDJSON / plain-text lines)
 * or a raw multi-line log string (`{"t":number,"l":"info"|"warn"|"error"|"debug"|"log","m":string}`).
 */
export function parsePluginLogText(rawInput: string | readonly string[]): FormattedLogEntry[] {
  const lines = Array.isArray(rawInput)
    ? rawInput
    : typeof rawInput === 'string' && rawInput.trim()
      ? rawInput.replace(/\r\n/g, '\n').split('\n')
      : []
  if (lines.length === 0) return []
  const parsed: FormattedLogEntry[] = []

  for (const rawLine of lines) {
    const trimmed = String(rawLine ?? '').trim()
    if (!trimmed) continue

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed) as { t?: number; l?: string; m?: unknown }
        if (obj && (typeof obj.m === 'string' || obj.t !== undefined || obj.l !== undefined)) {
          if (obj.l === 'groupEnd' && !obj.m) continue
          const msg =
            typeof obj.m === 'string'
              ? obj.m
              : obj.m !== undefined
                ? JSON.stringify(obj.m)
                : trimmed
          const time = typeof obj.t === 'number' ? formatEpochTimestamp(obj.t) : undefined
          parsed.push({
            ...(time ? { time } : {}),
            level: normalizeLogLevel(obj.l),
            message: clampSingleMessage(msg)
          })
          continue
        }
      } catch {
        // Fallback to plain-text parsing below
      }
    }

    // Legacy plain-text line fallback: e.g. "[2026-04-11T...] [ERROR] something" or "error something"
    const legacyMatch = trimmed.match(
      /^(?:\[([^\]]+)\]\s*)?(?:\[(error|warn|warning|info|debug|log)\]\s*|(error|warn|warning|info|debug|log)\s+)?(.*)$/i
    )
    const explicitLevel = legacyMatch?.[2] || legacyMatch?.[3]
    const inferredLevel: DiagnosticLogLevel = explicitLevel
      ? normalizeLogLevel(explicitLevel)
      : /\b(?:error|exception|uncaught|failed|rejected)\b|失败|异常|报错/i.test(trimmed)
        ? 'error'
        : /\bwarn(?:ing)?\b|警告|超时|限流/i.test(trimmed)
          ? 'warn'
          : 'info'

    parsed.push({
      ...(legacyMatch?.[1] ? { time: legacyMatch[1].trim() } : {}),
      level: inferredLevel,
      message: clampSingleMessage(legacyMatch?.[4] || trimmed)
    })
  }

  return parsed
}

const ELECTRON_LOG_HEADER_RE =
  /^\[(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\]\s+\[([a-zA-Z]+)\]\s*(?:\(([^)]+)\)\s*)?(.*)$/

/**
 * Parses `electron-log` output files (`[YYYY-MM-DD HH:mm:ss.SSS] [level] (scope) message`),
 * attaching multi-line stack traces to their owning entry.
 */
export function parseAppLogText(rawText: string): FormattedLogEntry[] {
  if (!rawText || !rawText.trim()) return []
  const lines = rawText.replace(/\r\n/g, '\n').split('\n')
  const rawEntries: Array<{
    time?: string
    level: DiagnosticLogLevel
    scope?: string
    lines: string[]
  }> = []

  for (const line of lines) {
    if (!line.trim()) continue
    const match = line.match(ELECTRON_LOG_HEADER_RE)
    if (match) {
      rawEntries.push({
        time: match[1],
        level: normalizeLogLevel(match[2]),
        ...(match[3] ? { scope: match[3].trim() } : {}),
        lines: [match[4] ?? '']
      })
    } else if (rawEntries.length > 0) {
      // Continuation line (e.g. Error stack trace)
      const current = rawEntries[rawEntries.length - 1]
      if (current.lines.length < 10) {
        current.lines.push(line)
      } else if (current.lines.length === 10) {
        current.lines.push('  … (后续堆栈已折叠)')
      }
    } else {
      // Partial first line from tail byte slicing — skip if it looks truncated mid-line, or keep if standalone
      if (line.startsWith('[')) {
        rawEntries.push({
          level: 'info',
          lines: [line]
        })
      }
    }
  }

  return rawEntries.map((entry) => ({
    ...(entry.time ? { time: entry.time } : {}),
    level: entry.level,
    ...(entry.scope ? { scope: entry.scope } : {}),
    message: clampSingleMessage(entry.lines.join('\n'), 800)
  }))
}

export interface PluginInspectorDeps {
  getSnapshot: () => any[]
  getPluginLog: (pluginId: string) => Promise<string | string[]>
}

export async function inspectPluginLogs(
  options: InspectPluginLogsOptions = {},
  deps?: PluginInspectorDeps
): Promise<InspectPluginLogsResult> {
  const runtimeDeps: PluginInspectorDeps = deps ?? {
    getSnapshot: () => pluginService.snapshotPlugins(),
    getPluginLog: (id: string) => pluginService.getPluginLog(id)
  }

  const snapshot = runtimeDeps.getSnapshot() || []
  const query = options.pluginIdOrName?.trim() || ''
  const qLower = query.toLowerCase()
  const kw = options.keyword?.trim() || ''
  const kwLower = kw.toLowerCase()

  // Default to 'all' for a specific plugin, or 'warn' (warn + error) when scanning all plugins globally
  const effectiveLevel: DiagnosticLevelFilter = options.level ?? (query ? 'all' : 'warn')
  const limit = Math.max(5, Math.min(150, Math.round(options.limit ?? (query ? 60 : 25))))

  let targets = snapshot
  if (query) {
    const exact = snapshot.filter((p: any) => {
      const candidates = [
        p.pluginId,
        p.descriptor?.id,
        p.pluginInfo?.id,
        p.pluginInfo?.name,
        p.descriptor?.name,
        p.pluginName
      ]
        .filter(Boolean)
        .map((v) => String(v).toLowerCase())
      return candidates.includes(qLower)
    })

    targets =
      exact.length > 0
        ? exact
        : snapshot.filter((p: any) => {
            const candidates = [
              p.pluginId,
              p.descriptor?.id,
              p.pluginInfo?.id,
              p.pluginInfo?.name,
              p.descriptor?.name,
              p.pluginName,
              ...Object.keys(p.supportedSources || {}),
              ...Object.values(p.supportedSources || {}).map((s: any) => s?.name)
            ]
              .filter(Boolean)
              .map((v) => String(v).toLowerCase())
            return candidates.some((c) => c.includes(qLower))
          })
  }

  const diagnosticHints: string[] = []
  const items: PluginLogInspectionItem[] = []

  for (const p of targets) {
    const pluginId = String(p.pluginId || '')
    const name = String(p.pluginInfo?.name || p.descriptor?.name || p.pluginName || pluginId)
    const manifestId = p.descriptor?.id || p.pluginInfo?.id || undefined
    const version = p.pluginInfo?.version || p.descriptor?.version || undefined
    const status: 'installed' | 'broken' | 'blocked' =
      p.status === 'broken' ? 'broken' : p.status === 'blocked' ? 'blocked' : 'installed'
    const enabled = Boolean(p.enabled)
    const requestedEnabled = Boolean(p.requestedEnabled)
    const loadError = p.loadError ? redactDiagnosticText(String(p.loadError)) : undefined

    const providers = Object.entries(p.supportedSources || {}).map(([id, meta]: [string, any]) => ({
      id,
      name: String(meta?.name || id),
      qualities: Array.isArray(meta?.qualities)
        ? meta.qualities
        : Array.isArray(meta?.qualitys)
          ? meta.qualitys
          : []
    }))

    let rawLog: string | string[] = []
    try {
      rawLog = (await runtimeDeps.getPluginLog(pluginId)) || []
    } catch {
      rawLog = []
    }

    const allEntries = parsePluginLogText(rawLog)
    let errorCount = 0
    let warnCount = 0
    let infoCount = 0
    for (const e of allEntries) {
      if (e.level === 'error') errorCount++
      else if (e.level === 'warn') warnCount++
      else infoCount++
    }

    let filtered = allEntries.filter((e) => matchesLevelFilter(e.level, effectiveLevel))
    if (kwLower) {
      filtered = filtered.filter((e) => e.message.toLowerCase().includes(kwLower))
    }

    // If querying a specific plugin with 'warn' filter yielded 0 items, keep empty entries (stats still show totalEntries)
    const collapsed = collapseConsecutiveDuplicates(filtered)
    const tailEntries = collapsed.slice(-limit)

    if (status === 'broken') {
      diagnosticHints.push(
        `插件「${name}」(${pluginId}) 文件损坏或无法解析：${loadError || '未知解析错误'}`
      )
    } else if (status === 'blocked') {
      diagnosticHints.push(
        `插件「${name}」(${pluginId}) 因缺少前置依赖服务被阻塞：${loadError || '请安装依赖插件'}`
      )
    } else if (requestedEnabled && !enabled) {
      diagnosticHints.push(
        `插件「${name}」(${pluginId}) 用户已勾选启用但当前未处于运行态${loadError ? `（原因：${loadError}）` : '（可能因频繁报错熔断、权限撤销或初始化异常停止）'}`
      )
    } else if (errorCount > 0) {
      const latestErr = [...allEntries].reverse().find((e) => e.level === 'error')
      if (latestErr) {
        diagnosticHints.push(
          `插件「${name}」累计记录 ${errorCount} 条 error 日志，最近一条：${latestErr.message.slice(0, 140)}`
        )
      }
    }

    items.push({
      pluginId,
      ...(manifestId ? { manifestId } : {}),
      name,
      ...(version ? { version } : {}),
      runtime: p.runtime ?? 'unknown',
      status,
      enabled,
      requestedEnabled,
      ...(loadError ? { loadError } : {}),
      providers,
      logStats: {
        totalEntries: allEntries.length,
        errorCount,
        warnCount,
        infoCount
      },
      entries: tailEntries
    })
  }

  return {
    totalInstalledPlugins: snapshot.length,
    matchedPluginsCount: items.length,
    appliedFilter: {
      pluginQuery: query || null,
      level: effectiveLevel,
      keyword: kw || null,
      limit
    },
    diagnosticHints,
    plugins: items
  }
}

async function readFileTailUtf8(filePath: string, maxBytes = 384 * 1024): Promise<string> {
  const handle = await fs.open(filePath, 'r')
  try {
    const stat = await handle.stat()
    if (stat.size <= 0) return ''
    const readSize = Math.min(stat.size, maxBytes)
    const offset = Math.max(0, stat.size - readSize)
    const buf = Buffer.alloc(readSize)
    const { bytesRead } = await handle.read(buf, 0, readSize, offset)
    let text = buf.subarray(0, bytesRead).toString('utf8')
    if (offset > 0) {
      const firstNewline = text.indexOf('\n')
      if (firstNewline !== -1 && firstNewline < 2048) {
        text = text.slice(firstNewline + 1)
      }
    }
    return text
  } finally {
    await handle.close()
  }
}

export async function inspectAppLogs(
  options: InspectAppLogsOptions = {},
  customLogsDir?: string
): Promise<InspectAppLogsResult> {
  const logsDir = customLogsDir || app.getPath('logs')
  const levelFilter: DiagnosticLevelFilter = options.level ?? 'info'
  const scopeFilter = options.scope?.trim() || ''
  const scopeLower = scopeFilter.toLowerCase()
  const keywordFilter = options.keyword?.trim() || ''
  const kwLower = keywordFilter.toLowerCase()
  const limit = Math.max(10, Math.min(200, Math.round(options.limit ?? 80)))

  let dirEntries: Array<{ fileName: string; fullPath: string; sizeBytes: number; mtimeMs: number }> =
    []
  try {
    const names = await fs.readdir(logsDir)
    const logNames = names.filter((n) => n.endsWith('.log') || n.endsWith('.txt'))
    const stats = await Promise.all(
      logNames.map(async (fileName) => {
        try {
          const fullPath = path.join(logsDir, fileName)
          const st = await fs.stat(fullPath)
          if (!st.isFile()) return null
          return {
            fileName,
            fullPath,
            sizeBytes: st.size,
            mtimeMs: st.mtimeMs
          }
        } catch {
          return null
        }
      })
    )
    dirEntries = stats
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
  } catch {
    dirEntries = []
  }

  const availableLogFiles = dirEntries.slice(0, 8).map((f) => ({
    fileName: f.fileName,
    sizeBytes: f.sizeBytes,
    updatedAt: formatEpochTimestamp(f.mtimeMs)
  }))

  // Inspect the newest log file; if it's small (< 32 KB) and a second file exists, merge previous file first
  const filesToRead: typeof dirEntries = []
  if (dirEntries.length > 0) {
    if (dirEntries[0].sizeBytes < 32 * 1024 && dirEntries.length > 1) {
      filesToRead.push(dirEntries[1], dirEntries[0])
    } else {
      filesToRead.push(dirEntries[0])
    }
  }

  let combinedEntries: FormattedLogEntry[] = []
  for (const fileMeta of filesToRead) {
    try {
      const tailText = await readFileTailUtf8(fileMeta.fullPath)
      combinedEntries = combinedEntries.concat(parseAppLogText(tailText))
    } catch {
      // ignore single unreadable file
    }
  }

  let errorCount = 0
  let warnCount = 0
  for (const e of combinedEntries) {
    if (e.level === 'error') errorCount++
    else if (e.level === 'warn') warnCount++
  }

  let filtered = combinedEntries.filter((e) => matchesLevelFilter(e.level, levelFilter))
  if (scopeLower) {
    filtered = filtered.filter((e) => (e.scope || 'default').toLowerCase().includes(scopeLower))
  }
  if (kwLower) {
    filtered = filtered.filter(
      (e) =>
        e.message.toLowerCase().includes(kwLower) ||
        (e.scope && e.scope.toLowerCase().includes(kwLower))
    )
  }

  const collapsed = collapseConsecutiveDuplicates(filtered)
  const tailEntries = collapsed.slice(-limit)

  return {
    logsDirectory: logsDir,
    availableLogFiles,
    inspectedFiles: filesToRead.map((f) => f.fileName),
    appliedFilter: {
      level: levelFilter,
      scope: scopeFilter || null,
      keyword: keywordFilter || null,
      limit
    },
    stats: {
      scannedEntries: combinedEntries.length,
      errorCount,
      warnCount,
      matchedCount: collapsed.length
    },
    entries: tailEntries
  }
}
