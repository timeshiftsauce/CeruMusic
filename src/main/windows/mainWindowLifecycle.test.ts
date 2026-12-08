import { describe, expect, jest, test } from '@jest/globals'
import {
  hideWindowToTraySafely,
  resolveNativeWindowCloseAction,
  showOrRecreateMainWindow,
  toggleMainWindowFromTray,
  type WindowLike
} from './mainWindowLifecycle'

function createMockWindow(overrides: Partial<WindowLike> = {}): WindowLike & {
  calls: string[]
  emitLeaveFullScreen: () => void
} {
  const calls: string[] = []
  let destroyed = false
  let visible = true
  let minimized = false
  let fullScreen = false
  let leaveFsCb: (() => void) | null = null

  return {
    calls,
    emitLeaveFullScreen: () => leaveFsCb?.(),
    isDestroyed: () => destroyed,
    isVisible: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      return visible
    },
    isMinimized: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      return minimized
    },
    isFullScreen: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      return fullScreen
    },
    setFullScreen: (flag: boolean) => {
      if (destroyed) throw new Error('Object has been destroyed')
      calls.push(`setFullScreen:${flag}`)
      fullScreen = flag
    },
    once: (_event, cb) => {
      leaveFsCb = cb
    },
    hide: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      calls.push('hide')
      visible = false
    },
    show: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      calls.push('show')
      visible = true
    },
    restore: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      calls.push('restore')
      minimized = false
    },
    focus: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      calls.push('focus')
    },
    ...overrides
  }
}

describe('mainWindowLifecycle (Windows Taskbar close-to-tray & tray click resilience)', () => {
  test('resolveNativeWindowCloseAction hides to tray across all platforms when closeToTray is enabled', () => {
    // Windows Taskbar right-click -> "关闭窗口" with closeToTray = true
    expect(
      resolveNativeWindowCloseAction({
        quitting: false,
        closeToTray: true,
        hasPluginWindowCloseHook: false,
        rendererReady: true
      })
    ).toBe('hide-to-tray')

    // closeToTray = false -> request app.quit()
    expect(
      resolveNativeWindowCloseAction({
        quitting: false,
        closeToTray: false,
        hasPluginWindowCloseHook: false,
        rendererReady: true
      })
    ).toBe('request-app-quit')

    // Active V3 plugin window.close hook delegates to renderer when ready
    expect(
      resolveNativeWindowCloseAction({
        quitting: false,
        closeToTray: true,
        hasPluginWindowCloseHook: true,
        rendererReady: true
      })
    ).toBe('delegate-plugin-hook')

    // Real app quit (before-quit fired) lets BrowserWindow close cleanly
    expect(
      resolveNativeWindowCloseAction({
        quitting: true,
        closeToTray: true,
        hasPluginWindowCloseHook: true,
        rendererReady: true
      })
    ).toBe('allow-quit')
  })

  test('hideWindowToTraySafely hides normal windows immediately and exits native fullscreen before hiding', () => {
    const normalWin = createMockWindow()
    hideWindowToTraySafely(normalWin)
    expect(normalWin.calls).toEqual(['hide'])

    const fsWin = createMockWindow({
      isFullScreen: () => true
    })
    hideWindowToTraySafely(fsWin)
    expect(fsWin.calls).toEqual(['setFullScreen:false'])
    fsWin.emitLeaveFullScreen()
    expect(fsWin.calls).toEqual(['setFullScreen:false', 'hide'])
  })

  test('toggleMainWindowFromTray & showOrRecreateMainWindow never throw "Object has been destroyed" and restore minimized windows on first click', () => {
    // 1. Destroyed BrowserWindow -> never calls .isVisible() (which throws in Electron), calls recreate() instead
    const recreate = jest.fn()
    const destroyedWin = createMockWindow({
      isDestroyed: () => true
    })
    expect(() => toggleMainWindowFromTray(destroyedWin, recreate)).not.toThrow()
    expect(recreate).toHaveBeenCalledTimes(1)

    expect(() => showOrRecreateMainWindow(destroyedWin, recreate)).not.toThrow()
    expect(recreate).toHaveBeenCalledTimes(2)

    // 2. Hidden-to-tray window -> clicking tray shows & focuses
    const hiddenWin = createMockWindow({
      isVisible: () => false,
      isMinimized: () => false
    })
    toggleMainWindowFromTray(hiddenWin, recreate)
    expect(hiddenWin.calls).toEqual(['show', 'focus'])

    // 3. Minimized taskbar window (on Windows, isVisible() is still true when minimized!) -> restores on 1st click
    const minimizedWin = createMockWindow({
      isVisible: () => true,
      isMinimized: () => true
    })
    toggleMainWindowFromTray(minimizedWin, recreate)
    expect(minimizedWin.calls).toEqual(['restore', 'focus'])

    // 4. Visible foreground window -> clicking tray hides to tray
    const activeWin = createMockWindow({
      isVisible: () => true,
      isMinimized: () => false
    })
    toggleMainWindowFromTray(activeWin, recreate)
    expect(activeWin.calls).toEqual(['hide'])
  })
})
