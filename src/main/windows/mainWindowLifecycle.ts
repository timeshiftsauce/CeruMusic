export interface WindowLike {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  isFullScreen(): boolean
  setFullScreen(flag: boolean): void
  once(event: 'leave-full-screen', listener: () => void): unknown
  hide(): void
  show(): void
  restore(): void
  focus(): void
}

export type NativeWindowCloseAction =
  | 'allow-quit'
  | 'delegate-plugin-hook'
  | 'hide-to-tray'
  | 'request-app-quit'

/**
 * Determines how `mainWindow.on('close')` (triggered by OS-level WM_CLOSE such as
 * Windows Taskbar right-click -> "关闭窗口", Taskbar thumbnail close, or WM close)
 * should respond across ALL platforms (Windows, macOS, Linux).
 */
export function resolveNativeWindowCloseAction(params: {
  quitting: boolean
  closeToTray: boolean
  hasPluginWindowCloseHook: boolean
  rendererReady: boolean
}): NativeWindowCloseAction {
  if (params.quitting) {
    return 'allow-quit'
  }
  if (params.hasPluginWindowCloseHook && params.rendererReady) {
    return 'delegate-plugin-hook'
  }
  if (params.closeToTray) {
    return 'hide-to-tray'
  }
  return 'request-app-quit'
}

/**
 * Safely hides a live BrowserWindow to the system tray, exiting native fullscreen first if needed.
 */
export function hideWindowToTraySafely(win: WindowLike | null | undefined): void {
  if (!win || win.isDestroyed()) return
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => {
      if (!win.isDestroyed()) win.hide()
    })
    win.setFullScreen(false)
    return
  }
  win.hide()
}

/**
 * Safely brings a live BrowserWindow to the foreground, or triggers `recreate()` if `win` is null or destroyed.
 */
export function showOrRecreateMainWindow(
  win: WindowLike | null | undefined,
  recreate: () => void
): void {
  if (!win || win.isDestroyed()) {
    recreate()
    return
  }
  if (win.isMinimized()) {
    win.restore()
  }
  if (!win.isVisible()) {
    win.show()
  }
  win.focus()
}

/**
 * Handles tray icon left-click toggle without ever touching a destroyed BrowserWindow,
 * and restores minimized taskbar windows on the first click instead of hiding them.
 */
export function toggleMainWindowFromTray(
  win: WindowLike | null | undefined,
  recreate: () => void
): void {
  if (!win || win.isDestroyed()) {
    recreate()
    return
  }
  if (win.isVisible() && !win.isMinimized()) {
    hideWindowToTraySafely(win)
    return
  }
  showOrRecreateMainWindow(win, recreate)
}
