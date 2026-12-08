import { BrowserWindow, ipcMain, screen } from 'electron'
import { isAbsolute, relative, resolve } from 'path'
import { lyricConfig } from '@common/types/config'
import { configManager } from '../services/ConfigManager'
import menuBarLyric from '../services/menuBarLyric'

import lyricWindow from '../windows/lyric-window'

const lyricStore = {
  get: () =>
    configManager.get<lyricConfig>('lyric', {
      fontSize: 30,
      mainColor: '#73BCFC',
      shadowColor: 'rgba(255, 255, 255, 0.5)',
      x: screen.getPrimaryDisplay().workAreaSize.width / 2 - 400,
      y: screen.getPrimaryDisplay().workAreaSize.height - 90,
      width: 800,
      height: 180,
      fontFamily: 'PingFangSC-Semibold',
      fontWeight: 600,
      position: 'center',
      alwaysShowPlayInfo: false,
      isLock: false,
      animation: true,
      showYrc: true,
      showTran: false,
      isDoubleLine: true,
      textBackgroundMask: false,
      backgroundMaskColor: 'rgba(0,0,0,0.2)',
      unplayedColor: 'rgba(255,255,255,0.5)',
      limitBounds: true
    }),
  set: (value: Partial<lyricConfig>) =>
    configManager.set<lyricConfig>('lyric', {
      ...lyricStore.get(),
      ...value
    })
}

let boundMainWin: BrowserWindow | null | undefined = null
let lyricLockState = false
let lyricOpenState = false

const getActiveLyricWin = () => lyricWindow.getWin()

const ensureActiveLyricWin = () => {
  const win = getActiveLyricWin()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    return win
  }
  return lyricWindow.create()
}

export function getDesktopLyricSnapshotFromMain() {
  const stored = lyricStore.get()
  const win = getActiveLyricWin()
  const bounds =
    win && !win.isDestroyed()
      ? win.getBounds()
      : {
          x: stored.x ?? 0,
          y: stored.y ?? 0,
          width: stored.width ?? 800,
          height: stored.height ?? 180
        }
  const screenWorkAreas = screen.getAllDisplays().map((d) => d.workArea)
  return {
    open: Boolean(lyricOpenState || stored.isOpen),
    locked: Boolean(lyricLockState || stored.isLock),
    bounds,
    screenWorkAreas,
    style: stored
  }
}

export function controlDesktopLyricFromMain(input: Record<string, any>): {
  changes: string[]
  open: boolean
  locked: boolean
  bounds: { x: number; y: number; width: number; height: number } | null
} {
  const changes: string[] = []
  const sendMain = (channel: string, ...args: any[]) => {
    if (boundMainWin && !boundMainWin.isDestroyed() && !boundMainWin.webContents.isDestroyed()) {
      boundMainWin.webContents.send(channel, ...args)
    }
  }
  const sendLyric = (win: BrowserWindow | null, channel: string, ...args: any[]) => {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, ...args)
    }
  }

  const setOpenInternal = (val: boolean) => {
    lyricOpenState = Boolean(val)
    lyricStore.set({ isOpen: lyricOpenState })
    sendMain('desktop-lyric-open-change', lyricOpenState)
    const win = lyricOpenState ? ensureActiveLyricWin() : getActiveLyricWin()
    if (win && !win.isDestroyed()) {
      if (lyricOpenState) {
        lyricWindow.show()
        win.setAlwaysOnTop(true, 'screen-saver')
      } else {
        win.hide()
      }
      sendLyric(win, 'desktop-lyric-open-change', lyricOpenState)
    }
    return win
  }

  // 1. Open / Close
  if (typeof input.desktopLyric === 'boolean') {
    setOpenInternal(input.desktopLyric)
    changes.push(input.desktopLyric ? '已开启桌面悬浮歌词窗' : '已关闭桌面悬浮歌词窗')
  }

  // 2. Lock / Unlock
  if (typeof input.desktopLyricLocked === 'boolean') {
    if (input.desktopLyricLocked && !lyricOpenState && input.desktopLyric !== false) {
      setOpenInternal(true)
      changes.push('已开启桌面悬浮歌词窗')
    }
    lyricLockState = Boolean(input.desktopLyricLocked)
    lyricStore.set({ isLock: lyricLockState })
    const win = getActiveLyricWin()
    if (win && !win.isDestroyed()) {
      if (lyricLockState) {
        win.setIgnoreMouseEvents(true, { forward: true })
      } else {
        win.setIgnoreMouseEvents(false)
      }
      sendLyric(win, 'toogleDesktopLyricLock', lyricLockState)
    }
    sendMain('toogleDesktopLyricLock', lyricLockState)
    changes.push(lyricLockState ? '已锁定桌面歌词（开启鼠标穿透）' : '已解锁桌面歌词')
  }

  // 3. Style options
  const hasStyle = [
    input.desktopLyricFontSize,
    input.desktopLyricColor,
    input.desktopLyricDoubleLine,
    input.desktopLyricShowYrc,
    input.desktopLyricShowTranslation,
    input.desktopLyricPosition,
    input.desktopLyricAnimation,
    input.desktopLyricAlwaysShowInfo,
    input.desktopLyricBackgroundMask,
    input.lyricFontFamily
  ].some((v) => v !== undefined)

  if (hasStyle) {
    const nextOpt: Record<string, any> = { ...lyricStore.get() }
    if (typeof input.desktopLyricFontSize === 'number') {
      nextOpt.fontSize = Math.max(12, Math.min(96, Math.round(input.desktopLyricFontSize)))
      changes.push(`桌面歌词字号 -> ${nextOpt.fontSize}px`)
    }
    if (typeof input.desktopLyricColor === 'string' && input.desktopLyricColor.trim()) {
      nextOpt.mainColor = input.desktopLyricColor.trim()
      changes.push(`桌面歌词主色 -> ${nextOpt.mainColor}`)
    }
    if (typeof input.desktopLyricDoubleLine === 'boolean') {
      nextOpt.isDoubleLine = input.desktopLyricDoubleLine
      changes.push(input.desktopLyricDoubleLine ? '桌面歌词切换双行显示' : '桌面歌词切换单行显示')
    }
    if (typeof input.desktopLyricShowYrc === 'boolean') {
      nextOpt.showYrc = input.desktopLyricShowYrc
      changes.push(input.desktopLyricShowYrc ? '开启桌面逐字歌词' : '关闭桌面逐字歌词')
    }
    if (typeof input.desktopLyricShowTranslation === 'boolean') {
      nextOpt.showTran = input.desktopLyricShowTranslation
      changes.push(input.desktopLyricShowTranslation ? '开启桌面歌词翻译' : '关闭桌面歌词翻译')
    }
    if (typeof input.desktopLyricPosition === 'string') {
      nextOpt.position = input.desktopLyricPosition
      changes.push(`桌面歌词文字对齐 -> ${input.desktopLyricPosition}`)
    }
    if (typeof input.desktopLyricAnimation === 'boolean') {
      nextOpt.animation = input.desktopLyricAnimation
      changes.push(input.desktopLyricAnimation ? '开启桌面歌词平滑动画' : '关闭桌面歌词平滑动画')
    }
    if (typeof input.desktopLyricAlwaysShowInfo === 'boolean') {
      nextOpt.alwaysShowPlayInfo = input.desktopLyricAlwaysShowInfo
      changes.push(input.desktopLyricAlwaysShowInfo ? '常驻显示桌面歌词歌名歌手' : '自动隐藏桌面歌词歌名')
    }
    if (typeof input.desktopLyricBackgroundMask === 'boolean') {
      nextOpt.textBackgroundMask = input.desktopLyricBackgroundMask
      changes.push(input.desktopLyricBackgroundMask ? '开启桌面歌词底色遮罩' : '关闭桌面歌词底色遮罩')
    }
    if (typeof input.lyricFontFamily === 'string' && input.lyricFontFamily.trim()) {
      nextOpt.fontFamily = input.lyricFontFamily.trim()
    }
    lyricStore.set(nextOpt)
    const win = getActiveLyricWin()
    sendLyric(win, 'desktop-lyric-option-change', nextOpt)
    if (typeof input.lyricFontFamily === 'string' && input.lyricFontFamily.trim()) {
      sendLyric(win, 'set-desktop-lyric-font', nextOpt.fontFamily)
    }
    sendMain('desktop-lyric-option-change', nextOpt)
  }

  // 4. Direct Main-Process Window Positioning & Resizing (Anchor or X/Y/Width/Height)
  const hasBounds = [
    input.desktopLyricScreenAnchor,
    input.desktopLyricX,
    input.desktopLyricY,
    input.desktopLyricWidth,
    input.desktopLyricHeight
  ].some((v) => v !== undefined)

  if (hasBounds) {
    let win = getActiveLyricWin()
    if ((!win || win.isDestroyed() || !lyricOpenState) && input.desktopLyric !== false) {
      win = setOpenInternal(true)
      changes.push('已开启桌面悬浮歌词窗')
    }
    const stored = lyricStore.get()
    const curBounds =
      win && !win.isDestroyed()
        ? win.getBounds()
        : {
            x: stored.x ?? 100,
            y: stored.y ?? 100,
            width: stored.width ?? 800,
            height: stored.height ?? 180
          }
    const workAreas = screen.getAllDisplays().map((d) => d.workArea)
    const fallbackArea = screen.getPrimaryDisplay().workArea
    const centerX = curBounds.x + curBounds.width / 2
    const centerY = curBounds.y + curBounds.height / 2
    const area =
      workAreas.find(
        (a) =>
          centerX >= a.x &&
          centerX <= a.x + a.width &&
          centerY >= a.y &&
          centerY <= a.y + a.height
      ) ||
      workAreas[0] ||
      fallbackArea

    const nextW =
      typeof input.desktopLyricWidth === 'number'
        ? Math.max(440, Math.min(1600, Math.round(input.desktopLyricWidth)))
        : curBounds.width
    const nextH =
      typeof input.desktopLyricHeight === 'number'
        ? Math.max(120, Math.min(300, Math.round(input.desktopLyricHeight)))
        : curBounds.height

    let nextX = curBounds.x
    let nextY = curBounds.y
    const margin = 24
    const anchor =
      typeof input.desktopLyricScreenAnchor === 'string' ? input.desktopLyricScreenAnchor : ''
    const anchorLabels: Record<string, string> = {
      'top-left': '屏幕左上角',
      'top-center': '屏幕顶部居中',
      'top-right': '屏幕右上角',
      center: '屏幕正中央',
      'bottom-left': '屏幕左下角',
      'bottom-center': '屏幕底部居中',
      'bottom-right': '屏幕右下角'
    }
    if (anchor && anchorLabels[anchor]) {
      if (anchor.endsWith('left')) nextX = area.x + margin
      else if (anchor.endsWith('right')) nextX = area.x + area.width - nextW - margin
      else nextX = Math.round(area.x + (area.width - nextW) / 2)

      if (anchor.startsWith('top')) nextY = area.y + margin
      else if (anchor.startsWith('bottom')) nextY = area.y + area.height - nextH - margin
      else nextY = Math.round(area.y + (area.height - nextH) / 2)

      changes.push(`桌面歌词窗口已移至${anchorLabels[anchor]}`)
    }
    if (typeof input.desktopLyricX === 'number') nextX = Math.round(input.desktopLyricX)
    if (typeof input.desktopLyricY === 'number') nextY = Math.round(input.desktopLyricY)
    if (!anchor && (typeof input.desktopLyricX === 'number' || typeof input.desktopLyricY === 'number')) {
      changes.push(`桌面歌词坐标 -> (${nextX}, ${nextY})`)
    }
    if (typeof input.desktopLyricWidth === 'number' || typeof input.desktopLyricHeight === 'number') {
      changes.push(`桌面歌词尺寸 -> ${nextW}×${nextH}`)
    }

    const finalBounds = { x: nextX, y: nextY, width: nextW, height: nextH }
    lyricStore.set(finalBounds)
    if (win && !win.isDestroyed()) {
      win.setBounds(finalBounds)
      win.setAlwaysOnTop(true, 'screen-saver')
      sendLyric(win, 'desktop-lyric-bounds-sync', finalBounds)
    }
  }

  const finalWin = getActiveLyricWin()
  return {
    changes,
    open: lyricOpenState,
    locked: lyricLockState,
    bounds: finalWin && !finalWin.isDestroyed() ? finalWin.getBounds() : null
  }
}

/**
 * 歌词相关 IPC
 */
const initLyricIpc = (mainWin?: BrowserWindow | null): void => {
  boundMainWin = mainWin
  lyricLockState = !!lyricStore.get().isLock
  lyricOpenState = !!lyricStore.get().isOpen
  let lyricWin = lyricWindow.getWin()
  const getLyricWin = () => {
    lyricWin = lyricWindow.getWin()
    return lyricWin
  }
  const ensureLyricWin = () => {
    lyricWin = getLyricWin()
    if (lyricWin && !lyricWin.isDestroyed() && !lyricWin.webContents.isDestroyed()) {
      return lyricWin
    }
    lyricWin = lyricWindow.create()
    return lyricWin
  }

  // 切换桌面歌词
  ipcMain.on('change-desktop-lyric', (_event, val: boolean) => {
    lyricStore.set({ isOpen: !!val })
    lyricOpenState = !!val
    mainWin?.webContents.send('desktop-lyric-open-change', !!val)

    const lyricWin = val ? ensureLyricWin() : getLyricWin()
    if (!lyricWin || lyricWin.isDestroyed() || lyricWin.webContents.isDestroyed()) return

    if (val) {
      lyricWindow.show()
      lyricWin.setAlwaysOnTop(true, 'screen-saver')
    } else {
      lyricWin.hide()
    }
    lyricWin.webContents.send('desktop-lyric-open-change', !!val)
  })
  ipcMain.on('win-show', () => {
    mainWin?.show()
  })
  // macOS 状态栏歌词开关同步
  ipcMain.on('set-mac-status-bar-lyric-enabled', (_event, enabled: boolean) => {
    menuBarLyric.setEnabled(enabled)
  })
  // 音乐名称更改
  ipcMain.on('play-song-change', (_, title) => {
    if (!title) return
    menuBarLyric.setSong(title)
    const lyricWin = getLyricWin()
    if (!lyricWin || lyricWin.isDestroyed() || lyricWin.webContents.isDestroyed()) return

    lyricWin.webContents.send('play-song-change', title)
  })

  // 音乐歌词更改
  ipcMain.on('play-lyric-change', (_, lyricData) => {
    if (!lyricData) return
    menuBarLyric.setLyrics(lyricData)
    const lyricWin = getLyricWin()
    if (!lyricWin || lyricWin.isDestroyed() || lyricWin.webContents.isDestroyed()) return

    lyricWin.webContents.send('play-lyric-change', lyricData)
  })

  // 当前行索引变化（用于立即高亮切换）
  ipcMain.on('play-lyric-index', (_, index: number) => {
    if (index === undefined || index === null) return
    menuBarLyric.setIndex(index)
    const lyricWin = getLyricWin()
    if (!lyricWin || lyricWin.isDestroyed() || lyricWin.webContents.isDestroyed()) return

    lyricWin.webContents.send('play-lyric-index', index)
  })

  // 当前行进度（用于控制 30% 时机的延迟替换）
  ipcMain.on('play-lyric-progress', (_, payload: { index: number; progress: number }) => {
    const lyricWin = getLyricWin()
    if (!payload || !lyricWin || lyricWin.isDestroyed() || lyricWin.webContents.isDestroyed()) {
      return
    }
    lyricWin.webContents.send('play-lyric-progress', payload)
  })

  // 播放状态更改（播放/暂停）
  ipcMain.on('play-status-change', (_, status: boolean) => {
    menuBarLyric.setPlayStatus(status)
    const lyricWin = getLyricWin()
    if (!lyricWin || lyricWin.isDestroyed() || lyricWin.webContents.isDestroyed()) return
    lyricWin.webContents.send('play-status-change', status)
  })

  // 获取窗口位置
  ipcMain.handle('get-window-bounds', () => {
    return getLyricWin()?.getBounds()
  })
  // 同步获取窗口位置（回退）
  ipcMain.on('get-window-bounds-sync', (event) => {
    event.returnValue = getLyricWin()?.getBounds()
  })

  // 获取屏幕尺寸
  ipcMain.handle('get-screen-size', () => {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize
    return { width, height }
  })
  // 同步获取屏幕尺寸（回退）
  ipcMain.on('get-screen-size-sync', (event) => {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize
    event.returnValue = { width, height }
  })
  // 获取所有屏幕工作区
  ipcMain.handle('get-all-work-area', () => {
    return screen.getAllDisplays().map((display) => display.workArea)
  })

  // 移动窗口
  ipcMain.on('move-window', (_, x, y, width, height) => {
    const lyricWin = getLyricWin()
    lyricWin?.setBounds({ x, y, width, height })
    // 保存配置
    lyricStore.set({ x, y, width, height })
    // 保持置顶
    lyricWin?.setAlwaysOnTop(true, 'screen-saver')
    if (lyricWin && !lyricWin.isDestroyed() && !lyricWin.webContents.isDestroyed()) {
      lyricWin.webContents.send('desktop-lyric-bounds-sync', { x, y, width, height })
    }
  })

  // 更新高度（保留当前 x, y 坐标，防止 setBounds 缺省重置回左上角）
  ipcMain.on('update-window-height', (_, height) => {
    const lyricWin = getLyricWin()
    if (!lyricWin) return
    const { x, y, width } = lyricWin.getBounds()
    lyricWin.setBounds({ x, y, width, height })
    lyricStore.set({ height })
  })

  // 获取配置
  ipcMain.handle('get-desktop-lyric-option', () => {
    return lyricStore.get()
  })
  // 同步获取配置（用于 invoke 不可用的回退）
  ipcMain.on('get-desktop-lyric-option-sync', (event) => {
    event.returnValue = lyricStore.get()
  })

  // 保存配置
  ipcMain.on('set-desktop-lyric-option', (_, option, callback: boolean = false) => {
    lyricStore.set(option)
    const lyricWin = getLyricWin()
    // 触发窗口更新
    if (callback && lyricWin && !lyricWin.isDestroyed() && !lyricWin.webContents.isDestroyed()) {
      lyricWin.webContents.send('desktop-lyric-option-change', option)
    }
    mainWin?.webContents.send('desktop-lyric-option-change', option)
  })

  // 接收字体设置并转发给歌词窗口
  ipcMain.on('set-desktop-lyric-font', (_, font: string) => {
    // Save font setting
    lyricStore.set({
      ...lyricStore.get(),
      fontFamily: font
    })

    const lyricWin = getLyricWin()
    if (lyricWin && !lyricWin.isDestroyed() && !lyricWin.webContents.isDestroyed()) {
      lyricWin.webContents.send('set-desktop-lyric-font', font)
    }
  })

  // 发送主程序事件
  ipcMain.on('send-main-event', (_, name, val) => {
    console.log('send-main-event', name, val)
    mainWin?.webContents.send(name, val)
  })

  // 关闭桌面歌词
  ipcMain.on('closeDesktopLyric', () => {
    const lyricWin = getLyricWin()
    lyricWin?.hide()
    lyricOpenState = false
    lyricStore.set({ isOpen: lyricOpenState })
    mainWin?.webContents.send('closeDesktopLyric')
  })

  // 锁定/解锁桌面歌词
  ipcMain.on('toogleDesktopLyricLock', (_, isLock: boolean) => {
    const lyricWin = getLyricWin()
    if (!lyricWin) return
    lyricLockState = !!isLock
    lyricStore.set({ isLock: lyricLockState })
    // 是否穿透
    if (lyricLockState) {
      lyricWin.setIgnoreMouseEvents(true, { forward: true })
    } else {
      lyricWin.setIgnoreMouseEvents(false)
    }
    // 广播到桌面歌词窗口与主窗口，保持两端状态一致
    lyricWin.webContents.send('toogleDesktopLyricLock', lyricLockState)
    mainWin?.webContents.send('toogleDesktopLyricLock', lyricLockState)
  })

  // 查询当前桌面歌词锁定状态
  ipcMain.handle('get-lyric-lock-state', () => lyricLockState)
  // 查询当前桌面歌词打开状态
  ipcMain.handle('get-lyric-open-state', () => lyricOpenState)

  // 桌面歌词窗口（渲染进程）声明准备就绪：如需启动时显示，等到此刻再显示
  ipcMain.on('lyric-window-ready', () => {
    try {
      const lyricWin = getLyricWin()
      if (lyricWin && !lyricWin.isDestroyed()) {
        if (lyricOpenState) {
          setTimeout(() => {
            lyricWindow.show()
            lyricWin.setAlwaysOnTop(true, 'screen-saver')
          }, 1000)
        }
        // 恢复锁定状态
        if (lyricLockState) {
          lyricWin.setIgnoreMouseEvents(true, { forward: true })
          lyricWin.webContents.send('toogleDesktopLyricLock', lyricLockState)
          mainWin?.webContents.send('toogleDesktopLyricLock', lyricLockState)
        }
      }
    } catch {}
    mainWin?.webContents.send('lyric-window-ready')
  })

  // 检查是否是子文件夹
  ipcMain.handle('check-if-subfolder', (_, localFilesPath: string[], selectedDir: string) => {
    const resolvedSelectedDir = resolve(selectedDir)
    const allPaths = localFilesPath.map((p) => resolve(p))
    return allPaths.some((existingPath) => {
      const relativePath = relative(existingPath, resolvedSelectedDir)
      return relativePath && !relativePath.startsWith('..') && !isAbsolute(relativePath)
    })
  })
}

export default initLyricIpc
