//@ts-nocheck
jest.mock('electron', () => {
  const onHandlers = new Map()
  const invokeHandlers = new Map()
  return {
    app: {
      isPackaged: false,
      getAppPath: () => 'C:\\repo',
      getPath: () => 'C:\\userData'
    },
    ipcMain: {
      on: jest.fn((channel, handler) => onHandlers.set(channel, handler)),
      handle: jest.fn((channel, handler) => invokeHandlers.set(channel, handler)),
      __onHandlers: onHandlers,
      __invokeHandlers: invokeHandlers
    }
  }
})

jest.mock('node:fs', () => ({ existsSync: jest.fn(() => false) }))

import { nativeMediaService } from './nativeMediaService'
import { ipcMain } from 'electron'

const invokeHandlers = (ipcMain as any).__invokeHandlers as Map<string, () => Promise<boolean>>
const onHandlers = (ipcMain as any).__onHandlers as Map<string, (...args: any[]) => void>

describe('nativeMediaService IPC registration', () => {
  it('registers emi channels before the native module is initialized', async () => {
    const isAvailable = invokeHandlers.get('emi:is-available')
    expect(isAvailable).toEqual(expect.any(Function))
    await expect(isAvailable()).resolves.toBe(false)

    for (const channel of [
      'emi:update-metadata',
      'emi:update-playback-status',
      'emi:update-timeline',
      'emi:update-playback-rate',
      'emi:update-play-mode'
    ]) {
      expect(onHandlers.has(channel)).toBe(true)
    }
  })

  it('keeps the availability handler after init without a native binary', async () => {
    const win = {
      once: jest.fn(),
      isDestroyed: () => false,
      webContents: { send: jest.fn() }
    }

    await nativeMediaService.init(win as any)

    const isAvailable = invokeHandlers.get('emi:is-available')
    expect(isAvailable).toEqual(expect.any(Function))
    await expect(isAvailable()).resolves.toBe(false)
  })
})
