import { rendererEntryArgument } from './windows/rendererEntry'
import {
  showOrRecreateMainWindow,
  toggleMainWindowFromTray
} from './windows/mainWindowLifecycle'
import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  screen,
  Rectangle,
  Display,
  Tray,
  Menu,
  desktopCapturer,
  protocol,
  session,
  nativeImage,
  nativeTheme,
  powerMonitor,
  clipboard,
  Notification,
  type WebContents,
  BrowserWindowConstructorOptions
} from 'electron'
import { configManager } from './services/ConfigManager'
import { openLocalMedia } from './services/musicSdk/localSource'
import { createCoverHandler } from './services/musicCache/coverProtocol'
import menuBarLyric from './services/menuBarLyric'
import { allowCrossOriginEmbeds } from './services/iframeEmbed'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/logo.png?asset'
import path from 'node:path'
import InitEventServices from './events'

import lyricWindow from './windows/lyric-window'

import './events/musicCache'
import './events/songList'
import './events/directorySettings'
import './events/pluginNotice'
import initLyricIpc from './events/lyric'
import { initPluginNotice } from './events/pluginNotice'
import { bindPluginUIWindow, setPluginUISuppressed } from './services/plugin/uiBridge'
import { interceptsLyrics } from './services/plugin/operations/bus'
import './events/localMusic'
import fs from 'node:fs'
import { initHotkeyService } from './services/hotkeys'
import { deepLinkRouter } from './router'
import { accountOAuthCallbacks } from './services/plugin/accounts/oauth'
import { thumbarService } from './services/thumbarService'
import { nativeMediaService, canLoadNativeMedia } from './services/nativeMediaService'
import { registerWindowsAumid } from './services/windowsAumid'
import { setupDeepLinks, bufferEarlyDeepLink } from './router/routes'
import { getPendingDeepLinks, acknowledgeDeepLink, enqueueDeepLink } from './router/pendingLinks'
import { initNetworkProxyConfig, registerProxyAuthentication } from './services/networkProxy'
import { applyTrustSystemCertificates, TRUST_SYSTEM_CA_KEY } from './services/systemCaTrust'

// Initialize deep link routes
setupDeepLinks()

let pendingPlaylistFiles: string[] = []
const MEDIA_CAPTURE_GRANT_TTL_MS = 10_000
const MEDIA_CAPTURE_REQUEST_BUDGET = 4

type MediaCaptureGrant = {
  expiresAt: number
  allowScreenSourceLookup: boolean
  remainingMediaRequests: number
}

const mediaCaptureGrants = new Map<number, MediaCaptureGrant>()

const purgeExpiredMediaCaptureGrants = (): void => {
  const now = Date.now()
  for (const [webContentsId, grant] of mediaCaptureGrants.entries()) {
    if (grant.expiresAt <= now) {
      mediaCaptureGrants.delete(webContentsId)
    }
  }
}

const getMediaCaptureGrant = (webContentsId: number): MediaCaptureGrant | null => {
  purgeExpiredMediaCaptureGrants()
  return mediaCaptureGrants.get(webContentsId) || null
}

const isMainWindowWebContents = (webContents: WebContents | null | undefined): boolean => {
  return (
    !!mainWindow &&
    !!webContents &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents.id === webContents.id
  )
}

const authorizeMediaCaptureForWebContents = (webContentsId: number): void => {
  mediaCaptureGrants.set(webContentsId, {
    expiresAt: Date.now() + MEDIA_CAPTURE_GRANT_TTL_MS,
    allowScreenSourceLookup: true,
    remainingMediaRequests: MEDIA_CAPTURE_REQUEST_BUDGET
  })
}

const consumeScreenSourceLookupGrant = (webContentsId: number): boolean => {
  const grant = getMediaCaptureGrant(webContentsId)
  if (!grant || !grant.allowScreenSourceLookup) return false
  grant.allowScreenSourceLookup = false
  if (grant.remainingMediaRequests <= 0) {
    mediaCaptureGrants.delete(webContentsId)
  }
  return true
}

const hasMediaPermissionGrant = (webContentsId: number): boolean => {
  const grant = getMediaCaptureGrant(webContentsId)
  return !!grant && grant.remainingMediaRequests > 0
}

const consumeMediaPermissionGrant = (webContentsId: number): boolean => {
  const grant = getMediaCaptureGrant(webContentsId)
  if (!grant || grant.remainingMediaRequests <= 0) return false
  grant.remainingMediaRequests -= 1
  if (!grant.allowScreenSourceLookup && grant.remainingMediaRequests <= 0) {
    mediaCaptureGrants.delete(webContentsId)
  }
  return true
}

const queueOpenPlaylist = (filePath: string) => {
  if (!filePath) return
  if (!/\.(cmpl|cpl)$/i.test(filePath)) return
  if (!pendingPlaylistFiles.includes(filePath)) pendingPlaylistFiles.push(filePath)
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.webContents.isDestroyed() &&
    !mainWindow.webContents.isLoadingMainFrame()
  ) {
    // 已加载，立即分发并清空队列
    pendingPlaylistFiles.forEach((p) => mainWindow!.webContents.send('open-playlist-file', p))
    pendingPlaylistFiles = []
  }
}
function queueOpenPlugin(filePath: string) {
  if (!/\.js$/i.test(filePath) || !path.isAbsolute(filePath)) return
  enqueueDeepLink('plugin-file', path.resolve(filePath))
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('deeplink:changed')
  }
}
function handleExternalArguments(argv: string[]) {
  for (const value of argv) {
    if (accountOAuthCallbacks.accept(value)) continue
    if (/^ceru(?:music)?:\/\//i.test(value)) {
      if (mainWindow && !mainWindow.isDestroyed()) deepLinkRouter.match(mainWindow, value)
      else bufferEarlyDeepLink(value)
    } else if (/\.(cmpl|cpl)$/i.test(value)) queueOpenPlaylist(value)
    else if (/\.js$/i.test(value)) queueOpenPlugin(value)
  }
}
process.on('unhandledRejection', (reason: any) => {
  console.error('Unhandled Rejection:', reason?.message || reason)
})

process.on('uncaughtException', (error: any) => {
  console.error('Uncaught Exception:', error?.message || error)
})

// 关闭 Chromium 自带媒体会话（SMTC / MPRIS / NowPlayingInfoCenter）。
//
// 背景：页面上只要有 <audio> 在播放，Chromium 就会自己向系统注册一个媒体
// 会话；单靠渲染端清 `navigator.mediaSession.metadata` 是清不掉的，结果系统
// 里会同时出现两张卡片（本项目原生 SMTC + Chromium 的）。
//
// 但只有原生模块确实可加载时才关闭 Chromium 会话；否则（未编译 / ABI 不匹配）
// 保留它作为回退，避免原生探测失败后系统媒体卡片整次运行空白（#147）。
// 必须在 app ready 之前调用才生效。
if (canLoadNativeMedia()) {
  app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService')
} else {
  console.warn('[emi] 原生媒体模块不可用，保留 Chromium 媒体会话作为回退')
}

// 注册自定义协议
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('cerumusic', process.execPath, [path.resolve(process.argv[1])])
    app.setAsDefaultProtocolClient('ceru', process.execPath, [path.resolve(process.argv[1])])
  }
} else {
  app.setAsDefaultProtocolClient('cerumusic')
  app.setAsDefaultProtocolClient('ceru')
}

// 获取单实例锁
const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  // 如果没有获得锁，说明已经有实例在运行，退出当前实例
  app.quit()
} else {
  // 当第二个实例尝试启动时，聚焦到第一个实例的窗口
  app.on('second-instance', (_event, argv) => {
    // 如果有窗口存在，聚焦到该窗口；若已销毁则安全重建
    showOrRecreateMainWindow(mainWindow, () => createWindow())
    handleExternalArguments(argv.slice(process.defaultApp ? 2 : 1))
  })
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let trayLyricLocked = false
const MAC_TRAY_GUID = 'f4f8a5d8-9eb2-4f98-8fd7-3a3d5ec9b2cf'

const sendPlaybackControl = (channel: 'music-control' | 'playPrev' | 'playNext'): void => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
  mainWindow.webContents.send(channel)
}

const isMacStatusBarLyricTrayInteractive = (): boolean =>
  process.platform !== 'darwin' || menuBarLyric.isEnabled()

function updateTrayMenu(): void {
  if (!tray) return
  if (!isMacStatusBarLyricTrayInteractive()) {
    tray.setToolTip('')
    tray.setContextMenu(null)
    return
  }

  tray.setToolTip('Ceru Music')
  const lyricWin = lyricWindow.getWin()
  const isVisible = !!lyricWin && lyricWin.isVisible()
  const toggleLyricLabel = isVisible ? '隐藏桌面歌词' : '显示桌面歌词'
  const toggleLockLabel = trayLyricLocked ? '解锁桌面歌词' : '锁定桌面歌词'

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '上一首',
      click: () => {
        sendPlaybackControl('playPrev')
      }
    },
    {
      label: '播放/暂停',
      click: () => {
        sendPlaybackControl('music-control')
      }
    },
    {
      label: '下一首',
      click: () => {
        sendPlaybackControl('playNext')
      }
    },
    { type: 'separator' },
    {
      label: '显示主窗口',
      click: () => {
        showOrRecreateMainWindow(mainWindow, () => createWindow())
      }
    },
    { type: 'separator' },
    {
      label: toggleLyricLabel,
      click: () => {
        const target = !isVisible
        ipcMain.emit('change-desktop-lyric', null, target)
      }
    },
    {
      label: toggleLockLabel,
      click: () => {
        const next = !trayLyricLocked
        ipcMain.emit('toogleDesktopLyricLock', null, next)
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        app.quit()
      }
    }
  ])
  tray?.setContextMenu(contextMenu)
}

function setupTray(): void {
  // 全局单例：复用已有的托盘实例（热重载/多次执行保护）
  const g: any = global as any

  if (g.__ceru_tray__) {
    tray = g.__ceru_tray__
  } else {
    const iconName = process.platform === 'win32' ? 'logo.ico' : 'logo.png'
    const iconPath = path.join(__dirname, `../../resources/${iconName}`)
    // macOS 上使用空 image + GUID 实现菜单栏歌词的标题持久化
    const trayImage = process.platform === 'darwin' ? nativeImage.createEmpty() : iconPath
    tray = process.platform === 'darwin' ? new Tray(trayImage, MAC_TRAY_GUID) : new Tray(trayImage)
    g.__ceru_tray__ = tray
  }

  menuBarLyric.setTray(tray)
  menuBarLyric.onEnabledChange(() => {
    updateTrayMenu()
  })
  updateTrayMenu()

  tray?.removeAllListeners('click')

  // 左键单击：mac 上弹菜单（受状态栏歌词开关约束），其他平台切换主窗口显示
  tray?.on('click', () => {
    if (process.platform === 'darwin') {
      if (!isMacStatusBarLyricTrayInteractive()) return
      tray?.popUpContextMenu()
      return
    }
    toggleMainWindowFromTray(mainWindow, () => createWindow())
  })

  // 防重复注册 IPC 监听（仅注册一次）
  if (!g.__ceru_tray_ipc_bound__) {
    ipcMain.on('toogleDesktopLyricLock', (_e, isLock: boolean) => {
      trayLyricLocked = !!isLock
      updateTrayMenu()
    })
    ipcMain.on('change-desktop-lyric', () => {
      updateTrayMenu()
    })
    g.__ceru_tray_ipc_bound__ = true
  }

  if (!g.__ceru_tray_before_quit_bound__) {
    app.once('will-quit', () => {
      menuBarLyric.onEnabledChange(null)
      menuBarLyric.setTray(null)
      // macOS: 不要 destroy 托盘 —— 让 AppKit 在进程退出时自然销毁 NSStatusItem,
      // GUID 绑定的位置才会被刷到 user defaults。手动 destroy 会在保存前移除 item,
      // 导致下次启动时 Cmd+拖动调好的位置丢失。
      if (process.platform !== 'darwin') {
        try {
          tray?.destroy()
        } catch {}
        tray = null
        g.__ceru_tray__ = null
      }
    })
    g.__ceru_tray_before_quit_bound__ = true
  }
}

/**
 * 根据窗口当前所在的显示器，动态更新窗口的最大尺寸限制。
 * 这样可以确保窗口在任何显示器上都能正常最大化或全屏。
 * @param {BrowserWindow} win - 要更新的窗口实例
 */
function updateWindowMaxLimits(win: BrowserWindow | null): void {
  if (!win || isAppFullScreen(win)) return

  // Windows 最大化时外框会超出屏幕边缘；按屏幕宽度限制外框会裁掉内容区。
  // 交给系统管理最大化/全屏，普通窗口仍由 resized 回调限制在工作区内。
  if (process.platform === 'win32') {
    win.setMaximumSize(0, 0)
    return
  }

  // 1. 获取窗口的当前边界 (bounds)
  const currentBounds: Rectangle = win.getBounds()

  // 2. 查找包含该边界的显示器
  const currentDisplay: Display = screen.getDisplayMatching(currentBounds)

  // 3. 获取该显示器的完整尺寸 (full screen size)
  const { width: currentScreenWidth, height: currentScreenHeight } = currentDisplay.size

  // 4. 应用新的最大尺寸限制
  // 移除 maxWidth/maxHeight 上的硬限制，使其能够最大化到当前屏幕的尺寸。
  // 注意：设置为 0, 0 意味着没有最大尺寸限制。
  win.setMaximumSize(currentScreenWidth, currentScreenHeight)
}

// 原生全屏在 macOS 上异步完成；切换期间暂停窗口尺寸修正与保存。
const fullscreenTransitions = new WeakSet<BrowserWindow>()
// 保留原生事件确认的状态，供渲染端订阅和窗口切换期间使用。
const fullscreenWindows = new WeakSet<BrowserWindow>()

function isAppFullScreen(win: BrowserWindow): boolean {
  return fullscreenTransitions.has(win) || fullscreenWindows.has(win) || win.isFullScreen()
}

function setAppFullScreen(win: BrowserWindow, fullscreen: boolean): void {
  if (win.isDestroyed() || fullscreenTransitions.has(win) || isAppFullScreen(win) === fullscreen) {
    return
  }
  fullscreenTransitions.add(win)
  if (fullscreen) win.setMaximumSize(0, 0)
  win.setFullScreen(fullscreen)
}

function toggleAppFullScreen(win: BrowserWindow | null): void {
  if (!win) return
  setAppFullScreen(win, !isAppFullScreen(win))
}

import { downloadManager } from './services/DownloadManager'
import pluginService from './services/plugin/index'
import { readSurfaceDocument } from './services/plugin/webDrawer'
import { bindWindowLifecycle, bindSystemLifecycle, createQuitGate } from './services/plugin/lifecycle'
import musicSdkService, { resolveDownloadUrl } from './services/musicSdk/service'
import { musicCacheService } from './services/musicCache'
import { normalizeLyricFormat } from '@common/lyricFormats'
import { applyPlaybackRequestHeaders } from './services/plugin/playbackRequests'
import { pluginMedia } from './services/plugin/media/mediaProtocol'

function setupDownloadManager() {
  // Setup URL Fetcher for lazy loading
  downloadManager.setUrlFetcher(resolveDownloadUrl)

  // Setup Lyric Fetcher for lazy loading
  downloadManager.setLyricFetcher(async (task) => {
    if (!task.songInfo) {
      throw new Error('Task missing required info for fetching lyric')
    }

    const source = task.songInfo.source
    const format = normalizeLyricFormat(task.tagWriteOptions?.lyricFormat)
    if (!format) throw new Error('不支持的歌词导出格式')
    // 与播放共用同一个歌曲 key（不含 connectionId），仅额外按导出格式区分
    // 当存在歌词拦截/转换插件时跳过导出缓存，确保下载歌词实时跟随插件规则
    const bypassExportCache = interceptsLyrics()
    const cacheKey =
      'lyric-export-v2:' + musicCacheService.songCacheKey(task.songInfo) + ':' + format
    if (!bypassExportCache) {
      const cachedLyric = await musicCacheService.getCachedLyric(cacheKey)
      if (cachedLyric) return cachedLyric
    }
    const result = await musicSdkService(source).getLyric({
      songInfo: task.songInfo,
      useFormat: format
    })
    if (result?.error) throw new Error(result.error)
    const lyric = typeof result === 'string' && result ? result : null
    if (lyric && !bypassExportCache) {
      musicCacheService.cacheLyric(cacheKey, lyric).catch(console.error)
    }

    return lyric
  })

  // Setup Event Forwarding
  const forwardEvent = (eventName: string, task: any) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(`download:${eventName}`, task)
    }
  }

  downloadManager.on('task-added', (task) => forwardEvent('task-added', task))
  downloadManager.on('task-progress', (task) => forwardEvent('task-progress', task))
  downloadManager.on('task-status-changed', (task) => forwardEvent('task-status-changed', task))
  downloadManager.on('task-completed', (task) => forwardEvent('task-completed', task))
  downloadManager.on('task-error', (task) => forwardEvent('task-error', task))
  downloadManager.on('task-retrying', (task) => forwardEvent('task-retrying', task))
  downloadManager.on('task-deleted', (taskId) => forwardEvent('task-deleted', taskId))
  downloadManager.on('tasks-reset', (tasks) => forwardEvent('tasks-reset', tasks))

  // Setup IPC Handlers
  ipcMain.handle('download:get-tasks', () => {
    return downloadManager.getTasks()
  })
  ipcMain.handle('download:pause-task', (_, taskId) => {
    downloadManager.pauseTask(taskId)
  })
  ipcMain.handle('download:resume-task', (_, taskId) => {
    downloadManager.resumeTask(taskId)
  })
  ipcMain.handle('download:cancel-task', (_, taskId) => {
    downloadManager.cancelTask(taskId)
  })
  ipcMain.handle('download:delete-task', (_, taskId, deleteFile) => {
    downloadManager.deleteTask(taskId, deleteFile)
  })
  ipcMain.handle('download:retry-task', (_, taskId) => {
    downloadManager.retryTask(taskId)
  })
  ipcMain.handle('download:open-file-location', (_, filePath) => {
    shell.showItemInFolder(filePath)
  })
  ipcMain.handle('download:set-max-concurrent', (_, max) => {
    downloadManager.setMaxConcurrentDownloads(max)
  })
  ipcMain.handle('download:get-max-concurrent', () => {
    return downloadManager.getMaxConcurrentDownloads()
  })
  ipcMain.handle('download:validate-files', async () => {
    await downloadManager.validateFiles()
    return downloadManager.getTasks()
  })
  ipcMain.handle('download:clear-tasks', (_, type) => {
    downloadManager.clearTasks(type)
  })
  ipcMain.handle('download:pause-all-tasks', () => {
    downloadManager.pauseAllTasks()
  })
  ipcMain.handle('download:resume-all-tasks', () => {
    downloadManager.resumeAllTasks()
  })
}

function createWindow(): void {
  // 获取保存的窗口位置和大小
  const savedBounds = configManager.getWindowBounds()

  // 默认窗口配置
  const defaultOptions = {
    width: 1100,
    height: 750,
    minWidth: 1100,
    minHeight: 670,
    show: false,
    // 首帧底色跟随系统深浅色，避免深色模式下窗口显示前的白底（首帧白闪）
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#242424' : '#ffffff',
    center: !savedBounds, // 如果有保存的位置，则不居中
    autoHideMenuBar: true,
    titleBarStyle: 'hidden' as const,
    // 保留 Windows 原生边框，以支持 Win11 圆角、阴影和边缘缩放。
    roundedCorners: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    icon: path.join(__dirname, '../../resources/logo.ico'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: [rendererEntryArgument()],
      sandbox: true,
      webSecurity: true,
      nodeIntegration: false,
      contextIsolation: true,
      // 使用 Chromium 默认节流：窗口进入后台（最小化 / 隐藏到托盘 / 被完全遮挡）时
      // 页面会正确进入 hidden 状态并停止出帧，显著降低后台 CPU/GPU 占用。
      // 前台不受影响；后台所需功能（进度保存 / SMTC / 桌面歌词推送等）均已改为
      // 不依赖 rAF 的实现，可安全容忍后台节流。
      backgroundThrottling: true
    }
  } as BrowserWindowConstructorOptions

  // 如果有保存的窗口位置和大小，则使用保存的值
  if (savedBounds) {
    Object.assign(defaultOptions, savedBounds)
  }

  // Create the browser window.
  mainWindow = new BrowserWindow(defaultOptions)
  // 以 Electron 原生事件同步 UI，包括系统触发的全屏切换。
  const win = mainWindow
  bindWindowLifecycle(win, (name, ...args) => { void pluginService.publishLifecycle(name, ...args) })
  win.on('enter-full-screen', () => {
    fullscreenWindows.add(win)
    win.setMaximumSize(0, 0)
    fullscreenTransitions.delete(win)
    win.webContents.send('app-fullscreen-changed', true)
  })
  win.on('leave-full-screen', () => {
    fullscreenWindows.delete(win)
    fullscreenTransitions.delete(win)
    updateWindowMaxLimits(win)
    win.webContents.send('app-fullscreen-changed', false)
  })
  bindPluginUIWindow(mainWindow)
  if (process.platform == 'darwin') mainWindow.setWindowButtonVisibility(false)

  initHotkeyService(mainWindow)

  // 窗口后台状态广播：最小化 / 隐藏到托盘时通知渲染进程暂停高开销渲染。
  // 渲染层不依赖 document.visibilityState 判断托盘场景（win.hide() 不一定触发
  // visibility 变化），状态以本广播为准。
  let lastWindowBackground: boolean | null = null
  const broadcastWindowBackgroundState = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const isBackground = !mainWindow.isVisible() || mainWindow.isMinimized()
    if (isBackground === lastWindowBackground) return
    lastWindowBackground = isBackground
    console.log(
      `[window-bg] background=${isBackground} visible=${mainWindow.isVisible()} minimized=${mainWindow.isMinimized()}`
    )
    try {
      mainWindow.webContents.send('app-window-background', isBackground)
    } catch {}
  }
  win.on('minimize', broadcastWindowBackgroundState)
  win.on('restore', broadcastWindowBackgroundState)
  win.on('show', broadcastWindowBackgroundState)
  win.on('hide', broadcastWindowBackgroundState)
  // 低频轮询兜底：部分路径（外部 Win32 调用、系统快捷键等）可能不触发上述事件，
  // 400ms 轮询确保窗口状态变化一定会被广播（状态未变化时零开销）。
  const windowBackgroundPoll = setInterval(broadcastWindowBackgroundState, 400)
  win.once('closed', () => {
    clearInterval(windowBackgroundPoll)
    if (mainWindow === win) {
      mainWindow = null
    }
  })

  // 注册生产环境调试快捷键 Ctrl+S+F11
  let isSPressed = false
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.code === 'KeyS') {
      isSPressed = input.type === 'keyDown'
    }
    if (input.key === 'F12' && input.type === 'keyDown' && input.control && isSPressed) {
      event.preventDefault()
      if (mainWindow?.webContents.isDevToolsOpened()) {
        mainWindow?.webContents.closeDevTools()
      } else {
        mainWindow?.webContents.openDevTools()
      }
    }
    // F11 切换原生全屏
    if (input.key === 'F11' && input.type === 'keyDown') {
      event.preventDefault()
      if (!input.isAutoRepeat) toggleAppFullScreen(mainWindow)
    }
    // ESC 退出原生全屏
    if (
      input.key === 'Escape' &&
      input.type === 'keyDown' &&
      mainWindow &&
      isAppFullScreen(mainWindow)
    ) {
      event.preventDefault()
      setAppFullScreen(mainWindow, false)
    }
  })
  mainWindow.on('blur', () => {
    isSPressed = false
  })

  // ⚠️ 关键修改 2: 监听 'moved' 事件，动态更新最大尺寸
  mainWindow.on('moved', () => {
    if (!mainWindow || isAppFullScreen(mainWindow)) return
    // 当窗口移动时，确保最大尺寸限制随屏幕变化
    updateWindowMaxLimits(mainWindow)

    if (mainWindow && !mainWindow.isMaximized() && !isAppFullScreen(mainWindow)) {
      const bounds = mainWindow.getBounds()
      configManager.saveWindowBounds(bounds)
    }
  })

  // ⚠️ 关键修改 3: 窗口创建后立即应用一次最大尺寸限制
  updateWindowMaxLimits(mainWindow)

  mainWindow.on('resized', () => {
    if (!mainWindow || isAppFullScreen(mainWindow)) return
    updateWindowMaxLimits(mainWindow)
    if (mainWindow && !mainWindow.isMaximized() && !isAppFullScreen(mainWindow)) {
      const bounds = mainWindow.getBounds()

      // 获取当前屏幕尺寸 (已在文件顶部导入 screen，无需 require)
      const currentDisplay = screen.getDisplayMatching(bounds)
      // 使用 workAreaSize 避免窗口超出任务栏/Dock
      const { width: screenWidth, height: screenHeight } = currentDisplay.workAreaSize

      // 确保窗口不超过屏幕工作区域尺寸
      let needResize = false
      const newBounds = { ...bounds }

      if (bounds.width > screenWidth) {
        newBounds.width = screenWidth
        needResize = true
      }

      if (bounds.height > screenHeight) {
        newBounds.height = screenHeight
        needResize = true
      }

      // 如果需要调整大小，应用新的尺寸
      if (needResize) {
        mainWindow.setBounds(newBounds)
      }

      configManager.saveWindowBounds(newBounds)
    }
  })

  mainWindow.on('ready-to-show', () => {
    win.show()
    pluginService.markAppReady('window')
    // Windows 任务栏缩略图工具栏 —— 必须在窗口可见后调用 setThumbarButtons 才生效
    // (Electron 文档: thumbar buttons only visible while the window is showing)
    // 非 win32 内部 no-op
    try {
      thumbarService.init(mainWindow!)
    } catch (e) {
      console.warn('[thumbar] init failed:', e)
    }
  })

  // IPC：window-toggle-fullscreen 通过 events/index.ts 转发到这里
  ipcMain.removeAllListeners('app-toggle-fullscreen-internal')
  ipcMain.on('app-toggle-fullscreen-internal', () => {
    toggleAppFullScreen(mainWindow)
  })

  // 新挂载的组件主动读取状态，避免错过已经发生的全屏事件。
  ipcMain.removeAllListeners('window:request-fullscreen-state')
  ipcMain.on('window:request-fullscreen-state', (event) => {
    event.reply(
      'app-fullscreen-changed',
      mainWindow && !mainWindow.isDestroyed() ? isAppFullScreen(mainWindow) : false
    )
  })

  // IPC：全屏期间点击最大化按钮先恢复窗口模式
  ipcMain.removeAllListeners('app-maximize-internal')
  ipcMain.on('app-maximize-internal', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (isAppFullScreen(mainWindow)) {
      setAppFullScreen(mainWindow, false)
      return
    }
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })

  // 拦截外部网页导航请求（Logto 认证、分享链接、博客等），统一使用系统浏览器打开，避免主窗口被覆盖
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devRendererUrl = process.env['ELECTRON_RENDERER_URL']
    if (devRendererUrl && url.startsWith(devRendererUrl)) return
    if (url.startsWith('http://') || url.startsWith('https://')) {
      event.preventDefault()
      void shell.openExternal(url)
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url).then()
    return { action: 'deny' }
  })

  InitEventServices(mainWindow)
  initPluginNotice(mainWindow)
  // 背景节流保持 Chromium 默认行为（webPreferences 中未禁用）：窗口后台时自动停帧；
  // 渲染层的组件级降载依赖 app-window-background 广播，与此独立。

  // 渲染层首拉窗口后台状态（事件推送之外的一次性查询兜底）
  ipcMain.removeHandler('app:get-window-background')
  ipcMain.handle('app:get-window-background', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false
    return !mainWindow.isVisible() || mainWindow.isMinimized()
  })

  // [诊断] 渲染层回声：验证窗口后台信号是否送达渲染层（排查托盘降载用，定位后可移除）
  ipcMain.removeAllListeners('app-window-background-ack')
  ipcMain.on('app-window-background-ack', (_event, payload) => {
    console.log('[window-bg-ack]', JSON.stringify(payload))
  })

  // === 窗口标题 / 任务栏-Dock 进度条 IPC ===
  // 启动时 BrowserWindow 默认 title 来自 index.html 的 <title> 或 productName,
  // 渲染端会在启动后立即推送一次"软件名"作为兜底,有歌时切换为"歌名 - 歌手"。
  // 注意:setProgress 接受 -1 清除 / [0,1] 显示 / paused 显示暂停色(Windows 黄)。
  ipcMain.removeAllListeners('app:set-title')
  ipcMain.on('app:set-title', (_event, title: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    try {
      mainWindow.setTitle(typeof title === 'string' && title ? title : '澜音 Ceru Music')
    } catch (e) {
      console.warn('[app:set-title] failed:', e)
    }
  })
  ipcMain.removeAllListeners('app:set-progress')
  ipcMain.on(
    'app:set-progress',
    (_event, progress: number, options: { paused?: boolean } | null) => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      try {
        // Electron: progress < 0 清除;[0,1] 显示;options.mode='paused' 暂停色
        if (typeof progress !== 'number' || progress < 0) {
          mainWindow.setProgressBar(-1)
          return
        }
        const clamped = Math.max(0, Math.min(1, progress))
        if (options && options.paused) {
          mainWindow.setProgressBar(clamped, { mode: 'paused' })
        } else {
          mainWindow.setProgressBar(clamped)
        }
      } catch (e) {
        console.warn('[app:set-progress] failed:', e)
      }
    }
  )

  // 系统媒体控件原生集成（SMTC / MPRIS / NowPlayingInfoCenter）必须在渲染进程
  // 加载前初始化：渲染端挂载即会探测 `emi:is-available`，晚于页面加载会命中
  // “No handler registered” 启动竞态（#147）。初始化失败时内部自动降级。
  try {
    void nativeMediaService.init(win)
  } catch (e) {
    console.warn('[emi] init failed:', e)
  }

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']).then()
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html')).then()
  }
}

import { registerAutoUpdateEvents, initAutoUpdateForWindow } from './events/autoUpdate'
import { cleanupDownloadedInstallers } from './autoUpdate'

// 注册自动更新事件 - 尽早注册以避免时序问题
registerAutoUpdateEvents()

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
protocol.registerSchemesAsPrivileged([
  { scheme: 'ceru-plugin', privileges: { standard: true, secure: true } },
  { scheme: 'ceru-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'ceru-local', privileges: { standard: true, secure: true, stream: true } },
  { scheme: 'ceru-cover', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
])
app.whenReady().then(async () => {
  const rendererUrl = is.dev && process.env.ELECTRON_RENDERER_URL
  const rendererOrigin = rendererUrl ? new URL(rendererUrl).origin : undefined
  protocol.handle('ceru-media', request => pluginMedia.handle(request, rendererOrigin))
  app.once('will-quit', () => pluginMedia.dispose())
  protocol.handle('ceru-local', openLocalMedia)
  protocol.handle('ceru-plugin', readSurfaceDocument)
  protocol.handle('ceru-cover', createCoverHandler(url => musicCacheService.resolveCoverUrl(url), is.dev ? process.env.ELECTRON_RENDERER_URL : undefined))
  // 尽早挂上跨域放宽 —— 首屏的通知卡片 / 插件 iframe 就要用(详见 services/iframeEmbed)
  allowCrossOriginEmbeds()
  // 网络代理:在任何网络请求之前应用(未配置过时默认直连,不走系统代理)
  registerProxyAuthentication()
  try {
    await initNetworkProxyConfig()
  } catch (error) {
    console.warn('[network] 初始化网络代理失败:', error)
  }
  // “信任系统证书”（默认关闭）：开启后 Node 侧 TLS 信任系统证书库，
  // 用于兼容 Reqable / Charles 等抓包代理的 HTTPS 解密。对所有新建连接生效。
  try {
    if (configManager.get<boolean>(TRUST_SYSTEM_CA_KEY, false)) {
      applyTrustSystemCertificates(true)
    }
  } catch (error) {
    console.warn('[system-ca] 初始化系统证书信任失败:', error)
  }
  // 清理上次安装残留的安装包（仅限临时目录）
  try {
    await cleanupDownloadedInstallers()
  } catch {}
  // Set app user model id for windows - 确保与 electron-builder.yml 中的 appId 一致
  // dev 模式用单独 AUMID，避免 electron.exe 被注册为 com.cerumusic.app 污染
  // Windows Toast / SMTC / 任务栏分组的缓存。详见对应排障记录。
  const AUMID = is.dev ? 'com.cerumusic.app.dev' : 'com.cerumusic.app'
  electronApp.setAppUserModelId(AUMID)

  // 在 Windows 上设置应用程序名称，帮助 SMTC 识别
  if (process.platform === 'win32') {
    app.setAppUserModelId(AUMID)
    // 设置应用程序名称
    app.setName('澜音')
    // SMTC 卡片的应用名来自 Shell 的应用清单（Get-StartApps），而进清单的前提
    // 是开始菜单里有匹配 AUMID 的快捷方式。dev 模式没有安装器建的快捷方式，
    // 所以这里主动补一个（打包版会因已存在而跳过）。
    registerWindowsAumid(AUMID)
  }

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // 拦截主窗口 Ctrl+W 和 Alt+F4，模拟点击关闭按钮行为（最小化到托盘或显示关闭对话框）
  app.on('browser-window-created', (_, window) => {
    window.webContents.on('before-input-event', (event, input) => {
      if (!isMainWindowWebContents(window.webContents)) return
      const isCtrlW = input.type === 'keyDown' && input.control && input.key.toLowerCase() === 'w'
      const isAltF4 = input.type === 'keyDown' && input.alt && input.key.toLowerCase() === 'f4'
      if (isCtrlW || isAltF4) {
        event.preventDefault()
        // 发送 window-close IPC，让渲染进程按正常关闭流程处理（显示对话框或最小化到托盘）
        window.webContents.send('window-close-requested')
      }
    })
  })

  const releaseLifecycle = bindSystemLifecycle(powerMonitor, nativeTheme, (name, ...args) => { void pluginService.publishLifecycle(name, ...args) })
  app.once('will-quit', releaseLifecycle)

  // Initialize plugins before starting download manager
  try {
    console.log('Initializing plugins...')
    await pluginService.initializePlugins()
    console.log('Plugins initialized.')
  } catch (error) {
    console.error('Failed to initialize plugins:', error)
  }

  createWindow()

  // 系统音频采集 - 媒体权限授权流程
  // 渲染端必须先调用 system-audio:prepare-capture 拿一次性令牌，否则 PermissionRequest 会被拒
  const mainSession = session.defaultSession
  mainSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (requestingOrigin.startsWith('ceru-plugin:')) return false
    if (permission === 'media') {
      if (!webContents || !isMainWindowWebContents(webContents)) {
        return false
      }
      return hasMediaPermissionGrant(webContents.id)
    }
    return true
  })
  mainSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (details.requestingUrl.startsWith('ceru-plugin:')) return callback(false)
    if (permission === 'media') {
      if (!webContents || !isMainWindowWebContents(webContents)) {
        callback(false)
        return
      }
      callback(consumeMediaPermissionGrant(webContents.id))
      return
    }
    callback(true)
  })

  // Plugins may declare headers for an exact, short-lived media URL. The values
  // stay in the main process and are never exposed to the renderer. Images use
  // no referrer by default so CDNs do not reject the application's page origin.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*/*'] },
    (details, callback) => {
      callback({
        requestHeaders: applyPlaybackRequestHeaders(
          details.url,
          details.requestHeaders,
          details.resourceType
        )
      })
    }
  )

  setupDownloadManager()
  downloadManager.start()

  // 注册插件限流处理器：插件调用 stopRequests 时暂停所有下载并通知渲染进程
  pluginService.setThrottleHandler((pluginId, reason, duration) => {
    downloadManager.pauseAllTasks()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('plugin-throttle', { pluginId, reason, duration })
    }
  })

  // 注册插件禁用处理器：插件因崩溃次数过多被永久禁用时通知渲染进程
  pluginService.setDisabledHandler((pluginId, reason) => {
    void pluginService.setPluginEnabled(pluginId, false).catch((error) => {
      console.warn(`保存插件 ${pluginId} 的停用状态失败:`, error)
    })
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('plugin-disabled', { pluginId, reason })
    }
  })

  // 应用退出前静默 UI 变更广播并销毁所有插件 worker，避免退出期间触发冗余渲染端 IPC 竞态
  app.on('before-quit', () => setPluginUISuppressed(true))
  app.on('before-quit', createQuitGate(signal => pluginService.beforeQuit(signal), () => app.quit()))
  app.once('will-quit', () => {
    pluginService.disposeAll().catch(() => {})
    // 把防抖中的缓存命中计数立即落盘，避免重启后淘汰依据丢失
    musicCacheService.flushCacheIndex().catch(() => {})
  })

  // 仅在主进程初始化一次托盘
  setupTray()

  ipcMain.on('startPing', () => {
    if (ping) clearInterval(ping)
    console.log('start-----开始')
    startPing()
  })
  ipcMain.on('stopPing', () => {
    clearInterval(ping)
  })
  // 初始化自动更新器 桌面歌词
  if (mainWindow) {
    initAutoUpdateForWindow(mainWindow)
    lyricWindow.create()
    initLyricIpc(mainWindow)
    handleExternalArguments(process.argv.slice(process.defaultApp ? 2 : 1))
    mainWindow.webContents.on('did-finish-load', () => {
      // 页面加载完成后分发并清空队列
      pendingPlaylistFiles.forEach((p) => mainWindow!.webContents.send('open-playlist-file', p))
      pendingPlaylistFiles = []
    })
  }

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    showOrRecreateMainWindow(mainWindow, () => createWindow())
  })
})

// macOS 双击文件打开
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (/\.js$/i.test(filePath)) queueOpenPlugin(filePath)
  else queueOpenPlaylist(filePath)
})

// macOS Deep Link
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (accountOAuthCallbacks.accept(url)) return
  if (mainWindow && !mainWindow.isDestroyed()) {
    deepLinkRouter.match(mainWindow, url)
  } else bufferEarlyDeepLink(url)
})

// 读取文件内容供渲染层解析
ipcMain.handle('fs:read-file', async (_event, path: string) => {
  try {
    const buf = await fs.promises.readFile(path)
    return buf
  } catch (err: any) {
    return Promise.reject(err?.message || String(err))
  }
})

// 查询并清空待处理的打开文件队列
ipcMain.handle('get-pending-open-playlist-files', async () => {
  const list = [...pendingPlaylistFiles]
  pendingPlaylistFiles = []
  return list
})

ipcMain.handle('deeplink:pending', () => getPendingDeepLinks())
ipcMain.handle('deeplink:ack', (_event, sequence: number) => {
  if (Number.isSafeInteger(sequence)) acknowledgeDeepLink(sequence)
})

/* 主进程剪贴板读取 —— 比 renderer 的 navigator.clipboard.readText() 更可靠:
 *  - 无需窗口焦点 / 用户手势
 *  - 不受 Permissions Policy / 浏览器异步权限提示影响
 *  - Electron 44 的 clipboard 模块异步读取系统剪贴板 */
ipcMain.handle('clipboard:read-text', async () => {
  try {
    return (await clipboard.readText()) || ''
  } catch (e) {
    console.warn('clipboard:read-text failed', e)
    return ''
  }
})

/* 系统通知 —— 面向渲染端的最小通道(目前用于全局快捷键触发的操作反馈)。
 * 只在窗口不聚焦时才有意义,但这里不替调用方判断:由渲染端决定是否发。
 * 返回 false 表示当前平台不支持系统通知,调用方可据此回退。 */
ipcMain.handle('system-notification:show', (_event, title: unknown, body: unknown) => {
  if (typeof title !== 'string' || !title.trim() || title.length > 120) return false
  if (typeof body !== 'string' || body.length > 512) return false
  if (!Notification.isSupported()) return false
  try {
    new Notification({ title, body, silent: false }).show()
    return true
  } catch (e) {
    console.warn('system-notification:show failed', e)
    return false
  }
})

/* 打开日志目录 —— 路径由主进程决定(app.getPath('logs')),renderer 不拼路径。
 * 目录不存在时先创建,避免用户看到"文件不存在"的系统报错。 */
ipcMain.handle('app:open-logs-directory', async () => {
  try {
    const dir = app.getPath('logs')
    await fs.promises.mkdir(dir, { recursive: true })
    const error = await shell.openPath(dir)
    return error ? { success: false, message: error } : { success: true, path: dir }
  } catch (e: any) {
    console.warn('app:open-logs-directory failed', e)
    return { success: false, message: e?.message || String(e) }
  }
})

// 系统音频采集 - 标记一次显式授权的采集会话
ipcMain.handle('system-audio:prepare-capture', async (event) => {
  if (!isMainWindowWebContents(event.sender)) {
    return false
  }
  authorizeMediaCaptureForWebContents(event.sender.id)
  return true
})

// 系统音频采集 - 获取屏幕源ID
ipcMain.handle('system-audio:get-default-source-id', async (event) => {
  if (!isMainWindowWebContents(event.sender) || !consumeScreenSourceLookupGrant(event.sender.id)) {
    return ''
  }
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'] })
    return (sources && sources[0] && sources[0].id) || ''
  } catch (e) {
    console.error('Failed to get screen sources:', e)
    return ''
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.

let ping: NodeJS.Timeout
function startPing() {
  // 已迁移到 Howler，不再使用 DOM <audio> 轮询。
  // 如需主进程感知播放结束，请在渲染进程通过 IPC 主动通知。
  if (ping) {
    clearInterval(ping)
  }
  ping = setInterval(() => {
    // 保留占位，避免调用方报错；不再做任何轮询。
    // 可在此处监听自定义 IPC 事件以扩展行为。
    clearInterval(ping)
  }, 1000)
}
