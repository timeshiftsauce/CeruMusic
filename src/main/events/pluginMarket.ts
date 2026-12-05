import { ipcMain, net } from 'electron'
import { PERMISSION_GROUPS, permissionGroup } from '@shiqianjiang/ceru-plugin-sdk'
import {
  canInstallFromMarket,
  marketAction,
  type MarketEntry,
  type MarketInstall,
  type MarketPreferences,
  type MarketReview
} from '@common/pluginMarket'
import pluginService from '../services/plugin'
import { configManager } from '../services/ConfigManager'
import { PluginMarket } from '../services/plugin/market'
import { MAX_PLUGIN_FILE_BYTES } from '../services/plugin/externalInstall'
import { describeInstalled, readInstalledArtifact } from '../services/plugin/runtimes'
import { canonical } from '../services/plugin/shared/permissions'
import { assertMainWindowRequest } from '../services/plugin/uiBridge'

export function registerPluginMarket() {
  const market = new PluginMarket(
    (url, options) => net.fetch(String(url), options),
    configManager.get('pluginMarketPreferences'),
    configManager.get('pluginMarketCatalog'),
    (catalog) => configManager.set('pluginMarketCatalog', catalog)
  )
  ipcMain.handle('plugin:market-state', (event, refresh = false) => {
    assertMainWindowRequest(event, '只有主界面可以浏览插件市场')
    return refresh ? market.refresh() : market.state()
  })
  ipcMain.handle('plugin:market-preferences', (event, value: MarketPreferences) => {
    assertMainWindowRequest(event, '只有主界面可以设置市场节点')
    const state = market.configure(value)
    configManager.set('pluginMarketPreferences', state.preferences)
    return state
  })

  // One review per main window. Commit consumes the exact bytes shown for that ticket.
  ipcMain.handle(
    'plugin:market-readme',
    (event, input: Pick<MarketInstall, 'id' | 'apiVersion' | 'sha256'>) => {
      assertMainWindowRequest(event, '只有主界面可以读取插件说明')
      return market.readme(market.find(input.id, input.apiVersion, input.sha256))
    }
  )
  let ticket: string | undefined
  let draft: { entry: MarketEntry; code: string; previous: string | null } | undefined
  const clear = () => {
    ticket = undefined
    draft = undefined
  }
  ipcMain.handle(
    'plugin:market-preview',
    async (event, key: string, input: MarketInstall): Promise<MarketReview> => {
      assertMainWindowRequest(event, '只有主界面可以预览安装权限')
      if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/i.test(key)) throw Error('无效的安装请求')
      clear()
      ticket = key
      const entry = market.find(input.id, input.apiVersion, input.sha256)
      const code = await market.download(entry, MAX_PLUGIN_FILE_BYTES)
      const parsed = readInstalledArtifact(code)
      const descriptor = describeInstalled(entry.id, parsed)
      if (
        descriptor.id !== entry.id ||
        descriptor.version !== entry.version ||
        descriptor.runtime !== entry.apiVersion
      )
        throw Error('插件文件与目录信息不符，请刷新市场')
      const current = (await pluginService.getPluginsList()).find(
        (p) => p.descriptor?.id === entry.id && !p.shadowBy
      )?.descriptor
      const previous = current ? current.runtime + '/' + current.version : null
      if (previous !== input.previous) throw Error('本机插件版本已变化，请关闭并重新选择')
      if (ticket !== key) throw Error('预览已关闭')
      draft = { entry, code, previous }
      return {
        signature: parsed.artifact.signatureStatus,
        permissions: descriptor.permissions.map((p) => {
          const group = permissionGroup(p.name)
          const old = current?.permissions.find(
            (other) => other.key === p.key && other.name === p.name
          )
          return {
            key: p.key,
            name: p.name,
            title: group ? PERMISSION_GROUPS[group].title : p.name,
            reason: p.reason,
            optional: !!p.optional,
            scope: p.scope,
            change: !current
              ? undefined
              : !old
                ? '新增'
                : canonical(old.scope ?? {}) !== canonical(p.scope ?? {})
                  ? '范围变更'
                  : undefined
          }
        }),
        componentViews: descriptor.views.some((v) => v.kind === 'component')
      }
    }
  )
  ipcMain.handle('plugin:market-dismiss', (event, key: string) => {
    assertMainWindowRequest(event, '只有主界面可以关闭安装预览')
    if (key === ticket) clear()
  })
  ipcMain.handle('plugin:market-install', async (event, key: string) => {
    assertMainWindowRequest(event, '只有主界面可以安装市场插件')
    if (!draft || ticket !== key) throw Error('请重新查看插件权限后安装')
    const { entry, code, previous } = draft
    clear()
    await pluginService.addPlugin(code, entry.id + '.js', undefined, (current) => {
      market.find(entry.id, entry.apiVersion, entry.sha256)
      if (
        (current ? current.runtime + '/' + current.version : null) !== previous ||
        !canInstallFromMarket(marketAction(entry, current))
      )
        throw Error('本机插件已变化，请重新确认版本')
    })
  })
}
