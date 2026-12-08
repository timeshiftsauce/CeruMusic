import { createOpenAI, openaiModelCapabilities } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createDeepSeek, deepSeekModelCapabilities } from '@ai-sdk/deepseek'
import { anthropicModelCapabilities, createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI, googleModelCapabilities } from '@ai-sdk/google'
import {
  generateText,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware
} from 'ai'
import {
  AGENT_PROVIDER_PRESETS,
  AGENT_REASONING_EFFORT_ORDER,
  type AgentConfig,
  type AgentReasoningEffort,
  type AgentReasoningLevel,
  type AgentReasoningProfile
} from '@common/agent/types'

function normalizeBaseUrl(url: string, fallback: string): string {
  return (url || fallback || '').trim().replace(/\/+$/, '')
}

export interface ResolveModelOptions {
  /**
   * 思考强度：
   *  - 'auto'（默认）：沿用模型默认行为
   *  - 'off'：轻量任务（标题/追问/欢迎页/插件生成/连通性测试）用 ——
   *    能彻底关闭的模型直接关思考；强制思考的模型自动压到最低档位（如 low），避免吃光 token 与高延迟
   *  - 具体档位：主对话由用户在输入栏按当前模型官方支持的档位选择
   */
  reasoning?: AgentReasoningLevel
}

const VALID_EFFORT_SET = new Set<string>(AGENT_REASONING_EFFORT_ORDER)

function filterValidEfforts(raw: unknown): AgentReasoningEffort[] {
  if (!Array.isArray(raw)) return []
  const picked = raw.filter(
    (item): item is AgentReasoningEffort => typeof item === 'string' && VALID_EFFORT_SET.has(item)
  )
  return AGENT_REASONING_EFFORT_ORDER.filter((e) => picked.includes(e))
}

/** 将请求档位收敛到目标模型真实支持的最近档位（优先向低一档收敛），避免跨模型切换遗留档位触发 SDK warning */
function clampEffort(
  requested: AgentReasoningEffort,
  supported: AgentReasoningEffort[]
): AgentReasoningEffort | undefined {
  if (!supported.length) return undefined
  if (supported.includes(requested)) return requested
  const idx = AGENT_REASONING_EFFORT_ORDER.indexOf(requested)
  const candidates = [
    ...AGENT_REASONING_EFFORT_ORDER.slice(0, Math.max(idx, 0)).reverse(),
    ...AGENT_REASONING_EFFORT_ORDER.slice(idx + 1)
  ]
  return candidates.find((c) => supported.includes(c)) ?? supported[0]
}

interface InternalModelCapabilities extends AgentReasoningProfile {
  protocol: 'deepseek' | 'openai' | 'anthropic' | 'google' | 'openai-compatible'
  enabledByDefault: boolean
  temperaturePolicy: 'always' | 'never' | 'only-when-disabled'
}

function inspectOfficialCapabilities(
  config: Pick<AgentConfig, 'provider' | 'model' | 'baseURL'>
): InternalModelCapabilities {
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const modelId = (config.model || preset.defaultModel || '').trim()
  const baseURL = normalizeBaseUrl(config.baseURL || '', preset.defaultBaseURL)

  switch (preset.protocol) {
    case 'deepseek': {
      const cap = deepSeekModelCapabilities(modelId)?.endpoints?.chat?.capabilities
      const supported = Boolean(cap?.reasoning?.support)
      const efforts = filterValidEfforts(cap?.reasoning?.efforts)
      const tempCap = cap?.sampling?.temperature
      return {
        protocol: 'deepseek',
        supported,
        canDisable: supported && cap?.reasoning?.configurable !== false,
        efforts: efforts.length ? efforts : supported ? ['low', 'high', 'max'] : [],
        enabledByDefault: Boolean(cap?.reasoning?.enabledByDefault),
        temperaturePolicy:
          tempCap === false ? 'never' : tempCap === true ? 'always' : 'only-when-disabled'
      }
    }

    case 'openai': {
      const useResponses = !baseURL || baseURL === AGENT_PROVIDER_PRESETS.openai.defaultBaseURL
      const endpoints = (openaiModelCapabilities(modelId)?.endpoints ?? {}) as Record<string, any>
      const cap = (useResponses
        ? endpoints.responses?.capabilities ?? endpoints.chat?.capabilities
        : endpoints.chat?.capabilities ?? endpoints.responses?.capabilities) as any
      const rawEfforts: unknown[] = Array.isArray(cap?.reasoning?.efforts)
        ? cap.reasoning.efforts
        : []
      const supported = cap?.reasoning?.support === true
      const canDisable = supported && rawEfforts.includes('none')
      const efforts = filterValidEfforts(rawEfforts)
      const tempCap = cap?.sampling?.temperature
      return {
        protocol: 'openai',
        supported: supported && (canDisable || efforts.length > 0),
        canDisable,
        efforts,
        enabledByDefault: supported,
        temperaturePolicy:
          tempCap === false
            ? 'never'
            : tempCap === true && !supported
              ? 'always'
              : typeof tempCap === 'object'
                ? 'only-when-disabled'
                : tempCap === true
                  ? 'always'
                  : 'never'
      }
    }

    case 'anthropic': {
      const cap = ((anthropicModelCapabilities(modelId)?.endpoints ?? {}) as Record<string, any>)
        .messages?.capabilities
      const supported = cap?.reasoning?.support === true
      const canDisable = supported && cap?.reasoning?.canDisable === true
      const efforts = filterValidEfforts(cap?.reasoning?.efforts)
      const tempCap = cap?.sampling?.temperature
      return {
        protocol: 'anthropic',
        supported,
        canDisable,
        efforts: efforts.length ? efforts : supported ? ['low', 'medium', 'high', 'max'] : [],
        enabledByDefault: supported,
        temperaturePolicy: tempCap === true ? 'only-when-disabled' : 'never'
      }
    }

    case 'google': {
      const cap = ((googleModelCapabilities(modelId)?.endpoints ?? {}) as Record<string, any>)
        .generateContent?.capabilities
      const rawEfforts = cap?.reasoning?.efforts
      const supported = cap?.reasoning?.support === true
      const canDisable = supported && !Array.isArray(rawEfforts) && cap?.reasoning?.minBudget === 0
      const efforts = filterValidEfforts(rawEfforts)
      return {
        protocol: 'google',
        supported,
        canDisable,
        efforts: efforts.length ? efforts : supported ? ['low', 'medium', 'high'] : [],
        enabledByDefault: supported,
        temperaturePolicy: cap?.sampling?.temperature === false ? 'never' : 'always'
      }
    }

    case 'openai-compatible':
    default:
      return {
        protocol: 'openai-compatible',
        supported: false,
        canDisable: false,
        efforts: [],
        enabledByDefault: false,
        temperaturePolicy: 'always'
      }
  }
}

/** 查询当前配置模型的官方思考能力描述（供输入栏思考强度选择器动态渲染档位） */
export function getModelReasoningProfile(
  config: Pick<AgentConfig, 'provider' | 'model' | 'baseURL'>
): AgentReasoningProfile {
  const { supported, canDisable, efforts } = inspectOfficialCapabilities(config)
  return { supported, canDisable, efforts }
}

/**
 * 统一推理强度与采样参数适配层（基于四大官方 `@ai-sdk/*` 模型能力表）：
 *  - 将 UI/轻量任务的 `reasoning` 档位精确映射为各协议原生支持的参数，跨模型切换零兼容 warning
 *  - 当模型处于思考态且不支持采样参数时，主动剔除 `temperature` / `topP`，彻底消除 AI SDK warning
 */
function createReasoningMiddleware(
  caps: InternalModelCapabilities,
  level: AgentReasoningLevel
): LanguageModelMiddleware {
  return {
    transformParams: async ({ params }) => {
      const next = { ...params }

      if (caps.protocol === 'deepseek') {
        const dsOptions = { ...((next.providerOptions?.deepseek as Record<string, any>) ?? {}) }
        if (caps.supported && level !== 'auto' && dsOptions.thinking?.type == null) {
          if (level === 'off') {
            if (caps.canDisable) dsOptions.thinking = { type: 'disabled' }
            else if (caps.efforts[0]) {
              dsOptions.thinking = { type: 'enabled' }
              dsOptions.reasoningEffort ??= caps.efforts[0]
            }
          } else {
            const mapped = clampEffort(level, caps.efforts)
            dsOptions.thinking = { type: 'enabled' }
            if (mapped) dsOptions.reasoningEffort ??= mapped
          }
          next.providerOptions = { ...(next.providerOptions ?? {}), deepseek: dsOptions }
        }

        const explicit = dsOptions.thinking?.type as string | undefined
        const thinkingActive =
          explicit != null
            ? explicit !== 'disabled'
            : next.reasoning != null && next.reasoning !== 'provider-default'
              ? next.reasoning !== 'none'
              : caps.enabledByDefault

        if (
          caps.temperaturePolicy === 'never' ||
          (caps.temperaturePolicy === 'only-when-disabled' && thinkingActive)
        ) {
          delete next.temperature
          delete next.topP
        }
        return next
      }

      if (caps.supported && level !== 'auto' && next.reasoning == null) {
        if (level === 'off') {
          if (caps.canDisable) next.reasoning = 'none'
          else if (caps.efforts[0]) next.reasoning = caps.efforts[0]
        } else {
          const mapped = clampEffort(level, caps.efforts)
          if (mapped) next.reasoning = mapped
        }
      }

      const thinkingActive =
        next.reasoning != null && next.reasoning !== 'provider-default'
          ? next.reasoning !== 'none'
          : caps.enabledByDefault

      if (
        caps.temperaturePolicy === 'never' ||
        (caps.temperaturePolicy === 'only-when-disabled' && thinkingActive)
      ) {
        delete next.temperature
        delete next.topP
      }
      return next
    }
  }
}

export function resolveLanguageModel(
  config: AgentConfig,
  options: ResolveModelOptions = {}
): LanguageModel {
  if (config.enabled === false) {
    throw new Error('宿主 AI 服务当前已在设置中关闭，请先在 AI 设置中启用后再试')
  }
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const apiKey = (config.apiKey || '').trim()
  const modelId = (config.model || preset.defaultModel || '').trim()
  const baseURL = normalizeBaseUrl(config.baseURL, preset.defaultBaseURL)

  if (preset.requiresApiKey && !apiKey) {
    throw new Error(`尚未配置 ${preset.label} 的 API Key，请在 AI 设置中完成配置后再试`)
  }
  if (!modelId) {
    throw new Error(`尚未填写 ${preset.label} 的模型名称（Model ID）`)
  }
  if (config.provider === 'custom' && !baseURL) {
    throw new Error('自定义兼容服务必须填写 Base URL（例如 https://api.example.com/v1）')
  }

  const caps = inspectOfficialCapabilities({
    provider: config.provider,
    model: modelId,
    baseURL
  })
  const level = options.reasoning ?? 'auto'

  switch (preset.protocol) {
    case 'deepseek': {
      // Ensure /v1 suffix if user stored legacy https://api.deepseek.com
      const dsBase =
        baseURL === 'https://api.deepseek.com' ? 'https://api.deepseek.com/v1' : baseURL
      const provider = createDeepSeek({
        apiKey,
        ...(dsBase ? { baseURL: dsBase } : {})
      })
      return wrapLanguageModel({
        model: provider(modelId),
        middleware: createReasoningMiddleware(caps, level)
      })
    }

    case 'openai': {
      const provider = createOpenAI({
        apiKey,
        ...(baseURL ? { baseURL } : {})
      })
      const useResponses = !baseURL || baseURL === AGENT_PROVIDER_PRESETS.openai.defaultBaseURL
      const baseModel = useResponses ? provider(modelId) : provider.chat(modelId)
      return wrapLanguageModel({
        model: baseModel,
        middleware: createReasoningMiddleware(caps, level)
      })
    }

    case 'anthropic': {
      const provider = createAnthropic({
        apiKey,
        ...(baseURL ? { baseURL } : {})
      })
      return wrapLanguageModel({
        model: provider(modelId),
        middleware: createReasoningMiddleware(caps, level)
      })
    }

    case 'google': {
      const provider = createGoogleGenerativeAI({
        apiKey,
        ...(baseURL ? { baseURL } : {})
      })
      return wrapLanguageModel({
        model: provider(modelId),
        middleware: createReasoningMiddleware(caps, level)
      })
    }

    case 'openai-compatible':
    default: {
      const provider = createOpenAICompatible({
        name: config.provider,
        apiKey: apiKey || 'local-no-key',
        baseURL
      })
      return provider.chatModel(modelId)
    }
  }
}

export function formatAgentError(error: unknown): string {
  if (!error) return '未知错误'
  const raw = error instanceof Error ? error.message : String(error)
  if (/AbortError|aborted|已取消/i.test(raw)) return '已停止生成'
  if (/401|Unauthorized|invalid_api_key| Incorrect API key|Authentication Fails/i.test(raw)) {
    return 'API Key 无效或已过期（401），请检查 AI 服务配置中的密钥'
  }
  if (/402|Insufficient Balance|insufficient_quota/i.test(raw)) {
    return 'AI 账户余额或额度不足，请前往对应服务商控制台检查配额'
  }
  if (/403|Forbidden/i.test(raw)) {
    return '访问被拒绝（403），请确认当前 API Key 拥有所选模型的调用权限'
  }
  if (/404|model_not_found|does not exist/i.test(raw)) {
    return `模型名称或接口地址不存在（404）：${raw}`
  }
  if (/429|Too Many Requests|rate limit/i.test(raw)) {
    return '请求过于频繁触发限流（429），请稍等片刻后重试'
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed/i.test(raw)) {
    return `网络连接失败（${raw}），请检查网络代理或 Base URL 是否可访问`
  }
  return raw
}

export async function testAgentModelConnection(draft: AgentConfig): Promise<{
  ok: boolean
  latencyMs: number
  reply?: string
  error?: string
}> {
  const startedAt = Date.now()
  try {
    // 关思考或压到最低档；预留 128 token 以兼容无法彻底关思考的模型（如 Claude 5.5 / GPT-6.2）
    const model = resolveLanguageModel(draft, { reasoning: 'off' })
    const { text } = await generateText({
      model,
      prompt: '请仅回复“连接正常”四个字。',
      maxOutputTokens: 128,
      abortSignal: AbortSignal.timeout(20_000)
    })
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      reply: text.trim() || '连接正常'
    }
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: formatAgentError(error)
    }
  }
}
