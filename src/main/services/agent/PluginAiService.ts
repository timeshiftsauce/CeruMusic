import { generateText, streamText } from 'ai'
import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import { AGENT_PROVIDER_PRESETS, type AgentConfig } from '@common/agent/types'
import type {
  AiChatRequest,
  AiGenerateJsonRequest,
  AiGenerateJsonResult,
  AiGenerateRequest,
  HostAiStatus,
  JsonValue
} from '@shiqianjiang/ceru-plugin-sdk'
import { agentStore } from './AgentStore'
import { resolveLanguageModel } from './ModelRegistry'

const SECRET_OR_URL_IN_LABEL =
  /(?:https?:\/\/|wss?:\/\/|\bsk-[A-Za-z0-9_-]{6,}|\bAIza[0-9A-Za-z_-]{10,}|\bgsk_[A-Za-z0-9_-]{8,}|\bxai-[A-Za-z0-9_-]{8,}|\brk-[A-Za-z0-9_-]{6,}|\bBearer\s+\S+|[?&](?:key|api_key|apikey|token|secret)=)/i

/**
 * Scrubs accidental secrets or private endpoint URLs if a user mistakenly pasted an API key or URL
 * into the model ID field in Settings.
 */
export function sanitizePublicModelLabel(rawModel: string): string {
  const trimmed = String(rawModel || '').trim()
  if (!trimmed) return ''
  if (SECRET_OR_URL_IN_LABEL.test(trimmed)) return 'custom-model'
  return trimmed.slice(0, 128)
}

/**
 * Redacts private Base URLs, query-string credentials, API keys, Bearer headers, and local file paths
 * from upstream AI SDK / network errors before returning or throwing to plugins.
 */
export function sanitizePluginAiError(error: unknown): string {
  if (!error) return '宿主 AI 服务调用失败'
  const raw = error instanceof Error ? error.message : String(error)
  if (/AbortError|aborted|已取消|已停止生成/i.test(raw)) return '已停止生成'
  if (/已在设置中关闭/.test(raw)) return '宿主 AI 服务当前已在设置中关闭，请先在 AI 设置中启用后再试'
  if (/尚未配置.*API Key/.test(raw)) return '宿主尚未配置当前 AI 服务商的 API Key，请先在 AI 设置中完成配置'
  if (/必须填写 Base URL/.test(raw)) return '宿主自定义 AI 服务尚未填写 Base URL，请先在 AI 设置中完成配置'
  if (/尚未填写.*模型名称/.test(raw)) return '宿主尚未填写 AI 模型名称（Model ID），请先在 AI 设置中完成配置'
  if (/401|Unauthorized|invalid_api_key|Incorrect API key|Authentication Fails/i.test(raw)) {
    return '宿主 AI 服务鉴权失败（401），请在澜音 AI 设置中检查密钥配置'
  }
  if (/402|Insufficient Balance|insufficient_quota/i.test(raw)) {
    return '宿主 AI 账户余额或配额不足（402），请检查对应服务商控制台'
  }
  if (/403|Forbidden/i.test(raw)) {
    return '宿主 AI 服务拒绝访问（403），请确认当前模型调用权限'
  }
  if (/404|model_not_found|does not exist/i.test(raw)) {
    return '宿主所选 AI 模型或接口路径不存在（404），请检查澜音 AI 设置'
  }
  if (/429|Too Many Requests|rate limit/i.test(raw)) {
    return '宿主 AI 服务触发请求限流（429），请稍后重试'
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|fetch failed/i.test(raw)) {
    return '宿主 AI 服务网络连接失败，请检查网络代理或接口配置'
  }

  return raw
    .replace(/([?&](?:key|api_key|apikey|token|access_token|secret|password)=)[^&\s)'"]+/gi, '$1[已脱敏]')
    .replace(/https?:\/\/[^\s)'"<>]+/gi, '[已脱敏接口地址]')
    .replace(/wss?:\/\/[^\s)'"<>]+/gi, '[已脱敏接口地址]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [已脱敏]')
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{6,}|AIza[0-9A-Za-z_-]{10,}|rk-[A-Za-z0-9_-]{6,}|gsk_[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|ant-api[A-Za-z0-9_-]{6,})\b/g,
      '[已脱敏密钥]'
    )
    .replace(
      /((?:api[_-]?key|secret|token|password|authorization)\s*[:=]\s*['"]?)[^\s,'";]+/gi,
      '$1[已脱敏]'
    )
    .replace(/[A-Za-z]:\\[^\s)'"<>]+/g, '[已脱敏路径]')
    .replace(/\/(?:Users|home|etc|var)\/[^\s)'"<>]+/g, '[已脱敏路径]')
    .slice(0, 240)
}

export interface PluginAiDialogStreamEvent {
  streamId: string
  type: 'start' | 'delta' | 'finish' | 'error'
  delta?: string
  text?: string
  model?: string
  error?: string
}

const activeDialogStreams = new Map<string, AbortController>()

export function isHostAiConfigured(config: AgentConfig = agentStore.getConfig()): boolean {
  if (config.enabled === false) return false
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const rawModel = (config.model || preset.defaultModel || '').trim()
  const model = sanitizePublicModelLabel(rawModel)
  const baseURL = (config.baseURL || preset.defaultBaseURL || '').trim()
  if (preset.requiresApiKey && !config.apiKey?.trim()) return false
  if (config.provider === 'custom' && !baseURL) return false
  if (!model) return false
  return true
}

/**
 * Returns public, secret-free AI service readiness, failure diagnosis, and AI type metadata for plugins.
 * NEVER exposes API keys, profiles, or authenticated endpoint URLs.
 */
export function getPluginAiStatus(config: AgentConfig = agentStore.getConfig()): HostAiStatus {
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const enabled = config.enabled !== false
  const hasApiKey = Boolean(config.apiKey?.trim())
  const baseURL = (config.baseURL || preset.defaultBaseURL || '').trim()
  const hasBaseUrl = Boolean(baseURL)
  const rawModel = (config.model || preset.defaultModel || '').trim()
  const model = sanitizePublicModelLabel(rawModel)

  const deployment =
    config.provider === 'ollama' ? 'local' : config.provider === 'custom' ? 'custom' : 'cloud'
  const billingMode =
    deployment === 'local'
      ? 'free_local'
      : deployment === 'custom'
        ? 'custom_endpoint'
        : 'metered_api'

  let state: HostAiStatus['state'] = 'ready'
  let reason: string | undefined

  if (!enabled) {
    state = 'disabled'
    reason = '用户已在澜音设置中关闭 AI 服务'
  } else if (preset.requiresApiKey && !hasApiKey) {
    state = 'missing_api_key'
    reason = `尚未填写 ${preset.label} 的 API Key`
  } else if (config.provider === 'custom' && !hasBaseUrl) {
    state = 'missing_base_url'
    reason = '尚未填写自定义兼容接口的 Base URL'
  } else if (!rawModel) {
    state = 'missing_model'
    reason = `尚未填写 ${preset.label} 的模型名称（Model ID）`
  }

  return {
    configured: state === 'ready',
    enabled,
    state,
    ...(reason ? { reason } : {}),
    provider: config.provider,
    providerLabel: preset.label,
    protocol: preset.protocol,
    deployment,
    billingMode,
    requiresApiKey: preset.requiresApiKey,
    hasApiKey,
    hasBaseUrl,
    model,
    capabilities: {
      streaming: true,
      jsonOutput: true,
      multiTurn: true,
      copilot: true
    }
  }
}

function buildEffectiveAbortSignal(callerSignal?: AbortSignal, timeoutMs = 60_000): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal
}

function clampMaxChars(raw?: number, fallback = 20_000): number {
  if (raw == null) return fallback
  const num = Number(raw)
  if (!Number.isSafeInteger(num) || num < 1 || num > 50_000) {
    throw new Error('AI 输出字符上限必须在 1 到 50000 之间')
  }
  return num
}

function clampTemperature(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 2) {
    throw new Error('AI temperature 必须在 0 到 2 之间')
  }
  return raw
}

function clampMaxTokens(raw?: number): number | undefined {
  if (raw == null) return undefined
  if (!Number.isSafeInteger(raw) || raw < 1 || raw > 16_384) {
    throw new Error('AI maxOutputTokens 必须在 1 到 16384 之间')
  }
  return raw
}

/**
 * Robustly extracts a JSON value (`object`, `array`, or primitive) from raw LLM text,
 * handling markdown ```json fences or brief prose wrappers.
 */
export function extractStructuredJson(rawText: string): JsonValue {
  const trimmed = String(rawText || '').trim()
  if (!trimmed) throw new Error('AI 未返回有效 JSON 内容')

  // 1. Direct parse
  try {
    return JSON.parse(trimmed) as JsonValue
  } catch {}

  // 2. Markdown code fence ```json ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as JsonValue
    } catch {}
  }

  // 3. Balanced outermost {...} or [...]
  const firstBrace = trimmed.indexOf('{')
  const firstBracket = trimmed.indexOf('[')
  const candidates: Array<{ open: number; closeChar: '}' | ']' }> = []
  if (firstBrace >= 0) candidates.push({ open: firstBrace, closeChar: '}' })
  if (firstBracket >= 0) candidates.push({ open: firstBracket, closeChar: ']' })
  candidates.sort((a, b) => a.open - b.open)

  for (const { open, closeChar } of candidates) {
    const close = trimmed.lastIndexOf(closeChar)
    if (close > open) {
      try {
        return JSON.parse(trimmed.slice(open, close + 1)) as JsonValue
      } catch {}
    }
  }

  throw new Error('AI 返回结果无法解析为有效 JSON')
}

export async function runPluginAiGenerate(
  request: AiGenerateRequest,
  signal?: AbortSignal
): Promise<{ text: string; model: string }> {
  const prompt = String(request?.prompt ?? '')
  if (!prompt.trim() || prompt.length > 20_000) {
    throw new Error('AI 提示词长度必须在 1 到 20000 字符之间')
  }
  if (request.system !== undefined && (typeof request.system !== 'string' || request.system.length > 10_000)) {
    throw new Error('AI system 提示词长度不能超过 10000 字符')
  }
  const limit = clampMaxChars(request.maxOutputChars, 20_000)
  const config = agentStore.getConfig()
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const activeModelId = sanitizePublicModelLabel((config.model || preset.defaultModel || '').trim())
  const temperature = clampTemperature(request.temperature, config.temperature)
  const maxOutputTokens = clampMaxTokens(request.maxOutputTokens)

  try {
    const model = resolveLanguageModel(config, { reasoning: 'off' })
    const { text } = await generateText({
      model,
      ...(request.system?.trim() ? { system: request.system.trim() } : {}),
      prompt,
      temperature,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      abortSignal: buildEffectiveAbortSignal(signal, 60_000)
    })
    return {
      text: String(text ?? '').slice(0, limit),
      model: activeModelId
    }
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error(sanitizePluginAiError(error))
  }
}

export async function runPluginAiChat(
  request: AiChatRequest,
  signal?: AbortSignal
): Promise<{ text: string; model: string }> {
  if (!Array.isArray(request?.messages) || request.messages.length < 1 || request.messages.length > 64) {
    throw new Error('AI 对话消息列表需包含 1 到 64 条记录')
  }
  if (request.system !== undefined && (typeof request.system !== 'string' || request.system.length > 10_000)) {
    throw new Error('AI system 提示词长度不能超过 10000 字符')
  }
  let totalChars = 0
  const messages = request.messages.map((msg) => {
    if (
      !msg ||
      (msg.role !== 'user' && msg.role !== 'assistant') ||
      typeof msg.content !== 'string' ||
      !msg.content.trim() ||
      msg.content.length > 20_000
    ) {
      throw new Error('AI 对话消息格式无效')
    }
    totalChars += msg.content.length
    return { role: msg.role, content: msg.content }
  })
  if (totalChars > 60_000) {
    throw new Error('AI 对话消息总长度不能超过 60000 字符')
  }

  const limit = clampMaxChars(request.maxOutputChars, 20_000)
  const config = agentStore.getConfig()
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const activeModelId = sanitizePublicModelLabel((config.model || preset.defaultModel || '').trim())
  const temperature = clampTemperature(request.temperature, config.temperature)
  const maxOutputTokens = clampMaxTokens(request.maxOutputTokens)

  try {
    const model = resolveLanguageModel(config, { reasoning: 'off' })
    const { text } = await generateText({
      model,
      ...(request.system?.trim() ? { system: request.system.trim() } : {}),
      messages,
      temperature,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      abortSignal: buildEffectiveAbortSignal(signal, 60_000)
    })
    return {
      text: String(text ?? '').slice(0, limit),
      model: activeModelId
    }
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error(sanitizePluginAiError(error))
  }
}

export async function runPluginAiGenerateJson(
  request: AiGenerateJsonRequest,
  signal?: AbortSignal
): Promise<AiGenerateJsonResult> {
  const prompt = String(request?.prompt ?? '')
  if (!prompt.trim() || prompt.length > 20_000) {
    throw new Error('AI 提示词长度必须在 1 到 20000 字符之间')
  }
  const config = agentStore.getConfig()
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const activeModelId = sanitizePublicModelLabel((config.model || preset.defaultModel || '').trim())
  const temperature = clampTemperature(request.temperature, Math.min(config.temperature, 0.4))
  const maxOutputTokens = clampMaxTokens(request.maxOutputTokens)

  const schemaInstruction = request.schema
    ? `\n\n请严格按照以下 JSON Schema 结构输出合法 JSON（不要输出任何 Markdown 解释文字，只输出纯 JSON）：\n${JSON.stringify(request.schema)}`
    : '\n\n请严格只输出合法的 JSON，不要包裹任何额外说明文字。'

  const systemParts = [
    request.system?.trim() || '你是一个精确的结构化 JSON 生成与提取引擎。',
    '输出必须是可被 JSON.parse 直接解析的合法 JSON。'
  ]

  try {
    const model = resolveLanguageModel(config, { reasoning: 'off' })
    const { text } = await generateText({
      model,
      system: systemParts.join('\n'),
      prompt: `${prompt}${schemaInstruction}`,
      temperature,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      abortSignal: buildEffectiveAbortSignal(signal, 60_000)
    })
    const rawText = String(text ?? '')
    const data = extractStructuredJson(rawText)
    return {
      data,
      rawText: rawText.slice(0, 50_000),
      model: activeModelId
    }
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error(sanitizePluginAiError(error))
  }
}

/**
 * Starts a live streaming generation for the Host's encapsulated `PluginAiAssistantDialog.vue`.
 * Emits incremental `ai:plugin-dialog-event` chunks to the renderer and supports instant cancellation.
 */
export function startPluginAiDialogStream(
  sender: WebContents,
  payload: {
    streamId?: string
    prompt: string
    system?: string
    temperature?: number
    maxOutputChars?: number
  }
): { streamId: string; model: string } {
  const streamId = payload.streamId || `pai_${randomUUID()}`
  cancelPluginAiDialogStream(streamId)

  const config = agentStore.getConfig()
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const activeModelId = sanitizePublicModelLabel((config.model || preset.defaultModel || '').trim())
  const limit = clampMaxChars(payload.maxOutputChars, 20_000)
  const temperature = clampTemperature(payload.temperature, config.temperature)
  const controller = new AbortController()
  activeDialogStreams.set(streamId, controller)

  const emit = (event: PluginAiDialogStreamEvent) => {
    if (!sender.isDestroyed()) {
      try {
        sender.send('ai:plugin-dialog-event', event)
      } catch {}
    }
  }

  void (async () => {
    let accumulated = ''
    try {
      const model = resolveLanguageModel(config, { reasoning: 'off' })
      emit({ streamId, type: 'start', model: activeModelId })
      const result = streamText({
        model,
        ...(payload.system?.trim() ? { system: payload.system.trim() } : {}),
        prompt: String(payload.prompt || ''),
        temperature,
        abortSignal: buildEffectiveAbortSignal(controller.signal, 90_000)
      })

      for await (const delta of result.textStream) {
        if (controller.signal.aborted) break
        if (!delta) continue
        const remaining = limit - accumulated.length
        if (remaining <= 0) {
          controller.abort()
          break
        }
        const slice = delta.slice(0, remaining)
        accumulated += slice
        emit({ streamId, type: 'delta', delta: slice, text: accumulated, model: activeModelId })
      }

      emit({
        streamId,
        type: 'finish',
        text: accumulated,
        model: activeModelId
      })
    } catch (error) {
      if (controller.signal.aborted) {
        emit({
          streamId,
          type: 'finish',
          text: accumulated,
          model: activeModelId
        })
      } else {
        emit({
          streamId,
          type: 'error',
          text: accumulated,
          model: activeModelId,
          error: sanitizePluginAiError(error)
        })
      }
    } finally {
      if (activeDialogStreams.get(streamId) === controller) {
        activeDialogStreams.delete(streamId)
      }
    }
  })()

  return { streamId, model: activeModelId }
}

export function cancelPluginAiDialogStream(streamId: string): void {
  const controller = activeDialogStreams.get(streamId)
  if (controller) {
    activeDialogStreams.delete(streamId)
    controller.abort()
  }
}
