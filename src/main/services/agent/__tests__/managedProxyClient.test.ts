import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, jest, test } from '@jest/globals'
import { z } from 'zod'
import {
  coinStackCountForMilli,
  formatFishAmount,
  formatLedgerRemark,
  formatLedgerTokenMeta,
  formatYuanPrice
} from '@common/fish/types'
import {
  ManagedProxyError,
  serializeToolSpecsForProxy,
  streamManagedProxyTurn,
  type ManagedProxyChunk
} from '../ManagedProxyClient'
import { WebSearchService } from '../WebSearchService'
import type { InternalToolSpec } from '../ToolRegistry'

jest.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
    getVersion: () => '2.7.0'
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(`dpapi:${plain}`, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^dpapi:/, '')
  }
}))

// Lazy import after electron mock
import { AgentStore } from '../AgentStore'

const tmpDirs: string[] = []
afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true })
  }
})

function buildSseResponse(events: string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(ev))
      }
      controller.close()
    }
  })
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' }
  })
}

describe('fish types & ManagedProxyClient', () => {
  test('formatFishAmount & helpers format integer milli-fish deterministically', () => {
    expect(formatFishAmount(0)).toBe('0.00')
    expect(formatFishAmount(6, 3)).toBe('0.006')
    expect(formatFishAmount(50000, 0)).toBe('50')
    expect(formatFishAmount(150250, 2)).toBe('150.25')
    expect(formatYuanPrice(2000)).toBe('20')
    expect(formatYuanPrice(1990)).toBe('19.90')
    expect(coinStackCountForMilli(10000)).toBe(1)
    expect(coinStackCountForMilli(50000)).toBe(2)
    expect(coinStackCountForMilli(150000)).toBe(3)
  })

  test('serializeToolSpecsForProxy emits OpenAI function tool schema', () => {
    const specs = new Map<string, InternalToolSpec>()
    specs.set('player_set_volume', {
      name: 'player_set_volume',
      title: '设置音量',
      description: '将播放器音量调整到 0-100',
      category: 'player',
      risk: 'mutate',
      defaultPolicy: 'auto',
      source: 'builtin',
      parameterSummary: ['volume'],
      inputSchema: z.object({ volume: z.number().min(0).max(100) }),
      run: async () => ({ llmOutput: { ok: true } })
    })
    const defs = serializeToolSpecsForProxy(specs)
    expect(defs).toHaveLength(1)
    expect(defs[0].type).toBe('function')
    expect(defs[0].function.name).toBe('player_set_volume')
    expect((defs[0].function.parameters as any).properties?.volume).toBeDefined()
  })

  test('parses SSE reasoning, content, tool_calls and x_ceru_usage settlement', async () => {
    const mockFetch = jest.fn(async () =>
      buildSseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '正在搜歌…' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: '为你播放《夜曲》' } }] })}\n\n`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'tc_1',
                    function: { name: 'music_search', arguments: '{"keyword":' }
                  }
                ]
              }
            }
          ]
        })}\n\n`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    function: { arguments: '"夜曲"}' }
                  }
                ]
              }
            }
          ]
        })}\n\n`,
        `data: ${JSON.stringify({
          x_ceru_usage: {
            modelKey: 'ceru-deepseek-v4',
            modelName: 'DeepSeek V4 (极速)',
            inputTokens: 1500,
            outputTokens: 500,
            reasoningTokens: 40,
            costMilli: 6,
            balanceMilli: 49994
          }
        })}\n\n`,
        'data: [DONE]\n\n'
      ])
    ) as unknown as typeof fetch

    const chunks: ManagedProxyChunk[] = []
    for await (const ch of streamManagedProxyTurn({
      apiBaseUrl: 'https://api.example.com/api',
      authToken: 'jwt_test',
      modelKey: 'ceru-deepseek-v4',
      modelName: 'DeepSeek V4 (极速)',
      systemPrompt: 'sys',
      history: [],
      tools: [],
      fetchFn: mockFetch
    })) {
      chunks.push(ch)
    }

    expect(chunks.find((c) => c.type === 'reasoning-delta')).toEqual({
      type: 'reasoning-delta',
      delta: '正在搜歌…'
    })
    expect(chunks.find((c) => c.type === 'text-delta')).toEqual({
      type: 'text-delta',
      delta: '为你播放《夜曲》'
    })
    expect(chunks.find((c) => c.type === 'tool-call')).toEqual({
      type: 'tool-call',
      call: { id: 'tc_1', name: 'music_search', args: { keyword: '夜曲' } }
    })
    expect(chunks.find((c) => c.type === 'usage')).toEqual({
      type: 'usage',
      usage: {
        modelKey: 'ceru-deepseek-v4',
        modelName: 'DeepSeek V4 (极速)',
        inputTokens: 1500,
        outputTokens: 500,
        reasoningTokens: 40,
        costMilli: 6,
        balanceAfterMilli: 49994
      }
    })
  })

  test('sends exact ceru-backend ProxyChatRequestInput contract fields', async () => {
    let capturedUrl = ''
    let capturedHeaders: Record<string, string> = {}
    let capturedBody: Record<string, unknown> = {}

    const mockFetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url)
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>
      capturedBody = JSON.parse(String(init?.body ?? '{}'))
      return buildSseResponse(['data: [DONE]\n\n'])
    }) as unknown as typeof fetch

    for await (const _ of streamManagedProxyTurn({
      apiBaseUrl: 'https://api.example.com/api/',
      authToken: 'jwt_contract_test',
      modelKey: 'ceru-deepseek-v4',
      modelName: 'DeepSeek V4 (极速)',
      systemPrompt: 'sys_prompt',
      history: [
        {
          id: 'u1',
          role: 'user',
          parts: [{ type: 'text', text: 'hello' }],
          createdAt: 100
        }
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'player_pause',
            description: 'pause',
            parameters: { type: 'object', properties: {} }
          }
        }
      ],
      reasoningLevel: 'high',
      temperature: 0.4,
      maxOutputTokens: 1024,
      fetchFn: mockFetch
    })) {
      // consume stream
    }

    expect(capturedUrl).toBe('https://api.example.com/api/ai/v1/chat/completions')
    expect(capturedHeaders.Authorization).toBe('Bearer jwt_contract_test')
    expect(capturedBody).toMatchObject({
      modelKey: 'ceru-deepseek-v4',
      systemPrompt: 'sys_prompt',
      reasoning_level: 'high',
      temperature: 0.4,
      max_tokens: 1024
    })
    expect(capturedBody).not.toHaveProperty('reasoningLevel')
    expect(capturedBody).not.toHaveProperty('maxOutputTokens')
    expect(Array.isArray(capturedBody.history)).toBe(true)
    expect(Array.isArray(capturedBody.tools)).toBe(true)
  })

  test('maps 401 / 402 / 403 / 410 / 429 / 503 HTTP errors to structured ManagedProxyError', async () => {
    for (const [status, code] of [
      [401, 'UNAUTHENTICATED'],
      [402, 'INSUFFICIENT_FISH'],
      [403, 'WALLET_FROZEN'],
      [410, 'MODEL_DISABLED'],
      [429, 'RATE_LIMITED'],
      [503, 'AI_SERVICE_PAUSED']
    ] as const) {
      const mockFetch = jest.fn(async () =>
        new Response(
          JSON.stringify({
            message: `err_${code}`,
            ...(status === 402 ? { balanceMilli: 0, requiredMilli: 10 } : {})
          }),
          { status, headers: { 'Content-Type': 'application/json' } }
        )
      ) as unknown as typeof fetch

      const iter = streamManagedProxyTurn({
        apiBaseUrl: 'https://api.example.com/api',
        authToken: 'jwt_test',
        modelKey: 'ceru-deepseek-v4',
        systemPrompt: 'sys',
        history: [],
        tools: [],
        fetchFn: mockFetch
      })

      await expect(iter.next()).rejects.toMatchObject({
        name: 'ManagedProxyError',
        code,
        statusCode: status,
        ...(status === 402 ? { balanceMilli: 0, requiredMilli: 10 } : {})
      })
      expect(new ManagedProxyError({ code, message: 'x' }).code).toBe(code)
    }
  })

  test('AgentStore persists managed_proxy config and never stores authToken on disk', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceru-agent-store-'))
    tmpDirs.push(baseDir)
    const store = new AgentStore(baseDir)
    const updated = await store.updateConfig({
      routeMode: 'managed_proxy',
      managedModelKey: 'ceru-claude-sonnet',
      managedModelName: 'Claude Sonnet 5.5',
      ...({ authToken: 'secret_jwt_should_not_persist' } as any)
    })

    expect(updated.routeMode).toBe('managed_proxy')
    expect(updated.managedModelKey).toBe('ceru-claude-sonnet')
    expect(updated.managedModelName).toBe('Claude Sonnet 5.5')

    const reloaded = new AgentStore(baseDir).getConfig()
    expect(reloaded.routeMode).toBe('managed_proxy')
    expect(reloaded.managedModelKey).toBe('ceru-claude-sonnet')
    expect(reloaded.managedModelName).toBe('Claude Sonnet 5.5')

    const rawFiles = fs
      .readdirSync(baseDir)
      .map((f) => path.join(baseDir, f))
      .filter((p) => fs.statSync(p).isFile())
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n')
    expect(rawFiles).toContain('managed_proxy')
    expect(rawFiles).not.toContain('secret_jwt_should_not_persist')
    expect(rawFiles).not.toContain('authToken')
  })

  test('supports mock://fish sandbox streaming cleanly with usage settlement', async () => {
    const chunks: ManagedProxyChunk[] = []
    for await (const ch of streamManagedProxyTurn({
      apiBaseUrl: 'mock://fish',
      modelKey: 'ceru-deepseek-v4',
      modelName: 'DeepSeek V4 (极速)',
      systemPrompt: 'sys',
      history: [
        {
          id: 'u1',
          role: 'user',
          parts: [{ type: 'text', text: '推荐两首歌' }],
          createdAt: 1
        }
      ],
      tools: []
    })) {
      chunks.push(ch)
    }
    const text = chunks
      .filter((c): c is Extract<ManagedProxyChunk, { type: 'text-delta' }> => c.type === 'text-delta')
      .map((c) => c.delta)
      .join('')
    expect(text).toContain('夜曲')
    expect(chunks.some((c) => c.type === 'usage' && c.usage.costMilli === 6)).toBe(true)
  })

  test('routes WebSearchService.searchWeb through managed proxy and invokes onUsage', async () => {
    let capturedUrl = ''
    let capturedAuth = ''
    let capturedBody: Record<string, unknown> = {}
    const onUsage = jest.fn()
    const svc = new WebSearchService({
      dnsCheckEnabled: false,
      transport: async (req) => {
        if (req.url.includes('/ai/v1/tools/search')) {
          capturedUrl = req.url
          capturedAuth = req.headers?.Authorization || ''
          capturedBody = JSON.parse(req.body || '{}')
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            finalUrl: req.url,
            body: JSON.stringify({
              code: 0,
              success: true,
              data: {
                results: [
                  {
                    title: '澜音官方公告',
                    url: 'https://cerumusic.top/news',
                    snippet: '全新小鱼干与缓存计费上线'
                  }
                ],
                x_ceru_usage: {
                  modelKey: 'deepseek-tools-search',
                  modelName: '小酱联网搜索',
                  costMilli: 20,
                  balanceMilli: 9980
                }
              }
            })
          }
        }
        return { status: 200, headers: {}, finalUrl: req.url, body: '{}' }
      }
    })
    const res = await svc.searchWeb({
      query: '澜音',
      limit: 3,
      deepseekAuth: {
        mode: 'managed_proxy',
        apiKey: 'jwt_test',
        baseURL: 'https://api.example.com/api',
        onUsage
      }
    })
    expect(capturedUrl).toBe('https://api.example.com/api/ai/v1/tools/search')
    expect(capturedAuth).toBe('Bearer jwt_test')
    expect(capturedBody.query).toBe('澜音')
    expect(capturedBody.ori_question).toBe('澜音')
    expect(capturedBody.need_content).toBe(false)
    expect(res.results.length).toBeGreaterThan(0)
    expect(res.results[0].url).toBe('https://cerumusic.top/news')
    expect(onUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        modelKey: 'deepseek-tools-search',
        costMilli: 20,
        balanceAfterMilli: 9980
      })
    )
  })

  test('routes WebSearchService.fetchPublicWebPage through managed proxy and falls back on empty/500', async () => {
    const onUsage = jest.fn()
    const svcOk = new WebSearchService({
      dnsCheckEnabled: false,
      transport: async (req) => {
        if (req.url.includes('/ai/v1/tools/fetch')) {
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            finalUrl: req.url,
            body: JSON.stringify({
              code: 0,
              success: true,
              data: {
                title: '澜音文档',
                content: '这是正文内容',
                x_ceru_usage: {
                  modelKey: 'deepseek-tools-fetch',
                  modelName: '网页内容读取',
                  costMilli: 20,
                  balanceMilli: 9960
                }
              }
            })
          }
        }
        return { status: 200, headers: {}, finalUrl: req.url, body: '' }
      }
    })
    const okRes = await svcOk.fetchPublicWebPage({
      url: 'https://cerumusic.top/doc',
      deepseekAuth: {
        mode: 'managed_proxy',
        apiKey: 'jwt_test',
        baseURL: 'https://api.example.com/api',
        onUsage
      }
    })
    expect(okRes.ok).toBe(true)
    expect(okRes.title).toBe('澜音文档')
    expect(okRes.markdown).toContain('这是正文内容')
    expect(onUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        modelKey: 'deepseek-tools-fetch',
        costMilli: 20,
        balanceAfterMilli: 9960
      })
    )

    // Fallback to direct public page fetch when managed proxy returns 500
    const svcFallback = new WebSearchService({
      dnsCheckEnabled: false,
      transport: async (req) => {
        if (req.url.includes('/ai/v1/tools/fetch')) {
          return { status: 500, headers: {}, finalUrl: req.url, body: '{}' }
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          finalUrl: req.url,
          body: '<html><head><title>直连标题</title></head><body><p>直连回退正文</p></body></html>'
        }
      }
    })
    const fbRes = await svcFallback.fetchPublicWebPage({
      url: 'https://cerumusic.top/fallback',
      deepseekAuth: {
        mode: 'managed_proxy',
        apiKey: 'jwt_test',
        baseURL: 'https://api.example.com/api'
      }
    })
    expect(fbRes.ok).toBe(true)
    expect(fbRes.markdown).toContain('直连回退正文')
  })

  test('forwards cacheHitTokens/cacheWriteTokens and formats ledger copy edge cases', async () => {
    const mockFetch = jest.fn(async () =>
      buildSseResponse([
        `data: ${JSON.stringify({
          x_ceru_usage: {
            modelKey: 'ceru-ds-flash',
            modelName: '大肥鱼极速版',
            inputTokens: 10000,
            outputTokens: 500,
            cacheHitTokens: 8000,
            cacheWriteTokens: 200,
            reasoningTokens: 0,
            costMilli: 32,
            balanceMilli: 9968
          }
        })}\n\n`,
        'data: [DONE]\n\n'
      ])
    ) as unknown as typeof fetch

    const chunks: ManagedProxyChunk[] = []
    for await (const ch of streamManagedProxyTurn({
      apiBaseUrl: 'https://api.example.com/api',
      authToken: 'jwt_cache',
      modelKey: 'ceru-ds-flash',
      modelName: '大肥鱼极速版',
      systemPrompt: 'sys',
      history: [],
      tools: [],
      fetchFn: mockFetch
    })) {
      chunks.push(ch)
    }
    expect(chunks.find((c) => c.type === 'usage')).toEqual({
      type: 'usage',
      usage: expect.objectContaining({
        cacheHitTokens: 8000,
        cacheWriteTokens: 200,
        costMilli: 32,
        balanceAfterMilli: 9968
      })
    })

    expect(formatLedgerRemark('小酱对话代理扣费 · 大肥鱼极速版')).toBe('小酱对话 · 大肥鱼极速版')
    expect(formatLedgerRemark('官方小鱼干托管 · DeepSeek')).toBe('澜音官方 · DeepSeek')
    expect(formatLedgerRemark('', '大肥鱼极速版')).toBe('小酱对话 · 大肥鱼极速版')
    expect(formatLedgerTokenMeta({ inputTokens: 1000, outputTokens: 0, cacheHitTokens: 0 })).toBe('输入 1k · 输出 0')
    expect(formatLedgerTokenMeta({ inputTokens: 1000, outputTokens: 50, cacheHitTokens: 1000 })).toBe('输入 1k（缓存 100%）· 输出 50')
    expect(formatLedgerTokenMeta({ inputTokens: 1000, outputTokens: 50, cacheHitTokens: 1500 })).toBe('输入 1k（缓存 100%）· 输出 50')
  })
})
