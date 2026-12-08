import { describe, expect, jest, test } from '@jest/globals'

jest.mock('../../networkProxy', () => ({
  getRequestAgentsFor: jest.fn(() => null)
}))

import {
  WebSearchService,
  cleanWikipediaParsedHtml,
  htmlToCleanMarkdown,
  parseDeepSeekSearchResponse,
  parseSearxngResponse,
  parseSo360Html,
  parseWikipediaApiJson,
  resolveDeepSeekAuthFromConfig,
  type HttpTransport
} from '../WebSearchService'

describe('WebSearchService & Verified Zero-Key Engines', () => {
  test('parses 360 Search HTML (data-mdurl), Wikipedia API JSON, and SearXNG JSON/HTML', () => {
    const so360Html = `
      <li class="res-list">
        <h3 class="res-title">
          <a href="https://www.so.com/link?m=encrypted" data-mdurl="https://music.163.com/playlist?id=12773433523">
            <em>2025</em>陶喆演唱会深圳站 - <em>歌单</em> - 网易云音乐
          </a>
        </h3>
        <div class="res-comm-con">
          <span class="res-list-summary" data-result-summary>收录陶喆 2025 Soul Power II 巡演深圳站完整现场曲目单。</span>
        </div>
      </li>
    `
    const soItems = parseSo360Html(so360Html, 5)
    expect(soItems).toHaveLength(1)
    expect(soItems[0].url).toBe('https://music.163.com/playlist?id=12773433523')
    expect(soItems[0].title).toBe('2025陶喆演唱会深圳站 - 歌单 - 网易云音乐')
    expect(soItems[0].snippet).toContain('Soul Power II')

    const wikiJson = {
      query: {
        pages: [
          {
            index: 1,
            title: '最伟大的作品',
            fullurl: 'https://zh.wikipedia.org/wiki/%E6%9C%80%E4%BC%9F%E5%A4%A7%E7%9A%84%E4%BD%9C%E5%93%81',
            extract: '《最伟大的作品》是周杰伦于 2022 年 7 月 15 日发行的第 15 张录音室专辑。'
          }
        ]
      }
    }
    const wikiItems = parseWikipediaApiJson(wikiJson, 5)
    expect(wikiItems).toHaveLength(1)
    expect(wikiItems[0].domain).toBe('zh.wikipedia.org')

    const searxJson = JSON.stringify({
      results: [
        {
          title: 'City Pop History & Essential Albums',
          url: 'https://citypop.example.org/guide',
          content: 'Tatsuro Yamashita and Mariya Takeuchi pioneered late-70s Japanese City Pop.'
        }
      ]
    })
    const searxItems = parseSearxngResponse(searxJson, 5)
    expect(searxItems).toHaveLength(1)
    expect(searxItems[0].source).toBe('searxng')
  })

  test('interleaves official APIs + 360 Search, deduplicates multi-source hits, and respects cooldowns', async () => {
    const calls: string[] = []
    const mockTransport: HttpTransport = async (req) => {
      calls.push(req.url)
      if (req.url.includes('so.com')) {
        return {
          status: 429,
          headers: {},
          body: ''
        }
      }
      if (req.url.includes('wikipedia.org')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            query: {
              pages: [
                {
                  index: 1,
                  title: '最伟大的作品',
                  fullurl: 'https://zh.wikipedia.org/wiki/%E6%9C%80%E4%BC%9F%E5%A4%A7%E7%9A%84%E4%BD%9C%E5%93%81',
                  extract: '《最伟大的作品》收录 12 首歌曲。'
                }
              ]
            }
          })
        }
      }
      if (req.url.includes('itunes.apple.com/search')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            results: [
              {
                collectionName: '最伟大的作品',
                artistName: '周杰伦',
                trackCount: 12,
                releaseDate: '2022-07-15T08:00:00Z',
                primaryGenreName: '国语流行',
                collectionViewUrl: 'https://music.apple.com/hk/album/greatest/1721454339?uo=4'
              }
            ]
          })
        }
      }
      if (req.url.includes('musicbrainz.org')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            releases: [
              {
                id: '84b0bb57-64d3-4024-876c-d10a1b9708e8',
                score: 100,
                title: '最伟大的作品',
                date: '2022-07-15',
                'track-count': 12,
                'artist-credit': [{ name: '周杰伦' }]
              }
            ]
          })
        }
      }
      return { status: 200, headers: {}, body: '' }
    }

    const svc = new WebSearchService({ transport: mockTransport, dnsCheckEnabled: false })
    const first = await svc.searchWeb({
      query: '周杰伦 最伟大的作品 专辑 曲目',
      mode: 'auto',
      limit: 5
    })

    expect(first.resultCount).toBe(3)
    expect(first.results.map((r) => r.source)).toEqual(
      expect.arrayContaining(['wikipedia', 'itunes', 'musicbrainz'])
    )
    expect(first.partialFailures).toEqual(
      expect.arrayContaining([expect.objectContaining({ engine: 'so360', reason: 'rate_limited' })])
    )

    // Subsequent call must skip `so360` during active rate-limit cooldown
    calls.length = 0
    const second = await svc.searchWeb({
      query: '周杰伦 最伟大的作品 专辑',
      mode: 'auto',
      includeDomains: ['music.apple.com']
    })
    expect(calls.some((u) => u.includes('so.com'))).toBe(false)
    expect(second.results).toHaveLength(1)
    expect(second.results[0].domain).toBe('music.apple.com')
  })

  test('preserves Wikipedia action=parse tracklist tables and Apple Music official tracklist fast-path', async () => {
    const wikiParsedHtml = `
      <div class="mw-parser-output">
        <p>《最伟大的作品》是周杰伦第15张录音室专辑，收录了12首完整曲目，于2022年7月15日正式发行，全球同步上线。</p>
        <h2>曲目<span class="mw-editsection">[<a href="/w/index.php" title="编辑章节">编辑</a>]</span></h2>
        <table class="tracklist">
          <tr><th>曲序</th><th>曲目</th><th>作词</th><th>时长</th></tr>
          <tr><td>1.</td><td>Intro</td><td>无<sup class="reference">[1]</sup></td><td>0:29</td></tr>
          <tr><td>2.</td><td>最伟大的作品</td><td>黄俊郎、谢迪</td><td>4:04</td></tr>
          <tr><td>3.</td><td>还在流浪</td><td>方文山</td><td>4:26</td></tr>
        </table>
      </div>
    `
    const cleaned = cleanWikipediaParsedHtml(wikiParsedHtml)
    const converted = htmlToCleanMarkdown(cleaned, 6500)
    expect(converted.markdown).toContain('## 曲目')
    expect(converted.markdown).not.toContain('编辑')
    expect(converted.markdown).toContain('还在流浪')

    const mockTransport: HttpTransport = async (req) => {
      if (req.url.includes('zh.wikipedia.org/w/api.php') && req.url.includes('action=parse')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            parse: {
              title: '最伟大的作品',
              displaytitle: '最伟大的作品',
              text: wikiParsedHtml
            }
          })
        }
      }
      if (req.url.includes('itunes.apple.com/lookup')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            results: [
              {
                wrapperType: 'collection',
                collectionName: '最伟大的作品',
                artistName: '周杰伦',
                releaseDate: '2022-07-15T00:00:00Z',
                trackCount: 2
              },
              {
                wrapperType: 'track',
                trackNumber: 1,
                trackName: 'Intro',
                artistName: '周杰伦',
                trackTimeMillis: 29000
              },
              {
                wrapperType: 'track',
                trackNumber: 2,
                trackName: '最伟大的作品',
                artistName: '周杰伦',
                trackTimeMillis: 244000
              }
            ]
          })
        }
      }
      if (req.url === 'https://public.example.com/redirect-ssrf') {
        return {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/internal-secret' },
          body: ''
        }
      }
      if (req.url === 'https://public.example.com/gated') {
        return {
          status: 403,
          headers: { 'content-type': 'text/html' },
          body: '<html><head><title>Just a moment...</title></head><body>cf-turnstile</body></html>'
        }
      }
      return { status: 404, headers: {}, body: '' }
    }

    const svc = new WebSearchService({ transport: mockTransport, dnsCheckEnabled: false })

    const wikiRes = await svc.fetchPublicWebPage({
      url: 'https://zh.wikipedia.org/wiki/%E6%9C%80%E4%BC%9F%E5%A4%A7%E7%9A%84%E4%BD%9C%E5%93%81'
    })
    expect(wikiRes.ok).toBe(true)
    expect(wikiRes.markdown).toContain('还在流浪')

    const appleRes = await svc.fetchPublicWebPage({
      url: 'https://music.apple.com/hk/album/%E6%9C%80%E5%81%89%E5%A4%A7%E7%9A%84%E4%BD%9C%E5%93%81/1721454339'
    })
    expect(appleRes.ok).toBe(true)
    expect(appleRes.markdown).toContain('02. **最伟大的作品** (04:04)')

    // SSRF & challenge checks remain intact
    for (const badUrl of [
      'http://127.0.0.1:3000/api',
      'http://localhost:11434/api/tags',
      'http://192.168.1.1/admin',
      'http://169.254.169.254/latest/meta-data/',
      'file:///C:/Windows/win.ini'
    ]) {
      const blocked = await svc.fetchPublicWebPage({ url: badUrl })
      expect(blocked.ok).toBe(false)
    }

    const redirBlocked = await svc.fetchPublicWebPage({
      url: 'https://public.example.com/redirect-ssrf'
    })
    expect(redirBlocked.ok).toBe(false)
    expect(redirBlocked.error).toContain('SSRF')

    const gated = await svc.fetchPublicWebPage({ url: 'https://public.example.com/gated' })
    expect(gated.ok).toBe(false)
    expect(gated.blockedByChallenge).toBe(true)
  })

  test('reuses existing DeepSeek sk key automatically to lead with DeepSeek official search/fetch while aggregating Wikipedia & music APIs', async () => {
    const auth = resolveDeepSeekAuthFromConfig({
      provider: 'deepseek',
      apiKey: 'sk-existing-user-key',
      baseURL: 'https://api.deepseek.com',
      profiles: {}
    })
    expect(auth).toEqual({
      apiKey: 'sk-existing-user-key',
      baseURL: 'https://api.deepseek.com/v1'
    })

    // Non-DeepSeek providers never activate DeepSeek tools endpoint
    expect(
      resolveDeepSeekAuthFromConfig({
        provider: 'siliconflow',
        apiKey: 'sk-sf-key',
        baseURL: 'https://api.siliconflow.cn/v1',
        profiles: {}
      })
    ).toBeNull()

    const parsedDs = parseDeepSeekSearchResponse(
      JSON.stringify({
        results: [
          {
            rerank_score: 2.91,
            title: '2026 陶喆世界巡回演唱会歌单与城市汇总',
            url: 'https://concert.example.com/david-tao-2026',
            snippet: '收录 28 首现场曲目。',
            summary: '完整介绍 2026 陶喆 Soul Power II Plus 巡演各站固定曲目与安可曲目。'
          }
        ]
      }),
      5
    )
    expect(parsedDs).toHaveLength(1)
    expect(parsedDs[0].source).toBe('deepseek')
    expect(parsedDs[0].summary).toContain('安可曲目')

    const calledUrls: string[] = []
    const mockTransport: HttpTransport = async (req) => {
      calledUrls.push(req.url)
      if (req.url === 'https://api.deepseek.com/v1/tools/search') {
        expect(req.headers?.Authorization).toBe('Bearer sk-existing-user-key')
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            results: [
              {
                rerank_score: 2.88,
                title: '最伟大的作品 - 周杰伦专辑深度解析',
                url: 'https://review.example.com/jay-2022',
                snippet: '2022 年 7 月发行，共 12 首作品。',
                summary: '详细梳理专辑幕后创作与巴黎 MV 取景地。'
              },
              {
                rerank_score: 2.75,
                title: '最伟大的作品 - 维基百科',
                url: 'https://zh.wikipedia.org/wiki/%E6%9C%80%E4%BC%9F%E5%A4%A7%E7%9A%84%E4%BD%9C%E5%93%81',
                snippet: '周杰伦第 15 张录音室专辑。'
              }
            ]
          })
        }
      }
      if (req.url === 'https://api.deepseek.com/v1/tools/fetch') {
        expect(req.headers?.Authorization).toBe('Bearer sk-existing-user-key')
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            title: '演唱会曲目全记录',
            content: '# 演唱会曲目全记录\n\n1. 找自己\n2. 普通朋友\n3. 爱很简单'
          })
        }
      }
      if (req.url.includes('wikipedia.org')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            query: {
              pages: [
                {
                  index: 1,
                  title: '最伟大的作品',
                  fullurl:
                    'https://zh.wikipedia.org/wiki/%E6%9C%80%E4%BC%9F%E5%A4%A7%E7%9A%84%E4%BD%9C%E5%93%81',
                  extract: '《最伟大的作品》是周杰伦第 15 张录音室专辑。'
                }
              ]
            }
          })
        }
      }
      if (req.url.includes('itunes.apple.com/search')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            results: [
              {
                collectionName: '最伟大的作品',
                artistName: '周杰伦',
                trackCount: 12,
                releaseDate: '2022-07-15T00:00:00Z',
                collectionViewUrl: 'https://music.apple.com/hk/album/greatest/1721454339'
              }
            ]
          })
        }
      }
      if (req.url.includes('musicbrainz.org')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ releases: [] })
        }
      }
      return { status: 200, headers: {}, body: '' }
    }

    const svc = new WebSearchService({ transport: mockTransport, dnsCheckEnabled: false })
    const searchRes = await svc.searchWeb({
      query: '周杰伦 最伟大的作品 专辑',
      deepseekAuth: auth,
      limit: 6
    })

    // Must NOT call `so360` (`so.com`) when DeepSeek official search succeeds; must aggregate DeepSeek + Wikipedia + Apple Music
    expect(calledUrls.some((u) => u.includes('so.com'))).toBe(false)
    expect(searchRes.searchedEngines).toEqual(['deepseek', 'wikipedia', 'itunes', 'musicbrainz'])
    expect(searchRes.multiSourceCount).toBe(1)
    expect(
      searchRes.results.some((r) => r.domain === 'music.apple.com' && r.source === 'itunes')
    ).toBe(true)
    expect(
      searchRes.results.some(
        (r) =>
          r.domain === 'zh.wikipedia.org' &&
          r.engines.includes('deepseek') &&
          r.engines.includes('wikipedia')
      )
    ).toBe(true)

    // General web page fetch uses DeepSeek official `/v1/tools/fetch` with the existing sk key
    const fetchRes = await svc.fetchPublicWebPage({
      url: 'https://concert.example.com/setlist-2026',
      deepseekAuth: auth
    })
    expect(fetchRes.ok).toBe(true)
    expect(fetchRes.title).toBe('演唱会曲目全记录')
    expect(fetchRes.markdown).toContain('2. 普通朋友')
  })
})
