import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, jest, test } from '@jest/globals'

jest.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir()
  }
}))

jest.mock('../../plugin', () => ({
  __esModule: true,
  default: {
    snapshotPlugins: () => [],
    getPluginLog: async () => ''
  }
}))

import {
  inspectAppLogs,
  inspectPluginLogs,
  parseAppLogText,
  parsePluginLogText,
  redactDiagnosticText
} from '../DiagnosticInspector'

describe('DiagnosticInspector', () => {
  test('redactDiagnosticText scrubs API keys, Bearer/JWT tokens, cookies, encrypted blobs, and signed query params', () => {
    const raw = [
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      'DeepSeek key sk-9a8b7c6d5e4f3a2b1c0d9e8f7a6b and stored enc:safe:QWxhZGRpbjpvcGVuIHNlc2FtZQ==',
      'Stream failed: https://cdn.example.com/music/123.flac?vkey=SECRET_VKEY_999&guid=88888&fromtag=66',
      'Proxy https://user01:mySuperPass@127.0.0.1:7890/test?token=tok_abc12345',
      'Payload {"apiKey":"my_secret_val","cookie":"MUSIC_U=abcdef123456; csrf=999"}'
    ].join('\n')

    const clean = redactDiagnosticText(raw)
    expect(clean).not.toContain('sk-9a8b7c6d5e4f3a2b1c0d9e8f7a6b')
    expect(clean).not.toContain('QWxhZGRpbjpvcGVuIHNlc2FtZQ==')
    expect(clean).not.toContain('SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c')
    expect(clean).not.toContain('SECRET_VKEY_999')
    expect(clean).not.toContain('88888')
    expect(clean).not.toContain('mySuperPass')
    expect(clean).not.toContain('tok_abc12345')
    expect(clean).not.toContain('my_secret_val')
    expect(clean).not.toContain('MUSIC_U=abcdef123456')
    // Non-sensitive query parameter preserved
    expect(clean).toContain('fromtag=66')
  })

  test('parsePluginLogText & inspectPluginLogs parse NDJSON + legacy lines, collapse duplicates, and surface hints', async () => {
    const ndjson = [
      JSON.stringify({ t: 1710000001000, l: 'info', m: '插件初始化成功' }),
      JSON.stringify({
        t: 1710000002000,
        l: 'warn',
        m: '请求限流重试 https://api.example.com/song?sign=TopSecretSign123'
      }),
      JSON.stringify({ t: 1710000003000, l: 'error', m: 'HTTP 403 Forbidden: VIP 鉴权失效' }),
      JSON.stringify({ t: 1710000004000, l: 'error', m: 'HTTP 403 Forbidden: VIP 鉴权失效' }),
      '[2026-04-11 12:00:00] [ERROR] Legacy crash trace with sk-abcdef1234567890abcd'
    ].join('\n')

    const parsed = parsePluginLogText(ndjson)
    expect(parsed).toHaveLength(5)
    expect(parsed[1].message).toContain('sign=[REDACTED]')
    expect(parsed[4].level).toBe('error')
    expect(parsed[4].message).not.toContain('sk-abcdef1234567890abcd')

    const mockSnapshot = [
      {
        pluginId: 'p_kw',
        pluginName: 'kw-source.js',
        runtime: 3,
        status: 'installed',
        enabled: true,
        requestedEnabled: true,
        descriptor: { id: 'ceru.kw', name: '酷我音源扩展', version: '1.4.0' },
        pluginInfo: { id: 'ceru.kw', name: '酷我音源扩展', version: '1.4.0' },
        supportedSources: {
          kw: { name: '酷我音乐', qualities: ['128k', '320k', 'flac'] }
        }
      },
      {
        pluginId: 'broken.123',
        pluginName: 'bad-plugin.js',
        runtime: 'unknown',
        status: 'broken',
        enabled: false,
        requestedEnabled: false,
        loadError: 'Unexpected token in plugin header'
      }
    ]

    // Global patrol (no pluginIdOrName) defaults to warn+error and includes broken hints; supports string[] from logger.getLog()
    const globalReport = await inspectPluginLogs(
      {},
      {
        getSnapshot: () => mockSnapshot,
        getPluginLog: async (id) => (id === 'p_kw' ? ndjson.split('\n') : [])
      }
    )

    expect(globalReport.totalInstalledPlugins).toBe(2)
    expect(globalReport.matchedPluginsCount).toBe(2)
    expect(globalReport.diagnosticHints.some((h) => h.includes('酷我音源扩展'))).toBe(true)
    expect(globalReport.diagnosticHints.some((h) => h.includes('bad-plugin.js'))).toBe(true)

    const kwPlugin = globalReport.plugins.find((p) => p.pluginId === 'p_kw')!
    expect(kwPlugin.logStats).toEqual({
      totalEntries: 5,
      errorCount: 3,
      warnCount: 1,
      infoCount: 1
    })
    // Consecutive identical 403 errors collapsed into repeatCount=2
    const collapsed403 = kwPlugin.entries.find((e) => e.message.includes('HTTP 403 Forbidden'))
    expect(collapsed403?.repeatCount).toBe(2)

    // Fuzzy lookup by provider source ID ("kw") returns full logs (default level="all")
    const singleReport = await inspectPluginLogs(
      { pluginIdOrName: 'kw' },
      {
        getSnapshot: () => mockSnapshot,
        getPluginLog: async () => ndjson
      }
    )
    expect(singleReport.matchedPluginsCount).toBe(1)
    expect(singleReport.plugins[0].entries[0].message).toBe('插件初始化成功')
  })

  test('parseAppLogText & inspectAppLogs group stack traces, filter by scope/level, and sanitize secrets', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ceru-applog-test-'))
    try {
      const logContent = [
        '[2026-04-11 17:40:01.012] [info] (default) App ready v2.7.0',
        '[2026-04-11 17:40:02.345] [warn] (plugin) Slow response from provider token=mySecretToken99',
        '[2026-04-11 17:40:03.678] [error] (ipc) Unhandled rejection in download handler',
        '    at DownloadWorker.start (src/main/download.ts:88:11)',
        '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
        '[2026-04-11 17:40:04.100] [info] (tray) Tray icon initialized'
      ].join('\n')

      const parsed = parseAppLogText(logContent)
      expect(parsed).toHaveLength(4)
      expect(parsed[2].level).toBe('error')
      expect(parsed[2].scope).toBe('ipc')
      expect(parsed[2].message).toContain('DownloadWorker.start')

      const logFile = path.join(tmpDir, '2026-04-11.log')
      await fs.writeFile(logFile, logContent, 'utf8')

      const warnAndErr = await inspectAppLogs({ level: 'warn' }, tmpDir)
      expect(warnAndErr.inspectedFiles).toEqual(['2026-04-11.log'])
      expect(warnAndErr.stats.errorCount).toBe(1)
      expect(warnAndErr.stats.warnCount).toBe(1)
      expect(warnAndErr.entries).toHaveLength(2)
      expect(warnAndErr.entries[0].message).toContain('token=[REDACTED]')
      expect(warnAndErr.entries[0].message).not.toContain('mySecretToken99')

      const ipcOnly = await inspectAppLogs({ level: 'all', scope: 'ipc' }, tmpDir)
      expect(ipcOnly.entries).toHaveLength(1)
      expect(ipcOnly.entries[0].scope).toBe('ipc')
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
