import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readV2Descriptor } from './read-v2-test-descriptor.mjs'

const bundled = await build({
  entryPoints: ['src/renderer/src/utils/pluginContributionCatalog.ts'],
  bundle: true, write: false, platform: 'node', format: 'esm'
})
const { getPluginContributionGroups, CONTRIBUTION_TYPES } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
)

const contributions = {
  providers: [{ id: 'shared', name: '公共平台', protocols: ['music.resolve@1'] }],
  accountItems: [{ id: 'account', title: '个人账号', view: 'login', action: 'account.summary', logoutAction: 'logout' }],
  homeSections: [
    { id: 'lists', kind: 'playlists', title: '推荐歌单' },
    { id: 'daily', kind: 'custom', title: '每日推荐', view: 'daily' }
  ],
  playlistSections: [{ id: 'library', title: '我的歌单', view: 'library' }],
  playlistImporters: [{ id: 'import', title: '导入外部歌单' }],
  sidebarItems: [{ id: 'sidebar', title: '快捷入口', group: 'music', view: 'login' }],
  settingsPages: [{ id: 'settings', title: '登录设置', view: 'login' }],
  uiExtensions: [{ id: 'player', slot: 'player.actions', view: 'login', mode: 'append' }],
  menus: [{ id: 'menu', slot: 'track.actions', title: '歌曲操作', commandId: 'command' }],
  styles: [{ id: 'theme', resource: 'style.css', scope: 'surface' }],
  commands: [{ id: 'command', title: '插件自己的操作', action: 'own.action' }],
  lyricConverters: [{ id: 'lyrics', title: '歌词转换', formats: ['lrc', 'yrc'] }],
  guestAdapters: [{ id: 'adapter', title: '兼容环境', format: 'example' }]
}

const plugin = {
  pluginId: 'test-plugin',
  manifest: {
    name: '独立开发者插件', contributes: contributions,
    modules: {
      surfaces: [
        { id: 'login', title: '登录界面', kind: 'web', entry: 'web.login' },
        { id: 'daily', title: '推荐界面', kind: 'native', entry: 'render.daily' },
        { id: 'library', title: '歌单界面', kind: 'native', entry: 'render.library' }
      ],
      share: { entry: 'share.main' }
    }
  },
  providerMethods: { shared: ['tracks.resolve', 'tracks.future'] },
  registrations: {
    providers: ['shared'], actions: ['own.action', 'account.summary', 'render.daily', 'render.library', 'private.callback'],
    importers: ['import'], lyricConverters: ['lyrics', 'runtime-only-converter']
  }
}
const catalog = plugins => getPluginContributionGroups(plugins.map(item => ({ ...item, descriptor: {...readV2Descriptor(item.pluginId, item.manifest), ...item.future} })))
const groups = catalog([plugin])
const rows = groups.flatMap(group => group.rows)
const declarations = rows.flatMap(row => row.declarations)
for (const [type, items] of Object.entries(contributions)) {
  for (const item of items) {
    assert.equal(declarations.filter(d => d.type === type && d.id === (type === 'commands' ? item.action : item.id)).length, 1,
      `declaration must be represented exactly once: ${type}/${item.id}`)
  }
}
assert.ok(groups.find(group => group.key === '__accounts').rows.some(row => row.label === '个人账号'))
assert.ok(groups.find(group => group.key === '__ui').rows.some(row => row.label === '每日推荐'))
assert.ok(groups.find(group => group.key === '__playlists').rows.some(row => row.label === '我的歌单'))
assert.ok(rows.some(row => row.label === '登录设置'), 'shared surfaces do not hide distinct settings entries')
assert.ok(rows.some(row => row.label === 'private.callback' && !row.selectable))
assert.ok(rows.some(row => row.label.includes('runtime-only-converter') && row.status === '已注册'))
assert.equal(declarations.filter(d => d.type === 'modules.surfaces').length, 3)
assert.equal(declarations.filter(d => d.type === 'modules.share').length, 1)

const second = structuredClone(plugin)
second.pluginId = 'another-plugin'
second.manifest.contributes = { homeSections: [{ id: 'other-lists', kind: 'playlists', title: '另一套推荐' }] }
const home = catalog([plugin, second]).find(group => group.key === '__ui')
assert.equal(home.rows.filter(row => row.key === 'home:playlists').length, 1)
assert.equal(home.rows.find(row => row.key === 'home:playlists').implementations.length, 2)
assert.equal(home.rows.find(row => row.key === 'home:playlists').declarations.length, 2)
assert.ok(catalog([second]).length, 'UI-only plugins appear without music providers')

const future = structuredClone(plugin)
future.registrations.futureRegistry = ['future-runtime-service']
future.future = { futureWidgets: [{ id: 'future', title: '新类型的服务' }, {}, 'experimental'] }
future.manifest.contributes = {
  playlistSections: [{ id: 'bad-library', title: '未完成歌单界面', view: 'missing' }]
}
const futureRows = catalog([future]).flatMap(group => group.rows)
assert.ok(futureRows.some(row => row.label === '新类型的服务' && row.status === '尚未识别' && !row.selectable))
assert.ok(futureRows.some(row => row.label === 'futureWidgets' && row.status === '尚未识别'))
assert.ok(futureRows.some(row => row.label === 'futureWidgets · experimental'))
assert.ok(futureRows.some(row => row.label === 'futureRegistry · future-runtime-service' && row.status === '已注册' && !row.selectable))
assert.ok(futureRows.some(row => row.label === '未完成歌单界面' && row.status === '缺少界面声明'))
const v3Bundle = await build({
  entryPoints: ['src/main/services/plugin/v3/manifest.ts'], bundle: true, write: false, platform: 'node', format: 'esm'
})
const { readV3Descriptor } = await import(
  'data:text/javascript;base64,' + Buffer.from(v3Bundle.outputFiles[0].text).toString('base64')
)
const service = { id: 'browser-audio.demo', version: '1.0.0', methods: ['open'] }
const source = {
  pluginId: 'installed-source', registrations: { services: [service.id], actions: [] },
  descriptor: readV3Descriptor('installed-source', {
    id: 'example.source', name: '示例音源', version: '1.2.0', entry: {},
    provides: { services: [service], accounts: [{ id: 'demo', title: '账号', loginMethods: ['form'] }] }
  })
}
const remote = {
  pluginId: 'installed-remote',
  descriptor: readV3Descriptor('installed-remote', {
    id: 'example.remote', name: '遥控器', version: '1.0.0',
    entry: { views: [{ id: 'art', kind: 'component', module: 'cover' }],
      server: { runtime: 'sandbox', module: 'http', lan: true },
      native: [{ name: 'decoder', platforms: { 'win32-x64': 'decoder.node' } }] },
    uses: { plugins: [
      { pluginId: 'example.source', service: service.id, version: '^1.0.0', optional: true },
      { pluginId: 'another.source', service: 'catalog', version: '^2.0.0' }
    ] },
    ui: { regions: [{ region: 'player.artwork@1', view: 'art' }],
      skins: [{ id: 'skin', title: '专辑封面', regions: ['player.artwork@1'] }],
      slots: [{ id: 'resident', slot: 'host.resident', mode: 'append', view: 'art' }] }
  })
}
const modern = getPluginContributionGroups([source, remote])
assert.ok(!modern.some(group => group.key === '__unknown'))
const modernRows = modern.flatMap(group => group.rows)
const byType = type => modernRows.filter(row => row.declarations.some(d => d.type === type))
const serviceRows = modern.find(group => group.key === '__interop').rows
assert.equal(serviceRows.length, 3, 'a registered service appears once alongside two independent dependencies')
assert.equal(byType('services')[0].status, '已注册')
assert.equal(byType('services')[0].label, '浏览器音频服务')
assert.match(byType('services')[0].description, /browser-audio\.demo.*1\.0\.0.*open/)
const deps = byType('dependencies')
assert.match(deps[0].label, /示例音源/)
assert.equal(deps[0].status, '可选依赖')
assert.match(deps[1].label, /another\.source.*catalog/)
assert.equal(deps[1].status, '必需依赖')
assert.ok(serviceRows.every(row => !row.selectable))
assert.equal(byType('accountItems')[0].status, '已声明')
assert.equal(byType('regions')[0].label, '封面')
assert.equal(byType('skins')[0].label, '专辑封面')
assert.equal(byType('nativeModules')[0].label, 'decoder')
assert.equal(byType('server')[0].label, '局域网服务')
assert.match(byType('uiExtensions')[0].description, /后台常驻组件/)
assert.deepEqual([...new Set([...declarations, ...modernRows.flatMap(row => row.declarations)]
  .map(d => d.type).filter(type => !type.startsWith('modules.')))].sort(), Object.keys(CONTRIBUTION_TYPES).sort())
console.log('PASS: V2/V3 contributions, service ownership and dependencies, account status, appearance, runtime components and future extensions')
