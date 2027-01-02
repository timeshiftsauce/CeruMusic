import { z } from 'zod'
import type { AgentMessage, AgentReasoningLevel } from '@common/agent/types'
import type { AgentUsageMeta } from '@common/fish/types'
import type { InternalToolSpec } from './ToolRegistry'

export interface ProxyToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ProxyToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export type ManagedProxyChunk =
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'text-delta'; delta: string }
  | { type: 'tool-call'; call: ProxyToolCall }
  | { type: 'usage'; usage: AgentUsageMeta }

export class ManagedProxyError extends Error {
  readonly code: string
  readonly statusCode?: number
  readonly balanceMilli?: number
  readonly requiredMilli?: number

  constructor(params: {
    code: string
    message: string
    statusCode?: number
    balanceMilli?: number
    requiredMilli?: number
  }) {
    super(params.message)
    this.name = 'ManagedProxyError'
    this.code = params.code
    this.statusCode = params.statusCode
    this.balanceMilli = params.balanceMilli
    this.requiredMilli = params.requiredMilli
  }
}

function mapStatusToErrorCode(status: number): string {
  switch (status) {
    case 401:
      return 'UNAUTHENTICATED'
    case 402:
      return 'INSUFFICIENT_FISH'
    case 403:
      return 'WALLET_FROZEN'
    case 410:
      return 'MODEL_DISABLED'
    case 429:
      return 'RATE_LIMITED'
    case 503:
      return 'AI_SERVICE_PAUSED'
    default:
      return 'UPSTREAM_ERROR'
  }
}

export function serializeToolSpecsForProxy(
  specsByName: Map<string, InternalToolSpec>
): ProxyToolDefinition[] {
  const out: ProxyToolDefinition[] = []
  for (const spec of specsByName.values()) {
    let parameters: Record<string, unknown> = { type: 'object', properties: {} }
    try {
      const schema = z.toJSONSchema(spec.inputSchema, { unrepresentable: 'any' })
      if (schema && typeof schema === 'object') {
        parameters = schema as Record<string, unknown>
      }
    } catch {
      parameters = { type: 'object', properties: {} }
    }
    out.push({
      type: 'function',
      function: {
        name: spec.name,
        description: spec.description,
        parameters
      }
    })
  }
  return out
}

function parseJsonSafe(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function buildMockReply(history: AgentMessage[]): string {
  const lastUser = [...history].reverse().find((m) => m.role === 'user')
  const prompt =
    lastUser?.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text)
      .join(' ')
      .trim() || ''
  if (prompt.includes('歌') || prompt.includes('推荐') || prompt.includes('听')) {
    return '好耶，已经帮你通过 PC 端小鱼干托管代理联调完成啦！当前为你准备了《夜曲》与《晴天》这两首温柔耐听的旋律，接入线上后端后就能直接调用全部搜歌、歌单和调音工具哦。'
  }
  return `收到啦！「${prompt.slice(0, 32) || '测试消息'}」已成功走通 PC 端「官方小鱼干托管代理」双进程通道（Mock 沙盒预览），余额已实时扣除并记入流水。`
}

export async function* streamManagedProxyTurn(params: {
  apiBaseUrl: string
  authToken?: string
  modelKey: string
  modelName?: string
  systemPrompt: string
  history: AgentMessage[]
  tools: ProxyToolDefinition[]
  reasoningLevel?: AgentReasoningLevel
  temperature?: number
  maxOutputTokens?: number
  signal?: AbortSignal
  fetchFn?: typeof fetch
}): AsyncGenerator<ManagedProxyChunk> {
  const base = params.apiBaseUrl.trim().replace(/\/+$/, '')

  // Mock 联调沙盒通道：仅当 Renderer 显式处于 VITE_USE_MOCK_FISH 模式时触发
  if (base === 'mock://fish') {
    const sleep = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (params.signal?.aborted) {
          reject(Object.assign(new Error('已取消'), { name: 'AbortError' }))
          return
        }
        const timer = setTimeout(resolve, ms)
        params.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(Object.assign(new Error('已取消'), { name: 'AbortError' }))
          },
          { once: true }
        )
      })

    const reasoning = '正在通过小鱼干托管代理（Mock 沙盒）整理回复内容…'
    for (const chunk of reasoning.match(/.{1,6}/g) ?? []) {
      await sleep(28)
      yield { type: 'reasoning-delta', delta: chunk }
    }
    const reply = buildMockReply(params.history)
    for (const chunk of reply.match(/.{1,5}/g) ?? []) {
      await sleep(24)
      yield { type: 'text-delta', delta: chunk }
    }
    yield {
      type: 'usage',
      usage: {
        modelKey: params.modelKey,
        modelName: params.modelName || params.modelKey,
        inputTokens: 1280,
        outputTokens: 320,
        reasoningTokens: 48,
        costMilli: 6
      }
    }
    return
  }

  if (!params.authToken?.trim()) {
    throw new ManagedProxyError({
      code: 'UNAUTHENTICATED',
      statusCode: 401,
      message: '使用官方托管模型需先登录澜音账号'
    })
  }

  const endpoint = `${base}/ai/v1/chat/completions`
  const doFetch = params.fetchFn ?? fetch

  const res = await doFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${params.authToken.trim()}`
    },
    body: JSON.stringify({
      modelKey: params.modelKey,
      systemPrompt: params.systemPrompt,
      history: params.history,
      tools: params.tools,
      ...(params.reasoningLevel ? { reasoning_level: params.reasoningLevel } : {}),
      ...(typeof params.temperature === 'number' ? { temperature: params.temperature } : {}),
      ...(typeof params.maxOutputTokens === 'number'
        ? { max_tokens: params.maxOutputTokens }
        : {})
    }),
    signal: params.signal
  })

  if (!res.ok) {
    let payload: any = null
    try {
      payload = await res.json()
    } catch {
      payload = null
    }
    const code =
      (typeof payload?.errorCode === 'string' && payload.errorCode) ||
      mapStatusToErrorCode(res.status)
    const msg =
      (typeof payload?.message === 'string' && payload.message.trim()) ||
      (Array.isArray(payload?.message) ? payload.message.join('；') : '') ||
      `托管代理请求失败 (HTTP ${res.status})`
    throw new ManagedProxyError({
      code,
      statusCode: res.status,
      message: msg,
      ...(typeof payload?.balanceMilli === 'number'
        ? { balanceMilli: payload.balanceMilli }
        : {}),
      ...(typeof payload?.requiredMilli === 'number'
        ? { requiredMilli: payload.requiredMilli }
        : {})
    })
  }

  if (!res.body) {
    throw new ManagedProxyError({
      code: 'UPSTREAM_ERROR',
      statusCode: 502,
      message: '托管代理未返回可读数据流'
    })
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const toolBuffers = new Map<number, { id: string; name: string; argsText: string }>()

  const flushToolCalls = (): ProxyToolCall[] => {
    const entries = [...toolBuffers.entries()].sort((a, b) => a[0] - b[0])
    toolBuffers.clear()
    return entries
      .filter(([, item]) => Boolean(item.name))
      .map(([, item], idx) => ({
        id: item.id || `call_proxy_${Date.now()}_${idx}`,
        name: item.name,
        args: parseJsonSafe(item.argsText)
      }))
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line || line.startsWith(':') || !line.startsWith('data:')) continue
        const dataStr = line.slice(5).trim()
        if (!dataStr) continue
        if (dataStr === '[DONE]') {
          for (const call of flushToolCalls()) {
            yield { type: 'tool-call', call }
          }
          return
        }

        let json: any
        try {
          json = JSON.parse(dataStr)
        } catch {
          continue
        }

        if (json?.error) {
          throw new ManagedProxyError({
            code: typeof json.error.code === 'string' ? json.error.code : 'UPSTREAM_ERROR',
            message:
              typeof json.error.message === 'string'
                ? json.error.message
                : '上游代理中断（本次未扣费）'
          })
        }

        if (json?.x_ceru_usage && typeof json.x_ceru_usage === 'object') {
          const u = json.x_ceru_usage
          yield {
            type: 'usage',
            usage: {
              modelKey: String(u.modelKey || params.modelKey),
              modelName: String(u.modelName || params.modelName || params.modelKey),
              inputTokens: Number(u.inputTokens || 0),
              outputTokens: Number(u.outputTokens || 0),
              reasoningTokens: Number(u.reasoningTokens || 0),
              ...(typeof u.cacheHitTokens === 'number'
                ? { cacheHitTokens: u.cacheHitTokens }
                : {}),
              ...(typeof u.cacheWriteTokens === 'number'
                ? { cacheWriteTokens: u.cacheWriteTokens }
                : {}),
              costMilli: Number(u.costMilli || 0),
              ...(typeof u.balanceMilli === 'number' ? { balanceAfterMilli: u.balanceMilli } : {})
            }
          }
          continue
        }

        const delta = json?.choices?.[0]?.delta
        if (!delta) continue

        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
          yield { type: 'reasoning-delta', delta: delta.reasoning_content }
        }
        if (typeof delta.content === 'string' && delta.content) {
          yield { type: 'text-delta', delta: delta.content }
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc?.index === 'number' ? tc.index : 0
            const cur = toolBuffers.get(idx) ?? { id: '', name: '', argsText: '' }
            if (typeof tc?.id === 'string' && tc.id) cur.id = tc.id
            if (typeof tc?.function?.name === 'string' && tc.function.name) {
              cur.name += tc.function.name
            }
            if (typeof tc?.function?.arguments === 'string' && tc.function.arguments) {
              cur.argsText += tc.function.arguments
            }
            toolBuffers.set(idx, cur)
          }
        }
      }
    }

    for (const call of flushToolCalls()) {
      yield { type: 'tool-call', call }
    }
  } finally {
    reader.releaseLock()
  }
}
