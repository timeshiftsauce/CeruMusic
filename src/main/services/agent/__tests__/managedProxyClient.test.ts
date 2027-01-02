import { describe, expect, jest, test } from '@jest/globals'
import { z } from 'zod'
import {
  coinStackCountForMilli,
  formatFishAmount,
  formatYuanPrice
} from '@common/fish/types'
import {
  ManagedProxyError,
  serializeToolSpecsForProxy,
  streamManagedProxyTurn,
  type ManagedProxyChunk
} from '../ManagedProxyClient'
import type { InternalToolSpec } from '../ToolRegistry'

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

  test('maps 402 / 403 / 410 HTTP errors to structured ManagedProxyError', async () => {
    for (const [status, code] of [
      [402, 'INSUFFICIENT_FISH'],
      [403, 'WALLET_FROZEN'],
      [410, 'MODEL_DISABLED']
    ] as const) {
      const mockFetch = jest.fn(async () =>
        new Response(
          JSON.stringify({
            errorCode: code,
            message: `err_${code}`,
            balanceMilli: 0,
            requiredMilli: 10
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
        balanceMilli: 0,
        requiredMilli: 10
      })
      expect(new ManagedProxyError({ code, message: 'x' }).code).toBe(code)
    }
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
})
