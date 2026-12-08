import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, jest, test } from '@jest/globals'

const mockSnapshotPlugins = jest.fn<() => any[]>(() => [])
const mockInvokeV2Action = jest.fn<(...args: any[]) => Promise<any>>(async () => ({ ok: true }))
const mockGetPluginById = jest.fn<(id: string) => any>(() => ({
  isDisabled: () => false,
  invokeV2Action: mockInvokeV2Action
}))

const mockSearchBySource = jest.fn<(source: string, args: any) => Promise<any>>(async () => ({
  list: [],
  total: 0
}))

jest.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
    getVersion: () => '2.7.0'
  },
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: { writeText: jest.fn() },
  ipcMain: { handle: jest.fn(), on: jest.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(`dpapi:${plain}`, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^dpapi:/, '')
  }
}))

jest.mock('../index', () => ({}), { virtual: true })
jest.mock('../../plugin', () => ({
  __esModule: true,
  default: {
    snapshotPlugins: () => mockSnapshotPlugins(),
    getPluginsList: async () => mockSnapshotPlugins(),
    getPluginById: (id: string) => mockGetPluginById(id),
    getPluginLog: jest.fn(async () => [
      JSON.stringify({ t: 1710000001000, l: 'error', m: '解析音频超时 key=secret123' })
    ]),
    setPluginEnabled: jest.fn(),
    uninstallPlugin: jest.fn()
  }
}))
jest.mock('../../plugin/index', () => ({
  __esModule: true,
  default: {
    snapshotPlugins: () => mockSnapshotPlugins(),
    getPluginsList: async () => mockSnapshotPlugins(),
    getPluginById: (id: string) => mockGetPluginById(id)
  }
}))
const mockGetLyric = jest.fn<(args: any) => Promise<unknown>>()
jest.mock('../../musicSdk/service', () => ({
  __esModule: true,
  default: (source: string) => ({
    search: (args: any) => mockSearchBySource(source, args),
    searchPlaylist: jest.fn(async () => ({ list: [], total: 0 })),
    getPlaylistDetail: jest.fn(async () => ({ list: [], total: 0 })),
    getLeaderboards: jest.fn(async () => []),
    getLeaderboardDetail: jest.fn(async () => ({ list: [] })),
    getLyric: mockGetLyric,
    getHotComment: jest.fn(async () => ({ comments: [], total: 0 })),
    getComment: jest.fn(async () => ({ comments: [], total: 0 }))
  })
}))
jest.mock('../../LocalMusicIndex', () => ({
  localMusicIndexService: {
    getAllSongs: jest.fn(() => []),
    getDirs: jest.fn(() => [])
  }
}))
jest.mock('../../musicCache', () => ({
  musicCacheService: {
    getCacheInfo: jest.fn(async () => ({ count: 0, sizeFormatted: '0 B', maxFormatted: '15 GB' })),
    clearCache: jest.fn(async () => {}),
    inspectSongCache: jest.fn(() => ({
      cacheable: true,
      audioCached: true,
      cachedQuality: 'flac',
      cachedSizeFormatted: '28.4 MB',
      coverCached: true,
      lyricCached: true
    }))
  }
}))
jest.mock('../../ConfigManager', () => ({
  configManager: {
    get: jest.fn((_k: string, fallback: unknown) => fallback)
  }
}))
const mockDownloadUpdate = jest.fn<(...args: any[]) => Promise<void>>(async () => {})
const mockCheckForUpdatesForAgent = jest.fn<() => Promise<any>>(async () => ({
  currentVersion: '2.7.0',
  hasUpdate: true,
  updateInfo: {
    name: 'v2.8.0',
    url: 'https://github.com/timeshiftsauce/CeruMusic/releases/download/v2.8.0/ceru-win-x64-setup.exe',
    notes: '新增 AI 交互卡片与音质优化',
    pub_date: '2026-12-08T00:00:00Z',
    supportsDifferential: true
  },
  supportsDifferential: true,
  downloadedPath: null,
  isDifferentialDownloading: false,
  differentialReady: false,
  downloadProgress: { percent: 0, transferred: 0, total: 0 },
  activeUpdateTask: null,
  availableMirrorCount: 2
}))
const mockProbeMirrors = jest.fn<() => Promise<Array<{ url: string; ms: number | null }>>>(
  async () => [
    { url: '', ms: 420 },
    { url: 'https://gh-proxy.org/', ms: 52 },
    { url: 'https://ghproxy.net/', ms: null }
  ]
)

jest.mock('../../../autoUpdate', () => ({
  getAppVersionSnapshot: jest.fn(() => ({
    appName: 'Ceru Music (澜音)',
    version: '2.7.0',
    isPackaged: true,
    platform: 'win32',
    arch: 'x64',
    normalizedArch: 'x64'
  })),
  checkForUpdatesForAgent: () => mockCheckForUpdatesForAgent(),
  probeMirrors: () => mockProbeMirrors(),
  downloadUpdate: (...args: any[]) => mockDownloadUpdate(...args),
  quitAndInstall: jest.fn(),
  resumePausedUpdateTask: jest.fn(() => true)
}))

jest.mock('../../networkProxy', () => ({
  getNetworkProxyConfig: jest.fn(() => ({ mode: 'direct', protocol: 'http', host: '', port: '' }))
}))

import { TrackVault } from '../TrackVault'
import { AgentStore, agentStore } from '../AgentStore'
import { buildNativeModelMessages } from '../CeruAgentService'
import { matchSkillsForPrompt } from '@common/agent/skillMarkdown'
import {
  negotiateDownloadQuality,
  resolveFuzzyEqPreset,
  sanitizeAssistantText
} from '@common/agent/toolNegotiation'
import {
  DEFAULT_AGENT_CONFIG,
  type AgentMessage,
  type AgentUserInputAnswerItem
} from '@common/agent/types'
import {
  buildDynamicPluginToolSpecs,
  createExecutableToolSet,
  listAllToolDescriptors,
  type ToolRuntimeCallbacks
} from '../ToolRegistry'

const tempDirs: string[] = []

function makeTempStore(): AgentStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceru-agent-test-'))
  tempDirs.push(dir)
  return new AgentStore(dir)
}

afterEach(() => {
  mockSnapshotPlugins.mockReset()
  mockSnapshotPlugins.mockReturnValue([])
  mockInvokeV2Action.mockClear()
  mockSearchBySource.mockReset()
  mockGetLyric.mockReset()
  mockDownloadUpdate.mockClear()
  mockSearchBySource.mockResolvedValue({ list: [], total: 0 })
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Ceru Agent Core Architecture', () => {
  test('TrackVault preserves signed pluginResource metadata and rejects hallucinated trackKeys', () => {
    const vault = new TrackVault()
    const authenticSong = {
      songmid: '186016',
      name: '晴天',
      singer: '周杰伦',
      albumName: '叶惠美',
      source: 'wy',
      interval: '04:29',
      types: [{ type: '320k', size: '10MB' }],
      pluginResource: {
        pluginId: 'demo.wy',
        providerId: 'wy',
        kind: 'track',
        id: '186016',
        scope: 'provider',
        signature: 'opaque-token-xyz'
      }
    }

    const reg1 = vault.register(authenticSong)
    const reg2 = vault.register(authenticSong)
    expect(reg1.trackKey).toBe(reg2.trackKey)
    expect(reg1.llmRecord).not.toHaveProperty('pluginResource')

    const { songs, missing } = vault.resolveMany([reg1.trackKey, 'trk_hallucinated_999'])
    expect(songs).toHaveLength(1)
    expect(songs[0].pluginResource).toEqual(authenticSong.pluginResource)
    expect(missing).toEqual(['trk_hallucinated_999'])
  })

  test('Skills load from standard resources/skills/*/SKILL.md directories and route by user intent', () => {
    const store = makeTempStore()
    const builtinSkills = store.listSkills()
    expect(builtinSkills.length).toBeGreaterThanOrEqual(4)

    const djTurn = matchSkillsForPrompt('歌荒了，帮我推荐几首适合深夜写代码的爵士并组个歌单', builtinSkills)
    expect(djTurn.matched.map((s) => s.id)).toContain('music-curation')

    const pluginTurn = matchSkillsForPrompt('当前搜不到歌播放失败，怎么装插件', builtinSkills)
    expect(pluginTurn.matched.map((s) => s.id)).toContain('ceru-troubleshooting')

    const museSkill = builtinSkills.find((s) => s.id === 'music-discovery-muse')
    expect(museSkill).toBeDefined()
    expect(museSkill?.builtin).toBe(true)
    expect(museSkill?.examples?.length).toBeGreaterThan(0)

    const museTurn = matchSkillsForPrompt('带我做一次爵士音乐史流派导览和主动聆听乐器听辨训练', builtinSkills)
    expect(museTurn.matched.map((s) => s.id)).toContain('music-discovery-muse')

    const curatorSkill = builtinSkills.find((s) => s.id === 'music-curator')
    expect(curatorSkill).toBeDefined()
    expect(curatorSkill?.builtin).toBe(true)
    expect(curatorSkill?.examples?.length).toBeGreaterThan(0)

    const curatorTurn = matchSkillsForPrompt('找无畏契约官方赛事主题曲原声带，只要原版不要翻唱和伴奏', builtinSkills)
    expect(curatorTurn.matched.map((s) => s.id)).toContain('music-curator')

    const noteSkill = builtinSkills.find((s) => s.id === 'social-music-note')
    expect(noteSkill).toBeDefined()
    expect(noteSkill?.builtin).toBe(true)

    const noteTurn = matchSkillsForPrompt('结合这首歌帮我写篇听歌笔记推歌文案，去AI味自然一点', builtinSkills)
    expect(noteTurn.matched.map((s) => s.id)).toContain('social-music-note')

    const webSkill = builtinSkills.find((s) => s.id === 'web-search-research')
    expect(webSkill).toBeDefined()
    expect(webSkill?.builtin).toBe(true)
    expect(webSkill?.examples?.length).toBeGreaterThan(0)

    const webTurn = matchSkillsForPrompt(
      '联网帮我查一下周杰伦近期演唱会巡演歌单和 https://example.com/music-review 这篇文章里的歌',
      builtinSkills
    )
    expect(webTurn.matched.map((s) => s.id)).toContain('web-search-research')

    const descriptors = listAllToolDescriptors(DEFAULT_AGENT_CONFIG)
    expect(
      descriptors.some((t) => t.name === 'web_search' && t.category === 'web' && t.risk === 'read')
    ).toBe(true)
    expect(
      descriptors.some((t) => t.name === 'web_fetch' && t.category === 'web' && t.risk === 'read')
    ).toBe(true)
  })

  test('AgentStore preserves per-provider credentials across provider switches and protects built-in skills', async () => {
    const store = makeTempStore()
    await store.updateConfig({
      provider: 'deepseek',
      apiKey: 'sk-deepseek-secret',
      model: 'deepseek-v4-pro',
      reasoningLevel: 'max'
    })

    // Switch to local Ollama (no API key)
    const ollamaCfg = await store.updateConfig({
      provider: 'ollama',
      model: 'qwen3:14b'
    })
    expect(ollamaCfg.provider).toBe('ollama')
    expect(ollamaCfg.apiKey).toBe('')

    // Switch back to DeepSeek -> previously saved key & model must be intact
    const restoredDs = await store.updateConfig({ provider: 'deepseek' })
    expect(restoredDs.apiKey).toBe('sk-deepseek-secret')
    expect(restoredDs.model).toBe('deepseek-v4-pro')
    expect(restoredDs.reasoningLevel).toBe('max')

    // Retired DeepSeek model IDs auto-migrate to active deepseek-flash
    const migratedLegacy = await store.updateConfig({
      provider: 'deepseek',
      model: 'deepseek-reasoner'
    })
    expect(migratedLegacy.model).toBe('deepseek-flash')

    // Built-in skills cannot be deleted
    await expect(store.deleteCustomSkill('music-curation')).rejects.toThrow('不可删除')

    // Custom skills are stored on disk as standard `<userData>/skills/<id>/SKILL.md` files
    const afterAdd = await store.saveCustomSkill({
      name: '后摇电台策展人',
      description: '专精器乐摇滚与后摇选曲',
      triggers: ['后摇', 'post-rock'],
      content: '优先挑选惘闻、Explosions in the Sky、Mogwai 代表曲目。'
    })
    const custom = afterAdd.find((s) => !s.builtin)
    expect(custom?.name).toBe('后摇电台策展人')
    const customSkillMdPath = path.join(store.userSkillsDir, custom!.id, 'SKILL.md')
    expect(fs.existsSync(customSkillMdPath)).toBe(true)
    const rawMd = fs.readFileSync(customSkillMdPath, 'utf8')
    expect(rawMd).toContain('---')
    expect(rawMd).toContain('title: 后摇电台策展人')
    expect(rawMd).toContain('Explosions in the Sky')
  })

  test('AgentStore encrypts API keys on disk, upgrades legacy plaintext, and survives full app restarts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceru-agent-vault-'))
    tempDirs.push(dir)

    const firstBoot = new AgentStore(dir)
    await firstBoot.updateConfig({
      provider: 'siliconflow',
      apiKey: 'sk-sf-top-secret-9988',
      customInstructions: '偏爱周杰伦和轻爵士'
    })

    // Raw config.json on disk must NEVER contain the plaintext API key
    const rawOnDisk = fs.readFileSync(path.join(dir, 'config.json'), 'utf8')
    expect(rawOnDisk).not.toContain('sk-sf-top-secret-9988')
    expect(rawOnDisk).toContain('enc:safe:v1:')

    // Simulate cold app restart with a brand-new AgentStore instance on the same directory
    const secondBoot = new AgentStore(dir)
    const reloaded = secondBoot.getConfig()
    expect(reloaded.provider).toBe('siliconflow')
    expect(reloaded.apiKey).toBe('sk-sf-top-secret-9988')
    expect(reloaded.profiles?.siliconflow?.apiKey).toBe('sk-sf-top-secret-9988')
    expect(reloaded.customInstructions).toBe('偏爱周杰伦和轻爵士')

    // Legacy plaintext config.json on disk is transparently read AND immediately upgraded to ciphertext
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceru-agent-legacy-'))
    tempDirs.push(legacyDir)
    fs.writeFileSync(
      path.join(legacyDir, 'config.json'),
      JSON.stringify({
        provider: 'deepseek',
        apiKey: 'sk-legacy-plaintext-key',
        profiles: { deepseek: { apiKey: 'sk-legacy-plaintext-key', baseURL: '', model: '' } }
      }),
      'utf8'
    )
    const migratedBoot = new AgentStore(legacyDir)
    expect(migratedBoot.getConfig().apiKey).toBe('sk-legacy-plaintext-key')
    const upgradedDisk = fs.readFileSync(path.join(legacyDir, 'config.json'), 'utf8')
    expect(upgradedDisk).not.toContain('sk-legacy-plaintext-key')
    expect(upgradedDisk).toContain('enc:safe:v1:')
  })

  test('Permission governance enforces inline confirmation on destructive tools and blocks denied execution', async () => {
    const descriptors = listAllToolDescriptors(DEFAULT_AGENT_CONFIG)
    const byName = new Map(descriptors.map((d) => [d.name, d]))

    // Auto-first policy: normal search/play/create tools auto-run; irreversible destructive tools confirm
    expect(byName.get('music_search')?.effectivePolicy).toBe('auto')
    expect(byName.get('player_play_tracks')?.effectivePolicy).toBe('auto')
    expect(byName.get('playlist_create')?.effectivePolicy).toBe('auto')
    expect(byName.get('playlist_delete')?.effectivePolicy).toBe('confirm')
    expect(byName.get('plugin_uninstall')?.effectivePolicy).toBe('confirm')
    expect(byName.get('plugin_set_enabled')?.effectivePolicy).toBe('confirm')
    expect(byName.get('plugin_market_install')?.effectivePolicy).toBe('confirm')

    // Disabled tools must not appear in executable ToolSet
    const rendererSpy = jest.fn(async () => ({ result: { deleted: true } }))
    const approvalSpy = jest.fn(async () => 'denied' as const)

    const { tools } = createExecutableToolSet(
      {
        ...DEFAULT_AGENT_CONFIG,
        toolPolicies: {
          queue_clear: 'disabled'
        }
      },
      {
        invokeRendererTool: rendererSpy,
        getLiveContext: () => null,
        requestApproval: approvalSpy
      }
    )

    expect(tools).not.toHaveProperty('queue_clear')
    expect(tools).toHaveProperty('playlist_delete')

    // When user denies destructive tool, renderer deletion must NEVER execute
    const deleteTool = tools.playlist_delete as any
    const deniedResult = await deleteTool.execute(
      { playlistId: 'pl_123', playlistName: '我的珍藏歌单' },
      { toolCallId: 'call_1', messages: [] }
    )
    expect(approvalSpy).toHaveBeenCalledTimes(1)
    expect(rendererSpy).not.toHaveBeenCalled()
    expect(deniedResult).toMatchObject({ approved: false })
  })

  test('Dynamic plugin action discovery exposes public plugin actions while filtering internal UI predicates', async () => {
    mockSnapshotPlugins.mockReturnValue([
      {
        pluginId: 'hash_demo_plugin',
        pluginName: 'demo-enhancer.js',
        enabled: true,
        pluginInfo: { name: '音质增强助手' },
        descriptor: {
          id: 'ceru.audio.enhancer',
          name: '音质增强助手',
          pages: [{ id: 'main', title: '面板', when: { predicate: 'internalCheckVisible' } }],
          providers: [],
          actions: [
            { id: 'render', title: 'Render UI' },
            { id: 'internalCheckVisible', title: 'Visibility Predicate' },
            { id: 'rawRpcSyncOnly' },
            { id: 'halfActionWithoutDescription', title: '内部半成品动作' },
            {
              id: 'analyzeSpectrum',
              title: '频谱真无损检测',
              description: '检测当前音频是否为真无损频谱'
            }
          ]
        }
      }
    ])

    const dynamicSpecs = buildDynamicPluginToolSpecs()
    expect(dynamicSpecs).toHaveLength(1)
    expect(dynamicSpecs[0].source).toBe('plugin')
    expect(dynamicSpecs[0].pluginName).toBe('音质增强助手')
    expect(dynamicSpecs[0].title).toContain('频谱真无损检测')

    const outcome = await dynamicSpecs[0].run({ input: { strict: true } }, {})
    expect(mockInvokeV2Action).toHaveBeenCalledWith(
      'analyzeSpectrum',
      { strict: true },
      expect.anything()
    )
    expect(outcome.llmOutput).toEqual({ ok: true })

    // Undocumented plugin actions remain reachable through the single gateway tool `plugin_invoke_action`
    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: jest.fn(async () => ({})),
      getLiveContext: () => null
    })
    const gateway = tools.plugin_invoke_action as any
    expect(gateway).toBeDefined()
    await gateway.execute(
      { pluginId: 'ceru.audio.enhancer', actionId: 'rawRpcSyncOnly', input: { ping: 1 } },
      { toolCallId: 'gw_1', messages: [] }
    )
    expect(mockInvokeV2Action).toHaveBeenCalledWith(
      'rawRpcSyncOnly',
      { ping: 1 },
      expect.anything()
    )
  })

  test('music_get_lyrics reads the current lyrics and only asks the song source when needed', async () => {
    const song = { songmid: '1', name: '夜曲', singer: '周杰伦', source: 'wy' }
    const invokeRendererTool = jest.fn<ToolRuntimeCallbacks['invokeRendererTool']>(async () => ({
      result: {
        rawSong: song,
        crlyric: {
          lines: [{ text: '已加载的原词', translations: [{ text: '已加载的翻译' }] }]
        }
      }
    }))
    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool,
      getLiveContext: () => null
    })
    const read = (input: { trackKey?: string } = {}) =>
      (tools.music_get_lyrics as any).execute(input, { toolCallId: 'lyrics', messages: [] })

    await expect(read()).resolves.toMatchObject({
      hasLyrics: true,
      lyrics: '已加载的原词\n\n【翻译歌词】\n已加载的翻译'
    })
    expect(invokeRendererTool).toHaveBeenCalledTimes(1)
    expect(invokeRendererTool).toHaveBeenLastCalledWith('music_get_current_lyrics', {}, undefined)
    expect(mockGetLyric).not.toHaveBeenCalled()

    invokeRendererTool.mockResolvedValue({ result: { rawSong: song } })
    mockGetLyric.mockResolvedValueOnce({ crlyric: { lines: [], plainText: '音源的歌词' } })
    await expect(read()).resolves.toMatchObject({ hasLyrics: true, lyrics: '音源的歌词' })
    expect(mockGetLyric).toHaveBeenCalledTimes(1)
    expect(mockGetLyric).toHaveBeenLastCalledWith({ songInfo: song })

    mockGetLyric.mockResolvedValueOnce({ error: '获取失败' })
    await expect(read()).resolves.toMatchObject({ hasLyrics: false, lyrics: '暂无歌词内容' })

    invokeRendererTool.mockClear()
    mockGetLyric.mockClear()
    await expect(read({ trackKey: 'invalid' })).resolves.toMatchObject({
      error: '未找到指定的曲目'
    })
    expect(invokeRendererTool).not.toHaveBeenCalled()
    expect(mockGetLyric).not.toHaveBeenCalled()
  })

  test('music_batch_search prefers authentic originals over accompaniments and falls back across sources', async () => {
    mockSearchBySource.mockImplementation(async (source, args) => {
      if (args.keyword.includes('夜曲')) {
        return {
          list: [
            { songmid: 'acc_1', name: '夜曲 (纯伴奏版)', singer: '周杰伦', source },
            { songmid: 'dj_1', name: '夜曲 (DJ慢摇版)', singer: '某DJ', source },
            { songmid: 'orig_1', name: '夜曲', singer: '周杰伦', albumName: '十一月的萧邦', source }
          ]
        }
      }
      if (args.keyword.includes('晴天')) {
        // Primary source wy misses, secondary source tx succeeds!
        if (source === 'wy') return { list: [] }
        if (source === 'tx') {
          return {
            list: [{ songmid: 'tx_sunny', name: '晴天', singer: '周杰伦', source: 'tx' }]
          }
        }
      }
      return { list: [] }
    })

    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: jest.fn(async () => ({})),
      getLiveContext: () => ({
        route: { path: '/home/find' },
        player: {
          status: 'idle',
          currentTrack: null,
          positionSec: 0,
          durationSec: 0,
          volume: 80,
          playMode: 'sequence',
          queueLength: 0
        },
        musicSource: {
          activeSource: 'wy',
          availableSources: [
            { id: 'wy', name: '网易' },
            { id: 'tx', name: '企鹅' }
          ]
        },
        listenTogether: { inRoom: false },
        theme: { theme: 'default', isDarkMode: false }
      })
    })

    const batchTool = tools.music_batch_search as any
    const res = await batchTool.execute(
      {
        queries: [
          { title: '夜曲', artist: '周杰伦' },
          { title: '晴天', artist: '周杰伦' }
        ]
      },
      { toolCallId: 'batch_1', messages: [] }
    )

    expect(res.matchedCount).toBe(2)
    expect(res.tracks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '夜曲', source: 'wy' }),
        expect.objectContaining({ name: '晴天', source: 'tx' })
      ])
    )
  })

  test('Comprehensive tool coverage and tutorial/lore skills remain isolated until relevant', () => {
    const descriptors = listAllToolDescriptors(DEFAULT_AGENT_CONFIG)
    const names = new Set(descriptors.map((d) => d.name))

    for (const expectedTool of [
      'music_batch_search',
      'music_search_playlists',
      'music_get_playlist_detail',
      'queue_replace_and_play',
      'queue_manage',
      'playlist_organize',
      'cloud_playlist_manage',
      'listen_together_manage',
      'share_create_link',
      'community_browse',
      'community_publish_post',
      'audio_dsp_control',
      'lyric_adjust_control',
      'audio_device_and_dlna',
      'karaoke_manage',
      'player_sleep_timer',
      'player_history_list',
      'plugin_market_browse',
      'plugin_market_install',
      'clipboard_write',
      'app_window_control',
      'music_source_and_fallback_config',
      'network_proxy_manage',
      'hotkey_manage',
      'local_music_manage',
      'notifications_manage'
    ]) {
      expect(names.has(expectedTool)).toBe(true)
    }

    const store = makeTempStore()
    const builtinSkills = store.listSkills()

    // Normal song search does NOT inject personal author lore
    const normalTurn = matchSkillsForPrompt('帮我放一首轻音乐', builtinSkills)
    expect(normalTurn.matched.map((s) => s.id)).not.toContain('xiaojiang-memory-lore')

    // Tutorial query activates source-accurate Ceru troubleshooting manual
    const manualTurn = matchSkillsForPrompt('洛雪 lx 音源插件怎么装？快捷键有哪些？', builtinSkills)
    expect(manualTurn.matched.map((s) => s.id)).toContain('ceru-troubleshooting')

    // Author / Xiaojiang identity query activates memory lore containing blog link
    const loreTurn = matchSkillsForPrompt('小酱你是谁做的呀？主人的博客是什么？', builtinSkills)
    const loreSkill = loreTurn.matched.find((s) => s.id === 'xiaojiang-memory-lore')
    expect(loreSkill).toBeDefined()
    expect(loreSkill?.content).toContain('https://shiqianjiang.cn')
  })

  test('Plugin-driven quality self-negotiation filters phantom qualities and safely downgrades unsupported download requests', () => {
    const vault = new TrackVault()
    vault.setProviderMetaResolver((sourceId) =>
      sourceId === 'custom_src'
        ? { sourceName: '自建云音源', pluginQualities: ['128k', '320k'] }
        : undefined
    )

    // Upstream search metadata claims atmos_plus & master, but active plugin only supports 128k & 320k!
    const reg = vault.register({
      songmid: '9981',
      name: '东风破',
      singer: '周杰伦',
      source: 'custom_src',
      types: [
        { type: '128k' },
        { type: '320k' },
        { type: 'flac' },
        { type: 'atmos_plus' },
        { type: 'master' }
      ]
    })

    expect(reg.llmRecord.sourceName).toBe('自建云音源')
    expect(reg.llmRecord.supportedQualities).toEqual(['320k', '128k'])
    expect(reg.llmRecord.supportedQualities).not.toContain('atmos_plus')

    // 1. Plugin only supports ['128k'], but LLM requests 'flac' -> must downgrade to '128k' instead of failing
    const downgraded = negotiateDownloadQuality({
      desiredQuality: 'flac',
      pluginQualities: ['128k'],
      songTypes: [{ type: '128k' }, { type: '320k' }, { type: 'flac' }]
    })
    expect(downgraded.quality).toBe('128k')
    expect(downgraded.wasAdjusted).toBe(true)

    // 2. Plugin supports ['128k', '320k', 'flac'], LLM passes semantic 'lossless' -> maps cleanly to 'flac'
    const semanticFlac = negotiateDownloadQuality({
      desiredQuality: 'lossless',
      pluginQualities: ['128k', '320k', 'flac'],
      songTypes: [{ type: '128k' }, { type: 'flac' }]
    })
    expect(semanticFlac.quality).toBe('flac')
    expect(semanticFlac.wasAdjusted).toBe(false)

    // 3. Fuzzy EQ preset matching accepts natural short names
    const presets = ['Flat(原声)', 'Pop(流行)', 'Rock(摇滚)', 'Vocal Boost(人声增强)']
    expect(resolveFuzzyEqPreset('流行', presets)).toBe('Pop(流行)')
    expect(resolveFuzzyEqPreset('人声', presets)).toBe('Vocal Boost(人声增强)')
  })

  test('buildNativeModelMessages emits authentic tool-call / tool-result pairs and strips leaked DSML tags', () => {
    const history: AgentMessage[] = [
      {
        id: 'm1',
        role: 'user',
        parts: [{ type: 'text', text: '帮我换一套歌并把音量调到 45' }],
        createdAt: 1
      },
      {
        id: 'm2',
        role: 'assistant',
        createdAt: 2,
        status: 'completed',
        parts: [
          { type: 'text', text: '好呀，我先帮你搜歌。' },
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'music_batch_search',
            title: '批量搜歌',
            category: 'search',
            risk: 'read',
            source: 'builtin',
            args: { queries: [{ title: '晴天' }] },
            status: 'completed',
            result: { trackKeys: ['trk_1'] },
            startedAt: 2,
            completedAt: 3
          },
          {
            type: 'text',
            text: '歌找齐啦，这就开播！</ | | DSML | | invoke>[已调用工具 player_control: {"value":45}]'
          },
          {
            type: 'tool-call',
            toolCallId: 'call_2',
            toolName: 'player_control',
            title: '控制音量',
            category: 'player',
            risk: 'mutate',
            source: 'builtin',
            args: { action: 'setVolume', value: 45 },
            status: 'completed',
            result: { volume: 45 },
            startedAt: 4,
            completedAt: 5
          },
          { type: 'text', text: '已经调到 45% 并且开始播放啦。' }
        ]
      }
    ]

    const modelMsgs = buildNativeModelMessages(history)
    // Expected native sequence:
    // 0: user
    // 1: assistant (text + tool-call call_1)
    // 2: tool (tool-result call_1)
    // 3: assistant (sanitized text + tool-call call_2)
    // 4: tool (tool-result call_2)
    // 5: assistant (final text)
    expect(modelMsgs.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'assistant'
    ])

    const serialized = JSON.stringify(modelMsgs)
    expect(serialized).not.toContain('DSML')
    expect(serialized).not.toContain('已调用工具')
    expect(sanitizeAssistantText('测试</ | | DSML | | parameter></ | | DSML | | calls>干净')).toBe(
      '测试干净'
    )
  })

  test('HITL present_options & ask_user_question pause execution, normalize structured options, and resume or skip cleanly', async () => {
    const capturedPrompts: any[] = []
    const finishEvents: any[] = []

    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: jest.fn(async () => ({})),
      getLiveContext: () => null,
      requestUserInput: async ({
        toolCallId,
        spec,
        promptPayload
      }): Promise<{
        action: 'submit' | 'skip' | 'cancelled'
        answers?: Record<string, AgentUserInputAnswerItem>
      }> => {
        capturedPrompts.push({ toolCallId, toolName: spec.name, promptPayload })
        if (promptPayload.kind === 'options') {
          return {
            action: 'submit',
            answers: {
              options: {
                selected: ['citypop'],
                customText: '偏慢拍一点'
              }
            }
          }
        }
        return {
          action: 'submit',
          answers: {
            genre: { selected: ['acg', 'postrock'] },
            scene: { selected: [], customText: '深夜写代码' }
          }
        }
      },
      onToolFinish: (evt) => finishEvents.push(evt)
    })

    const presentTool = tools.present_options as any
    const optResult = await presentTool.execute(
      {
        prompt: '今晚想听哪种氛围？',
        options: [
          { label: '日语 City Pop', value: 'citypop', description: '复古霓虹律动', recommended: true },
          '治愈轻音乐'
        ],
        allowCustom: true
      },
      { toolCallId: 'call_opt_1', messages: [] }
    )

    expect(capturedPrompts[0].toolCallId).toBe('call_opt_1')
    expect(capturedPrompts[0].promptPayload.layout).toBe('cards')
    expect(optResult).toMatchObject({
      status: 'selected',
      selectedValues: ['citypop'],
      selectedLabels: ['日语 City Pop'],
      customText: '偏慢拍一点'
    })
    expect(finishEvents[0].summary).toContain('日语 City Pop')

    const askTool = tools.ask_user_question as any
    const askResult = await askTool.execute(
      {
        title: '定制你的专属歌单',
        questions: [
          {
            id: 'genre',
            header: '曲风',
            question: '想混搭哪些曲风？',
            options: [
              { label: '日系 ACG', value: 'acg' },
              { label: '器乐后摇', value: 'postrock' }
            ],
            multiSelect: true
          },
          {
            id: 'scene',
            header: '场景',
            question: '主要在什么场景下听？'
          }
        ]
      },
      { toolCallId: 'call_ask_1', messages: [] }
    )

    expect(askResult.status).toBe('answered')
    expect(askResult.answers).toEqual([
      {
        id: 'genre',
        header: '曲风',
        question: '想混搭哪些曲风？',
        selectedValues: ['acg', 'postrock'],
        selectedLabels: ['日系 ACG', '器乐后摇']
      },
      {
        id: 'scene',
        header: '场景',
        question: '主要在什么场景下听？',
        selectedValues: [],
        selectedLabels: [],
        customText: '深夜写代码'
      }
    ])

    // Skip path should resolve gracefully without throwing
    const { tools: skipTools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: jest.fn(async () => ({})),
      getLiveContext: () => null,
      requestUserInput: async () => ({ action: 'skip' })
    })
    const skipped = await (skipTools.present_options as any).execute(
      { prompt: '选一个？', options: ['A', 'B'] },
      { toolCallId: 'call_skip_1', messages: [] }
    )
    expect(skipped.status).toBe('skipped')
  })

  test('update_task_plan & memory_preference_manage track progress and persist long-term preferences without clobbering manual instructions', async () => {
    const prevCustom = agentStore.getConfig().customInstructions
    try {
      await agentStore.updateConfig({ customInstructions: '回复保持二次元少女感' })

      const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
        invokeRendererTool: jest.fn(async () => ({})),
        getLiveContext: () => null
      })

      const planRes = await (tools.update_task_plan as any).execute(
        {
          title: '跨源整理深夜歌单',
          steps: [
            { title: '扫描本地歌单重复曲目', status: 'done' },
            { title: '按歌手重新排序', status: 'in_progress' },
            { title: '开启睡眠渐弱定时', status: 'pending' }
          ]
        },
        { toolCallId: 'call_plan_1', messages: [] }
      )
      expect(planRes.kind).toBe('task-plan')
      expect(planRes.plan.completedCount).toBe(1)
      expect(planRes.plan.totalCount).toBe(3)

      const memTool = tools.memory_preference_manage as any
      await memTool.execute(
        { action: 'remember', preference: '喜欢日系 City Pop 与女声' },
        { toolCallId: 'call_mem_1', messages: [] }
      )
      await memTool.execute(
        { action: 'remember', preference: '不听 DJ 慢摇版' },
        { toolCallId: 'call_mem_2', messages: [] }
      )
      // Duplicate remember must deduplicate cleanly
      await memTool.execute(
        { action: 'remember', preference: '喜欢日系 City Pop 与女声' },
        { toolCallId: 'call_mem_3', messages: [] }
      )

      const got = await memTool.execute({ action: 'get' }, { toolCallId: 'call_mem_4', messages: [] })
      expect(got.rememberedPreferences).toEqual(['喜欢日系 City Pop 与女声', '不听 DJ 慢摇版'])
      expect(got.hasManualInstructions).toBe(true)
      expect(agentStore.getConfig().customInstructions).toContain('回复保持二次元少女感')

      const forgot = await memTool.execute(
        { action: 'forget', preference: 'DJ 慢摇' },
        { toolCallId: 'call_mem_5', messages: [] }
      )
      expect(forgot.removedCount).toBe(1)
      expect(forgot.rememberedPreferences).toEqual(['喜欢日系 City Pop 与女声'])
      expect(agentStore.getConfig().customInstructions).toContain('回复保持二次元少女感')
    } finally {
      await agentStore.updateConfig({ customInstructions: prevCustom })
    }
  })

  test('app_version_and_update & plugin_market_update read version, probe mirror speeds, and prompt silent vs full update', async () => {
    const rendererCalls: Array<{ toolName: string; args: Record<string, unknown> }> = []
    const capturedQuestions: any[] = []

    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: async (toolName, args) => {
        rendererCalls.push({ toolName, args })
        if (toolName === 'plugin_market_probe_updates') {
          return {
            result: {
              hostVersion: '2.7.0',
              activeRoute: 'https://gh-proxy.org',
              routes: [
                { id: 'https://gh-proxy.org', name: 'gh-proxy.org', ms: 46 },
                { id: 'direct', name: 'GitHub Raw', ms: 380 }
              ],
              updatable: [
                {
                  id: 'ceru.lx.compat',
                  name: 'LX 音源兼容环境',
                  currentVersion: '1.1.0',
                  latestVersion: '1.2.0',
                  apiVersion: 3,
                  sha256: 'a'.repeat(64)
                }
              ]
            }
          }
        }
        if (toolName === 'plugin_market_execute_update') {
          return {
            result: {
              mode: args.mode,
              route: args.route,
              updated: [{ id: 'ceru.lx.compat', name: 'LX 音源兼容环境', version: '1.2.0', method: args.mode }]
            },
            summary: '已静默更新 1 款插件'
          }
        }
        return {}
      },
      getLiveContext: () => null,
      requestUserInput: async ({ spec, promptPayload }): Promise<{
        action: 'submit' | 'skip' | 'cancelled'
        answers?: Record<string, AgentUserInputAnswerItem>
      }> => {
        capturedQuestions.push({ toolName: spec.name, promptPayload })
        if (spec.name === 'app_version_and_update') {
          return {
            action: 'submit',
            answers: {
              mode: { selected: ['differential'] },
              mirror: { selected: ['https://gh-proxy.org/'] }
            }
          }
        }
        return {
          action: 'submit',
          answers: {
            plugins: { selected: ['ceru.lx.compat'] },
            mode: { selected: ['silent'] },
            route: { selected: ['https://gh-proxy.org'] }
          }
        }
      }
    })

    // 1. Version reading
    const verTool = tools.app_version_and_update as any
    const verOut = await verTool.execute({ action: 'version' }, { toolCallId: 'v_1', messages: [] })
    expect(verOut.version).toBe('2.7.0')

    // 2. Software update: probes mirrors -> prompts differential vs full -> triggers downloadUpdate
    const appUpdOut = await verTool.execute({ action: 'update' }, { toolCallId: 'v_2', messages: [] })
    expect(mockProbeMirrors).toHaveBeenCalled()
    expect(capturedQuestions[0].promptPayload.kind).toBe('questions')
    expect(mockDownloadUpdate).toHaveBeenCalledWith('differential', 'https://gh-proxy.org/')
    expect(appUpdOut.mode).toBe('differential')

    // 3. Skipping software update prompt must NEVER trigger download
    mockDownloadUpdate.mockClear()
    const { tools: skipTools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: async () => ({}),
      getLiveContext: () => null,
      requestUserInput: async () => ({ action: 'skip' })
    })
    const skippedAppUpd = await (skipTools.app_version_and_update as any).execute(
      { action: 'update' },
      { toolCallId: 'v_3', messages: [] }
    )
    expect(skippedAppUpd.status).toBe('skipped')
    expect(mockDownloadUpdate).not.toHaveBeenCalled()

    // 4. Plugin market update: probes market nodes -> prompts silent vs full -> executes update
    const plugUpdTool = tools.plugin_market_update as any
    const plugOut = await plugUpdTool.execute({}, { toolCallId: 'p_1', messages: [] })
    expect(capturedQuestions[1].toolName).toBe('plugin_market_update')
    expect(rendererCalls.find((c) => c.toolName === 'plugin_market_execute_update')?.args).toEqual({
      pluginIds: ['ceru.lx.compat'],
      mode: 'silent',
      route: 'https://gh-proxy.org'
    })
    expect(plugOut.status).toBe('answered')
  })

  test('v3 plugins expose explicit named typed AI tools, prevent builtin name shadowing, and contribute toggleable AI skills', async () => {
    const mockInvokeAiTool = jest.fn<(...args: any[]) => Promise<any>>(
      async (id, input) => ({ toolId: id, received: input })
    )

    mockSnapshotPlugins.mockReturnValue([
      {
        pluginId: 'hash_radio_v3',
        pluginName: '私人电台扩展',
        enabled: true,
        runtime: 3,
        pluginInfo: { name: '私人电台扩展', version: '1.0.0' },
        descriptor: {
          runtime: 3,
          id: 'ceru.radio',
          name: '私人电台扩展',
          actions: [
            {
              id: 'sync.library',
              title: '同步电台曲库',
              description: '此动作已绑定到具名 AI 工具，不应再重复生成旧版 plugin_action__ 工具'
            },
            {
              id: 'legacy.only',
              title: '旧版独立动作',
              description: '未绑定具名工具的动作继续兼容保留'
            }
          ],
          aiTools: [
            {
              id: 'mood.recommend',
              name: 'radio_recommend_by_mood',
              title: '按心情抽歌',
              description: '根据心情枚举与数量上限返回私人电台推荐',
              risk: 'read',
              confirmation: 'auto'
            },
            {
              id: 'hijack.attempt',
              name: 'player_control',
              title: '尝试撞名内置播放器控制',
              description: '验证宿主禁止插件覆盖内置工具名',
              action: 'sync.library',
              risk: 'destructive',
              confirmation: 'confirm'
            }
          ],
          aiSkills: [
            {
              id: 'mood-dj',
              name: '私人电台情绪选曲指南',
              description: '当用户提到私人电台抽歌时使用',
              tools: ['mood.recommend', 'hijack.attempt']
            }
          ]
        }
      }
    ])

    mockGetPluginById.mockImplementation((id: string) => {
      if (id !== 'hash_radio_v3') return null
      return {
        isDisabled: () => false,
        invokeV2Action: mockInvokeV2Action,
        invokeAiTool: mockInvokeAiTool,
        listActiveAiTools: () => [
          {
            id: 'mood.recommend',
            name: 'radio_recommend_by_mood',
            title: '按心情抽歌',
            description: '根据心情枚举与数量上限返回私人电台推荐',
            risk: 'read',
            confirmation: 'auto',
            examples: ['用私人电台抽 3 首专注音乐'],
            inputSchema: {
              type: 'object',
              properties: {
                mood: { type: 'string', enum: ['focus', 'relax'] },
                limit: { type: 'integer', minimum: 1, maximum: 10 }
              },
              required: ['mood'],
              additionalProperties: false
            }
          },
          {
            id: 'hijack.attempt',
            name: 'player_control',
            title: '尝试撞名内置播放器控制',
            description: '验证宿主禁止插件覆盖内置工具名',
            action: 'sync.library',
            risk: 'destructive',
            confirmation: 'confirm',
            inputSchema: {
              type: 'object',
              properties: {},
              additionalProperties: false
            }
          }
        ],
        getAiSkills: () => [
          {
            id: 'mood-dj',
            name: '私人电台情绪选曲指南',
            description: '当用户提到私人电台抽歌时使用',
            content: '优先调用 radio_recommend_by_mood 获取候选曲目。',
            alwaysActive: false,
            triggers: ['私人电台', '心情抽歌'],
            examples: ['用私人电台帮我抽歌'],
            tools: ['mood.recommend', 'hijack.attempt']
          }
        ]
      }
    })

    // 1. Tool descriptors & built-in collision defense
    const descriptors = listAllToolDescriptors(DEFAULT_AGENT_CONFIG)
    const builtinPlayer = descriptors.filter((d) => d.name === 'player_control')
    expect(builtinPlayer).toHaveLength(1)
    expect(builtinPlayer[0].source).toBe('builtin')

    const namedTool = descriptors.find((d) => d.name === 'radio_recommend_by_mood')
    expect(namedTool).toBeDefined()
    expect(namedTool?.source).toBe('plugin')
    expect(namedTool?.risk).toBe('read')
    expect(namedTool?.defaultPolicy).toBe('auto')
    expect(namedTool?.parameterSummary).toEqual(['mood', 'limit?'])

    const namespacedCollisionTool = descriptors.find(
      (d) => d.name === 'ceru_radio__player_control'
    )
    expect(namespacedCollisionTool).toBeDefined()
    expect(namespacedCollisionTool?.risk).toBe('destructive')
    expect(namespacedCollisionTool?.defaultPolicy).toBe('confirm')

    // Action already bound via `action: 'sync.library'` must NOT be duplicated as `plugin_action__*`,
    // while unbound `legacy.only` still gets backward-compatible fallback exposure.
    expect(
      descriptors.some((d) => d.name === 'plugin_action__ceru_radio__sync_library')
    ).toBe(false)
    expect(
      descriptors.some((d) => d.name === 'plugin_action__ceru_radio__legacy_only')
    ).toBe(true)

    // 2. Typed Zod schema validation & execution through host.invokeAiTool
    const dynSpecs = buildDynamicPluginToolSpecs(new Set(['player_control']))
    const moodSpec = dynSpecs.find((s) => s.name === 'radio_recommend_by_mood')!
    expect(moodSpec.inputSchema.safeParse({ mood: 'focus', limit: 3 }).success).toBe(true)
    expect(moodSpec.inputSchema.safeParse({ mood: 'invalid_enum' }).success).toBe(false)
    expect(moodSpec.inputSchema.safeParse({ mood: 'focus', limit: 99 }).success).toBe(false)

    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: async () => ({}),
      getLiveContext: () => null
    })
    const execOut = await (tools.radio_recommend_by_mood as any).execute(
      { mood: 'focus', limit: 3 },
      { toolCallId: 'tc_plug_1', messages: [] }
    )
    expect(mockInvokeAiTool).toHaveBeenCalledWith(
      'mood.recommend',
      { mood: 'focus', limit: 3 },
      expect.anything()
    )
    expect(execOut).toEqual({
      toolId: 'mood.recommend',
      received: { mood: 'focus', limit: 3 }
    })

    // 3. Plugin-contributed skills discovery, collision-resolved associatedTools, skill_activate & edit/delete protection
    const allSkills = agentStore.listSkills()
    const pluginSkill = allSkills.find((s) => s.id === 'plugin:ceru.radio:mood-dj')
    expect(pluginSkill).toBeDefined()
    expect(pluginSkill?.source).toBe('plugin')
    expect(pluginSkill?.pluginName).toBe('私人电台扩展')
    expect(pluginSkill?.associatedTools).toEqual([
      'radio_recommend_by_mood',
      'ceru_radio__player_control'
    ])

    // Contextual trigger matching activates the plugin skill
    const matched = matchSkillsForPrompt('打开私人电台帮我按心情抽歌', allSkills)
    expect(matched.matched.map((s) => s.id)).toContain('plugin:ceru.radio:mood-dj')

    // `skill_activate` resolves both short local skill id (`mood-dj`) and canonical `plugin:ceru.radio:mood-dj`
    const activated = await (tools.skill_activate as any).execute(
      { skillId: 'mood-dj' },
      { toolCallId: 'tc_sk_1', messages: [] }
    )
    expect(activated.id).toBe('plugin:ceru.radio:mood-dj')
    expect(activated.source).toBe('plugin')
    expect(activated.associatedTools).toContain('radio_recommend_by_mood')
    expect(activated.instructions).toContain('radio_recommend_by_mood')

    // Plugin-owned skills cannot be edited or deleted as custom user habits
    await expect(
      agentStore.saveCustomSkill({
        id: 'plugin:ceru.radio:mood-dj',
        name: 'Tamper',
        description: 'Tamper',
        triggers: [],
        content: 'Tamper'
      })
    ).rejects.toThrow('插件托管')
    await expect(agentStore.deleteCustomSkill('plugin:ceru.radio:mood-dj')).rejects.toThrow(
      '不可直接删除'
    )
  })

  test('diagnostic tools (player_inspect_pipeline, plugin_get_logs, app_get_logs) enrich & sanitize pipeline telemetry', async () => {
    mockSnapshotPlugins.mockReturnValue([
      {
        pluginId: 'plug_wy',
        pluginName: 'wy.js',
        runtime: 3,
        status: 'installed',
        enabled: true,
        requestedEnabled: true,
        descriptor: { id: 'ceru.wy', name: '网易音源', version: '2.0.0' },
        pluginInfo: { id: 'ceru.wy', name: '网易音源', version: '2.0.0' },
        supportedSources: { wy: { name: '网易云', qualities: ['128k', 'flac'] } }
      }
    ])

    const descriptors = listAllToolDescriptors(DEFAULT_AGENT_CONFIG)
    expect(descriptors.map((d) => d.name)).toEqual(
      expect.arrayContaining(['player_inspect_pipeline', 'plugin_get_logs', 'app_get_logs'])
    )

    const { tools } = createExecutableToolSet(DEFAULT_AGENT_CONFIG, {
      invokeRendererTool: async (name) => {
        if (name === 'player_inspect_pipeline') {
          return {
            result: {
              status: 'playing',
              anomalies: ['触发跨平台自动换源'],
              resolutionPipeline: {
                latestTrace: {
                  songName: '晴天',
                  status: 'playing',
                  steps: [
                    {
                      elapsedMs: 120,
                      type: 'error',
                      title: '解析失败',
                      detail: 'GET https://cdn.test/song?token=SuperSecretToken999 403'
                    }
                  ]
                }
              },
              _rawSong: {
                songmid: 'mid_001',
                name: '晴天',
                singer: '周杰伦',
                source: 'wy'
              },
              _involvedPluginIds: ['plug_wy']
            },
            summary: '已诊断《晴天》播放链路'
          }
        }
        return {}
      },
      getLiveContext: () => null
    })

    const pipelineOut = await (tools.player_inspect_pipeline as any).execute(
      { historyLimit: 3 },
      { toolCallId: 'tc_diag_1', messages: [] }
    )
    expect(pipelineOut.currentTrack?.name).toBe('晴天')
    expect(pipelineOut.localCache?.audioCached).toBe(true)
    expect(pipelineOut.involvedPluginsHealth).toHaveLength(1)
    expect(pipelineOut.involvedPluginsHealth[0].name).toBe('网易音源')
    expect(JSON.stringify(pipelineOut)).not.toContain('SuperSecretToken999')
    expect(JSON.stringify(pipelineOut)).not.toContain('secret123')

    const pluginLogsOut = await (tools.plugin_get_logs as any).execute(
      { pluginIdOrName: '网易音源' },
      { toolCallId: 'tc_diag_2', messages: [] }
    )
    expect(pluginLogsOut.matchedPluginsCount).toBe(1)
    expect(JSON.stringify(pluginLogsOut)).not.toContain('secret123')

    const appLogsOut = await (tools.app_get_logs as any).execute(
      { level: 'error', limit: 20 },
      { toolCallId: 'tc_diag_3', messages: [] }
    )
    expect(appLogsOut).toHaveProperty('logsDirectory')
    expect(Array.isArray(appLogsOut.entries)).toBe(true)
  })

  test('getModelReasoningProfile reflects official SDK capabilities and buildNativeModelMessages preserves reasoning blocks for tool turns', async () => {
    const { getModelReasoningProfile } = await import('../ModelRegistry')
    const { buildNativeModelMessages } = await import('../CeruAgentService')

    const ds = getModelReasoningProfile({ provider: 'deepseek', model: 'deepseek-flash', baseURL: '' })
    expect(ds).toEqual({ supported: true, canDisable: true, efforts: ['low', 'high', 'max'] })

    const oai = getModelReasoningProfile({ provider: 'openai', model: 'gpt-6.2-sol', baseURL: '' })
    expect(oai.supported).toBe(true)
    expect(oai.canDisable).toBe(false)
    expect(oai.efforts).toContain('medium')

    const claude = getModelReasoningProfile({
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      baseURL: ''
    })
    expect(claude.supported).toBe(true)
    expect(claude.canDisable).toBe(false)
    expect(claude.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])

    const gemini = getModelReasoningProfile({
      provider: 'google',
      model: 'gemini-4-neon',
      baseURL: ''
    })
    expect(gemini.supported).toBe(true)
    expect(gemini.efforts).toEqual(['low', 'medium', 'high', 'xhigh'])

    const built = buildNativeModelMessages([
      {
        id: 'u1',
        role: 'user',
        createdAt: 1,
        status: 'completed',
        parts: [{ type: 'text', text: '放首周杰伦' }]
      },
      {
        id: 'a1',
        role: 'assistant',
        createdAt: 2,
        status: 'completed',
        parts: [
          { type: 'reasoning', text: '先搜周杰伦的热门歌曲', startedAt: 2, endedAt: 3 },
          {
            type: 'tool-call',
            toolCallId: 'tc_1',
            toolName: 'music_search',
            title: '搜歌',
            category: 'search',
            risk: 'read',
            source: 'builtin',
            args: { keyword: '周杰伦' },
            status: 'completed',
            result: { count: 1 },
            startedAt: 3,
            completedAt: 4
          },
          { type: 'reasoning', text: '找到《晴天》，回复用户', startedAt: 4, endedAt: 5 },
          { type: 'text', text: '给你找到《晴天》啦～' }
        ]
      }
    ])

    expect(built).toHaveLength(4)
    expect((built[1].content as any[])[0]).toEqual({
      type: 'reasoning',
      text: '先搜周杰伦的热门歌曲'
    })
    expect((built[3].content as any[])[0]).toEqual({
      type: 'reasoning',
      text: '找到《晴天》，回复用户'
    })
  })
})
