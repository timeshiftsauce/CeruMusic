import { BrowserWindow, screen } from 'electron'
import { createWindow } from './index'
import { visibleLyricBounds } from './lyricBounds'
import { configManager } from '../services/ConfigManager'
import { join } from 'path'
import { lyricConfig } from '@common/types/config'
import { is } from '@electron-toolkit/utils'
import { bindDesktopLyricUI } from '../services/plugin/uiBridge'
import { DesktopLyricSessions } from '../services/plugin/desktopLyricSessions'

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

// 与渲染端 fontSizeToHeight 互为逆函数，保证 height↔fontSize 双向同步
const HEIGHT_MIN = 140
const HEIGHT_MAX = 360
const FONT_MIN = 20
const FONT_MAX = 96

const heightToFontSize = (height: number): number => {
  const ratio = (height - HEIGHT_MIN) / (HEIGHT_MAX - HEIGHT_MIN)
  return Math.round(FONT_MIN + Math.min(Math.max(ratio, 0), 1) * (FONT_MAX - FONT_MIN))
}

class LyricWindow {
  private win: BrowserWindow | null = null
  constructor() {}
  /**
   * 主窗口事件
   * @returns void
   */
  private event(): void {
    if (!this.win) return
    // 歌词窗口缩放
    this.win?.on('resized', () => {
      const bounds = this.win?.getBounds()
      if (bounds) {
        const { width, height } = bounds
        lyricStore.set({ width, height, fontSize: heightToFontSize(height) })
      }
    })
    this.win?.on('closed', () => {
      this.win = null
    })
  }
  /**
   * 创建主窗口
   * @returns BrowserWindow | null
   */
  create(): BrowserWindow | null {
    const stored = lyricStore.get()
    const bounds = this.visibleBounds({
      x: stored.x ?? NaN,
      y: stored.y ?? NaN,
      width: stored.width ?? 800,
      height: stored.height ?? 180
    })
    if (Object.entries(bounds).some(([key, value]) => stored[key as keyof typeof bounds] !== value)) {
      lyricStore.set(bounds)
    }
    this.win = createWindow({
      ...bounds,
      minWidth: 440,
      minHeight: 120,
      maxWidth: 1600,
      maxHeight: 300,
      show: false,
      center: false,
      transparent: true,
      hasShadow: false,
      backgroundColor: 'rgba(0, 0, 0, 0)',
      alwaysOnTop: true,
      resizable: true,
      movable: true,
      // 不在任务栏显示
      skipTaskbar: true,
      // 窗口不能最小化
      minimizable: false,
      // 窗口不能最大化
      maximizable: false,
      // 窗口不能进入全屏状态
      fullscreenable: false
    })
    if (!this.win) return null
    bindDesktopLyricUI(this.win, new DesktopLyricSessions(async session => {
      const { default: plugins } = await import('../services/plugin')
      await plugins.getPluginById(session.pluginId)?.closeDrawer(session.surfaceId, session.sessionId)
    }))
    // 禁用背景节流，防止后台时歌词更新延迟
    this.win.webContents.setBackgroundThrottling(false)
    // 加载地址（开发环境用项目根目录，生产用打包后的相对路径）
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      this.win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/#/desktop-lyric`)
    } else {
      this.win.loadFile(join(__dirname, '../renderer/index.html'), { hash: '/desktop-lyric' })
    }
    // 窗口事件
    this.event()
    return this.win
  }

  private visibleBounds(bounds: Electron.Rectangle) {
    return visibleLyricBounds(bounds, screen.getAllDisplays().map(display => display.workArea), screen.getPrimaryDisplay().workArea)
  }

  show(): void {
    if (!this.win || this.win.isDestroyed()) return
    const current = this.win.getBounds()
    const bounds = this.visibleBounds(current)
    if (bounds.x !== current.x || bounds.y !== current.y) {
      this.win.setBounds(bounds)
      lyricStore.set(bounds)
    }
    this.win.show()
  }

  getWin(): BrowserWindow | null {
    return this.win
  }
}

export default new LyricWindow()
