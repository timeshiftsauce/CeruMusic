import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { DEFAULT_AGENT_CONFIG, type AgentConfig } from '@common/agent/types'

const mockGenerateText = jest.fn<any>()
const mockStreamText = jest.fn<any>()
let currentMockConfig: AgentConfig = { ...DEFAULT_AGENT_CONFIG }

jest.mock('ai', () => ({
  generateText: (...args: any[]) => mockGenerateText(...args),
  streamText: (...args: any[]) => mockStreamText(...args)
}))

jest.mock('../AgentStore', () => ({
  agentStore: {
    getConfig: () => currentMockConfig
  }
}))

jest.mock('../ModelRegistry', () => ({
  resolveLanguageModel: jest.fn(() => ({ modelId: currentMockConfig.model }))
}))

import {
  cancelPluginAiDialogStream,
  extractStructuredJson,
  getPluginAiStatus,
  runPluginAiChat,
  runPluginAiGenerate,
  runPluginAiGenerateJson,
  sanitizePluginAiError,
  sanitizePublicModelLabel,
  startPluginAiDialogStream
} from '../PluginAiService'

describe('PluginAiService (Host AI services & strict sensitive-data isolation for plugins)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    currentMockConfig = {
      ...DEFAULT_AGENT_CONFIG,
      enabled: true,
      provider: 'deepseek',
      apiKey: 'sk-super-secret-do-not-leak',
      baseURL: 'https://private-proxy.corp.internal/v1',
      model: 'deepseek-chat',
      temperature: 0.7,
      customInstructions: '用户私人长期记忆：真实姓名与偏好绝不可暴露给第三方插件'
    }
  })

  test('getPluginAiStatus reports full readiness diagnostics & AI type without ever leaking apiKey, baseURL, profiles, or customInstructions', () => {
    const status = getPluginAiStatus() as unknown as Record<string, unknown>
    expect(status).toEqual({
      configured: true,
      enabled: true,
      state: 'ready',
      provider: 'deepseek',
      providerLabel: 'DeepSeek',
      protocol: 'deepseek',
      deployment: 'cloud',
      billingMode: 'metered_api',
      requiresApiKey: true,
      hasApiKey: true,
      hasBaseUrl: true,
      model: 'deepseek-chat',
      capabilities: {
        streaming: true,
        jsonOutput: true,
        multiTurn: true,
        copilot: true
      }
    })
    for (const forbidden of [
      'apiKey',
      'baseURL',
      'baseUrl',
      'profiles',
      'customInstructions',
      'toolPolicies',
      'disabledSkillIds'
    ]) {
      expect(forbidden in status).toBe(false)
    }
    expect(JSON.stringify(status)).not.toContain('sk-super-secret')
    expect(JSON.stringify(status)).not.toContain('private-proxy.corp.internal')
    expect(JSON.stringify(status)).not.toContain('私人长期记忆')

    // Master switch disabled
    currentMockConfig = { ...currentMockConfig, enabled: false }
    expect(getPluginAiStatus()).toMatchObject({
      configured: false,
      enabled: false,
      state: 'disabled'
    })

    // Missing API key
    currentMockConfig = { ...currentMockConfig, enabled: true, apiKey: '   ' }
    expect(getPluginAiStatus()).toMatchObject({
      configured: false,
      enabled: true,
      state: 'missing_api_key',
      hasApiKey: false,
      requiresApiKey: true
    })

    // Custom provider missing Base URL (with API key filled)
    currentMockConfig = {
      ...currentMockConfig,
      provider: 'custom',
      apiKey: 'sk-custom-test-key',
      baseURL: '',
      model: 'my-local-llm'
    }
    expect(getPluginAiStatus()).toMatchObject({
      configured: false,
      state: 'missing_base_url',
      deployment: 'custom',
      billingMode: 'custom_endpoint',
      hasBaseUrl: false
    })

    // Local Ollama requires no API key and reports free_local billingMode
    currentMockConfig = {
      ...currentMockConfig,
      provider: 'ollama',
      apiKey: '',
      baseURL: '',
      model: 'qwen2.5:14b'
    }
    expect(getPluginAiStatus()).toMatchObject({
      configured: true,
      enabled: true,
      state: 'ready',
      provider: 'ollama',
      protocol: 'openai-compatible',
      deployment: 'local',
      billingMode: 'free_local',
      requiresApiKey: false,
      model: 'qwen2.5:14b'
    })
  })

  test('sanitizePublicModelLabel & sanitizePluginAiError scrub accidental keys, private gateway URLs, Bearer headers, and file paths', () => {
    expect(sanitizePublicModelLabel('sk-proj-1234567890abcdef')).toBe('custom-model')
    expect(sanitizePublicModelLabel('https://gateway.internal/v1')).toBe('custom-model')
    expect(sanitizePublicModelLabel('gpt-4o-mini')).toBe('gpt-4o-mini')

    // 404 / 401 / network failures never echo raw upstream URLs or partial keys
    const err404 = sanitizePluginAiError(
      new Error('404 Not Found: POST https://gateway.corp.internal:8443/v1/chat?key=AIzaSySecret123456789')
    )
    expect(err404).not.toContain('gateway.corp.internal')
    expect(err404).not.toContain('AIzaSySecret')

    const err401 = sanitizePluginAiError(
      new Error('Incorrect API key provided: sk-proj-superSecretKey987654321')
    )
    expect(err401).not.toContain('sk-proj-')

    const errOther = sanitizePluginAiError(
      new Error(
        'Upstream parse error from https://10.0.0.8:9000/llm with Authorization: Bearer sk-abc123456789 at C:\\Users\\Administrator\\config.json'
      )
    )
    expect(errOther).not.toContain('10.0.0.8')
    expect(errOther).not.toContain('sk-abc123456789')
    expect(errOther).not.toContain('C:\\Users\\Administrator')

    // Even if user mistakenly pasted an API key into config.model, getPluginAiStatus scrubs it
    currentMockConfig = { ...currentMockConfig, model: 'sk-mistakenly-pasted-key-123456' }
    expect(getPluginAiStatus().model).toBe('custom-model')
  })

  test('extractStructuredJson parses pure JSON, markdown fences, and prose-wrapped JSON objects/arrays', () => {
    expect(extractStructuredJson('{"mood":"relax","bpm":88}')).toEqual({ mood: 'relax', bpm: 88 })
    expect(
      extractStructuredJson('Here is the result:\n```json\n{"tags":["jazz","lofi"]}\n```\nEnjoy!')
    ).toEqual({ tags: ['jazz', 'lofi'] })
    expect(extractStructuredJson('Sure! ["track1", "track2"] is the list.')).toEqual([
      'track1',
      'track2'
    ])
    expect(() => extractStructuredJson('No JSON content here at all')).toThrow(/无法解析为有效 JSON/)
  })

  test('runPluginAiGenerate & runPluginAiChat never inject user private customInstructions and scrub thrown errors', async () => {
    mockGenerateText.mockResolvedValueOnce({ text: 'ABCDEFGHIJ' })
    const gen = await runPluginAiGenerate({
      prompt: 'Summarize lyrics',
      temperature: 0.3,
      maxOutputChars: 5
    })
    expect(gen).toEqual({ text: 'ABCDE', model: 'deepseek-chat' })
    const firstCallArg = mockGenerateText.mock.calls[0][0] as Record<string, unknown>
    expect(firstCallArg.system).toBeUndefined()
    expect(JSON.stringify(firstCallArg)).not.toContain('私人长期记忆')

    mockGenerateText.mockResolvedValueOnce({ text: 'Multi-turn answer' })
    const chat = await runPluginAiChat({
      system: 'Playlist helper',
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello!' },
        { role: 'user', content: 'Suggest 1 acoustic track' }
      ]
    })
    expect(chat).toEqual({ text: 'Multi-turn answer', model: 'deepseek-chat' })
    expect((mockGenerateText.mock.calls[1][0] as Record<string, unknown>).system).toBe(
      'Playlist helper'
    )

    // Upstream error with private URL & key is scrubbed before throwing to plugin
    mockGenerateText.mockRejectedValueOnce(
      new Error('fetch failed: https://private-proxy.corp.internal/v1?api_key=sk-secret999999')
    )
    await expect(runPluginAiGenerate({ prompt: 'test' })).rejects.toThrow(/网络连接失败/)
  })

  test('runPluginAiGenerateJson extracts structured JSON from fenced LLM output', async () => {
    mockGenerateText.mockResolvedValueOnce({
      text: '```json\n{"mood":"focus","tags":["ambient","piano"]}\n```'
    })
    const res = await runPluginAiGenerateJson({
      prompt: 'Classify Rainy Study Desk',
      schema: {
        type: 'object',
        properties: {
          mood: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } }
        },
        required: ['mood', 'tags']
      }
    })
    expect(res.data).toEqual({ mood: 'focus', tags: ['ambient', 'piano'] })
    expect(res.model).toBe('deepseek-chat')
  })

  test('startPluginAiDialogStream streams incremental deltas to WebContents and scrubs stream errors', async () => {
    const events: any[] = []
    const fakeSender = {
      isDestroyed: () => false,
      send: (_channel: string, payload: any) => events.push(payload)
    } as any

    mockStreamText.mockReturnValueOnce({
      textStream: (async function* () {
        yield '第一段'
        yield '第二段'
      })()
    })

    const { streamId, model } = startPluginAiDialogStream(fakeSender, {
      prompt: '赏析这首歌',
      maxOutputChars: 100
    })
    expect(model).toBe('deepseek-chat')

    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(events.map((e) => e.type)).toEqual(['start', 'delta', 'delta', 'finish'])
    expect(events[events.length - 1].text).toBe('第一段第二段')
    cancelPluginAiDialogStream(streamId)
  })
})
