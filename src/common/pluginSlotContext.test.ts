import { expect, test } from '@jest/globals'
import { slotMountProps } from './pluginSlotContext'
import type { PluginDescriptor } from './pluginDescriptor'

const descriptor = {
  runtime: 3,
  id: 'ceru.traditional-lyrics',
  name: '繁体歌词',
  version: '1.0.0',
  hasShareResolver: false,
  providers: [],
  importers: [],
  lyricConverters: [],
  accounts: [],
  actions: [],
  services: [],
  guestAdapters: [],
  permissions: [],
  dependencies: [],
  views: [{ pluginId: 'p1', id: 'player-toggle', kind: 'component', module: 'view.toggle' }],
  pages: [],
  homeSections: [],
  slots: [
    {
      pluginId: 'p1',
      id: 'btn',
      slot: 'player.actions',
      mode: 'append',
      view: 'player-toggle'
    }
  ],
  menus: [],
  styles: [],
  regions: [],
  skins: [],
  nativeModules: []
} as unknown as PluginDescriptor

test('validates allowed slot placements and rejects undeclared slots or unknown fields', () => {
  expect(slotMountProps(descriptor, 'player-toggle', 'player.actions')).toEqual({})
  expect(
    slotMountProps(descriptor, 'player-toggle', 'player.actions', { placement: 'personalization' })
  ).toEqual({ placement: 'personalization' })
  expect(
    slotMountProps(descriptor, 'player-toggle', 'player.actions', { placement: 'bar' })
  ).toEqual({ placement: 'bar' })
  expect(() =>
    slotMountProps(descriptor, 'other-view', 'player.actions', { placement: 'bar' })
  ).toThrow('插件槽位未启用')
  expect(() =>
    slotMountProps(descriptor, 'player-toggle', 'player.actions', {
      placement: 'invalid' as any
    })
  ).toThrow('插件槽位挂载位置无效')
  expect(() =>
    slotMountProps(descriptor, 'player-toggle', 'player.actions', {
      placement: 'bar',
      extra: true
    } as any)
  ).toThrow('插件槽位上下文包含未知字段')
})
