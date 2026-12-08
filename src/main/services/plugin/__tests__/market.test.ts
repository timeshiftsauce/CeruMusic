import { createHash } from 'node:crypto'
import { expect, jest, test } from '@jest/globals'
import { PluginMarket, marketPreferences } from '../market'
import { marketAction, parseMarketIcon } from '../../../../common/pluginMarket'
import seed from '../market-seed.json'

const code = 'test package'
const entry = {
  ...seed.plugins[0],
  icon: parseMarketIcon(seed.plugins[0].icon),
  apiVersion: 2 as const,
  sha256: createHash('sha256').update(code).digest('hex')
}
const catalog = { schemaVersion: 1, plugins: [entry] }
const mirror = 'https://mirror.example'
const prefs = { route: 'auto', mirrors: [mirror] }
const reply = (value: unknown) => new Response(JSON.stringify(value))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('reads each icon from catalog metadata and keeps legacy and unknown entries usable', async () => {
  const icons = [
    { type: 'preset', name: 'sound', hue: 0 },
    { type: 'emoji', text: '👩🏽‍🎤' },
    { type: 'image', src: 'https://example.org/logo.svg' },
    undefined
  ]
  const plugins = icons.map((icon, i) => ({ ...entry, id: 'example.' + i, icon }))
  const market = new PluginMarket(
    async () => reply({ ...catalog, plugins }),
    prefs,
    undefined,
    jest.fn()
  )
  expect((await market.refresh()).entries.map((p) => p.icon)).toEqual(icons)
  expect(parseMarketIcon({ type: 'image', src: 'file:///logo.png' })).toBeUndefined()
  expect(parseMarketIcon({ type: 'emoji', text: '🎵🎤' })).toBeUndefined()
  expect(parseMarketIcon({ type: 'preset', name: 'music', hue: 400 })).toBeUndefined()
  expect(parseMarketIcon({ type: 'future' })).toBeUndefined()
})

test('measures a valid complete index and falls back when the winning mirror corrupts a package', async () => {
  const downloads: string[] = []
  const market = new PluginMarket(
    async (input) => {
      const url = String(input)
      if (url.includes('index.json')) {
        if (!url.startsWith(mirror)) await wait(45)
        return reply(catalog)
      }
      downloads.push(url)
      return new Response(url.startsWith(mirror) ? 'different bytes' : code)
    },
    prefs,
    undefined,
    jest.fn()
  )
  const state = await market.refresh()
  expect(state.active).toBe(mirror)
  expect(await market.download(entry, 4096)).toBe(code)
  expect(downloads).toHaveLength(2)
  expect(downloads[0]).toContain(mirror)
})

test('legacy caches and CDN indexes display the bundled icons for matching package hashes', async () => {
  const legacy = seed.plugins.map((p) => ({
    ...p,
    apiVersion: p.apiVersion as 2 | 3,
    icon: undefined
  }))
  const oldCatalog = {
    schemaVersion: 1,
    plugins: [...legacy, { ...entry, id: 'new.submission', icon: undefined }]
  }
  const market = new PluginMarket(async () => reply(oldCatalog), prefs, oldCatalog, jest.fn())
  const expected = [...seed.plugins.map((p) => p.icon), undefined]
  expect(market.state().entries.map((p) => p.icon)).toEqual(expected)
  expect((await market.refresh()).entries.map((p) => p.icon)).toEqual(expected)
  const mixedRoutes = new PluginMarket(
    async (url) =>
      reply(
        String(url).includes('cdn.jsdelivr.net') ? { schemaVersion: 1, plugins: legacy } : seed
      ),
    prefs,
    oldCatalog,
    jest.fn()
  )
  expect((await mixedRoutes.refresh()).routes.find((route) => route.id === 'cdn')?.ms).toEqual(
    expect.any(Number)
  )
  const partial = {
    ...oldCatalog,
    plugins: oldCatalog.plugins.map((p, i) =>
      i === 0 ? { ...p, icon: { type: 'emoji' as const, text: '🎧' } } : p
    )
  }
  const current = new PluginMarket(async () => reply(partial), prefs, partial, jest.fn())
  expect(current.state().entries[0].icon).toEqual({ type: 'emoji', text: '🎧' })
  expect(current.state().entries[1].icon).toBeUndefined()
})

test('a proxy cannot change the index and vouch for a different package', async () => {
  const changed = { ...catalog, plugins: [{ ...entry, name: 'changed' }] }
  const market = new PluginMarket(
    async (url) => (String(url).startsWith(mirror) ? reply(changed) : new Response('error page')),
    prefs,
    catalog,
    jest.fn()
  )
  const state = await market.refresh()
  expect(state.cached).toBe(true)
  expect(state.entries[0].name).toBe(entry.name)
  expect(state.active).toBeNull()
  expect(() => market.find(entry.id, entry.apiVersion, 'changed')).toThrow('目录已变化')
})

test('a chosen mirror stays selected after a failed artifact verification', async () => {
  const used: string[] = []
  const market = new PluginMarket(
    async (url) => {
      if (String(url).includes('index.json')) return reply(catalog)
      used.push(String(url))
      return new Response('mismatch')
    },
    { ...prefs, route: mirror },
    undefined,
    jest.fn()
  )
  await market.refresh()
  await expect(market.download(entry, 4096)).rejects.toThrow('SHA-256')
  expect(used).toEqual([mirror + '/' + entry.download])
})

test('a delayed refresh cannot overwrite a later node selection', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const market = new PluginMarket(
    async () => {
      await gate
      return reply(catalog)
    },
    prefs,
    undefined,
    jest.fn()
  )
  const pending = market.refresh()
  market.configure({ mirrors: [], route: 'cdn' })
  release()
  await pending
  expect(market.state().checkedAt).toBe(0)
  expect(market.state().preferences.route).toBe('cdn')
  expect(() => market.configure({ mirrors: [], route: mirror })).toThrow()
  expect(() =>
    marketPreferences({ mirrors: ['https://user:secret@example.com'], route: 'auto' })
  ).toThrow()
})

test('offers only forward updates and explicitly identifies a protocol upgrade', () => {
  expect(marketAction(entry, { runtime: 2, version: '1.0.99' })).toBe('本地版本较新')
  expect(marketAction(entry, { runtime: 2, version: entry.version + '-rc.1' })).toBe('更新')
  expect(marketAction(entry, { runtime: 3, version: '1.0.0' })).toBe('已使用 V3')
  expect(marketAction({ ...entry, apiVersion: 3 }, { runtime: 2, version: entry.version })).toBe(
    '升级至 V3'
  )
  const host = { appVersion: '2.7.0', hostApi: '3.1.0', logicRuntime: 'ceru-js@1' }
  expect(
    marketAction(
      { ...entry, apiVersion: 3, requires: { appVersion: '>=2.8.0', hostApi: '^3.0.0' } },
      undefined,
      host
    )
  ).toBe('需升级澜音')
  expect(
    marketAction(
      { ...entry, apiVersion: 3, requires: { hostApi: '^3.2.0' } },
      { runtime: 3, version: '0.1.0' },
      host
    )
  ).toBe('内核版本不满足')
})

test('uses the pinned CDN revision for both the index and its resources when main is behind', async () => {
  const urls: string[] = []
  const market = new PluginMarket(
    async (input) => {
      const url = String(input)
      urls.push(url)
      if (!url.startsWith('https://cdn.jsdelivr.net/')) return new Response(null, { status: 503 })
      if (url.includes('@main/'))
        return reply({ ...catalog, plugins: [{ ...entry, version: '0.0.1' }] })
      if (url.endsWith('index.json')) return reply(catalog)
      return new Response(url.endsWith('README.md') ? '# Documentation' : code)
    },
    { route: 'auto', mirrors: [] },
    catalog,
    jest.fn()
  )
  expect((await market.refresh()).active).toBe('cdn')
  expect(await market.readme(entry)).toBe('# Documentation')
  expect(await market.download(entry, 4096)).toBe(code)
  expect(urls.slice(-2).every((url) => url.includes('@' + seed.revision + '/'))).toBe(true)
})
