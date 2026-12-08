import {
  AGENT_PROVIDER_PRESETS,
  type AgentConfig,
  type AgentModelInfo,
  type AgentModelListResult
} from '@common/agent/types'

/**
 * 实时模型目录 —— 直接问服务商官方的「列出模型」接口，保证下拉里永远是最新、真实可用的模型：
 *  - DeepSeek / OpenAI / 兼容协议（硅基流动、OpenRouter、Ollama、自定义）：GET {baseURL}/models
 *  - Anthropic：GET {baseURL}/models（x-api-key + anthropic-version）
 *  - Google：GET {baseURL}/models?key=...，只保留支持 generateContent 的模型
 * 失败（没填 Key / 网络 / 服务端不支持）时回落到预置的 suggestedModels，并把原因带回界面。
 * 结果按 provider+baseURL+key 缓存 10 分钟，避免每次打开设置都打一遍接口。
 */
const CACHE_TTL_MS = 10 * 60_000
const REQUEST_TIMEOUT_MS = 8_000
const cache = new Map<string, AgentModelListResult>()

// OpenAI 的 /models 会混入向量、语音、图像等非对话模型，下拉里没意义
const NON_CHAT_MODEL_RE =
  /(embed|embedding|whisper|tts|transcribe|dall-e|image|moderation|realtime|audio|davinci|babbage|rerank)/i

function cacheKey(config: Pick<AgentConfig, 'provider' | 'baseURL' | 'apiKey'>): string {
  // 不把明文 key 当 Map 键长期留在内存里，取尾 6 位足够区分账号
  return `${config.provider}|${config.baseURL}|${(config.apiKey || '').slice(-6)}`
}

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  const resp = await fetch(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
  return resp.json()
}

function uniqueSorted(models: AgentModelInfo[]): AgentModelInfo[] {
  const map = new Map<string, AgentModelInfo>()
  for (const m of models) if (m.id && !map.has(m.id)) map.set(m.id, m)
  return [...map.values()].sort((a, b) => a.id.localeCompare(b.id))
}

async function fetchLiveModels(
  config: Pick<AgentConfig, 'provider' | 'baseURL' | 'apiKey'>
): Promise<AgentModelInfo[]> {
  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  const base = (config.baseURL || preset.defaultBaseURL || '').trim().replace(/\/+$/, '')
  const apiKey = (config.apiKey || '').trim()
  if (!base) throw new Error('未填写 Base URL')
  if (preset.requiresApiKey && !apiKey && config.provider !== 'openrouter') {
    throw new Error('填写 API Key 后可获取实时模型列表')
  }

  switch (preset.protocol) {
    case 'anthropic': {
      const data = await getJson(`${base}/models?limit=1000`, {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      })
      return (data?.data ?? []).map((m: any) => ({ id: String(m.id), label: m.display_name }))
    }
    case 'google': {
      const data = await getJson(`${base}/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`, {})
      return (data?.models ?? [])
        .filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .map((m: any) => ({
          id: String(m.name || '').replace(/^models\//, ''),
          label: m.displayName
        }))
    }
    default: {
      const data = await getJson(`${base}/models`, apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      const list: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []
      return list
        .map((m) => ({ id: String(m?.id ?? ''), label: m?.name || undefined }))
        .filter((m) => m.id && !NON_CHAT_MODEL_RE.test(m.id))
    }
  }
}

export async function listProviderModels(
  config: Pick<AgentConfig, 'provider' | 'baseURL' | 'apiKey'>,
  force = false
): Promise<AgentModelListResult> {
  const key = cacheKey(config)
  const cached = cache.get(key)
  if (!force && cached && cached.source === 'live' && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached
  }

  const preset = AGENT_PROVIDER_PRESETS[config.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
  try {
    const models = uniqueSorted(await fetchLiveModels(config))
    if (!models.length) throw new Error('服务端未返回可用模型')
    const result: AgentModelListResult = { models, source: 'live', fetchedAt: Date.now() }
    cache.set(key, result)
    return result
  } catch (error) {
    return {
      models: preset.suggestedModels.map((id) => ({ id })),
      source: 'fallback',
      fetchedAt: Date.now(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
