import { desktopBridge } from '@renderer/services/desktopBridge'
import { NotifyPlugin } from '@renderer/plugin/notifications'
import { reactive } from 'vue'

export interface DownloadProgress {
  percent: number
  transferred: number
  total: number
}

export interface UpdateInfo {
  url: string
  name: string
  notes: string
  pub_date: string
  supportsDifferential?: boolean
  mode?: 'differential' | 'full'
}

export interface ProbedMirrorNode {
  url: string
  ms: number | null
}

export type AppUpdateDialogScene =
  | 'available'
  | 'configure'
  | 'resume'
  | 'ready-file'
  | 'downloaded'

// 响应式的下载状态
export const downloadState = reactive({
  isDownloading: false,
  progress: {
    percent: 0,
    transferred: 0,
    total: 0
  } as DownloadProgress,
  updateInfo: null as UpdateInfo | null
})

// Apple × shadcn-vue 一体化软件更新与节点测速弹窗状态
export const appUpdateDialogState = reactive({
  visible: false,
  scene: 'available' as AppUpdateDialogScene,
  updateInfo: null as UpdateInfo | null,
  pausedTaskId: '' as string,
  probingMirrors: false,
  mirrors: [] as ProbedMirrorNode[],
  selectedMirrorIndex: 0,
  fastestMirrorIndex: -1,
  selectedMode: 'differential' as 'differential' | 'full'
})

let probeSeq = 0

function pickFastestMirrorIndex(list: ProbedMirrorNode[]): number {
  let bestIdx = -1
  let bestMs = Number.POSITIVE_INFINITY
  list.forEach((item, idx) => {
    if (item.ms != null && item.ms >= 0 && item.ms < bestMs) {
      bestMs = item.ms
      bestIdx = idx
    }
  })
  return bestIdx
}

export function closeAppUpdateDialog(): void {
  probeSeq++
  appUpdateDialogState.visible = false
  appUpdateDialogState.probingMirrors = false
}

export function returnToUpdateOverview(): void {
  appUpdateDialogState.scene = 'available'
}

export async function reprobeUpdateMirrors(): Promise<void> {
  const seq = ++probeSeq
  appUpdateDialogState.probingMirrors = true
  try {
    let ranked = (await desktopBridge.api.autoUpdater.probeMirrors()) || []
    if (seq !== probeSeq) return
    if (!ranked.length) ranked = [{ url: '', ms: null }]
    appUpdateDialogState.mirrors = ranked
    const fastestIdx = pickFastestMirrorIndex(ranked)
    appUpdateDialogState.fastestMirrorIndex = fastestIdx
    appUpdateDialogState.selectedMirrorIndex = fastestIdx >= 0 ? fastestIdx : 0
  } catch (e) {
    if (seq !== probeSeq) return
    console.warn('镜像测速失败:', e)
    if (!appUpdateDialogState.mirrors.length) {
      appUpdateDialogState.mirrors = [{ url: '', ms: null }]
      appUpdateDialogState.fastestMirrorIndex = -1
      appUpdateDialogState.selectedMirrorIndex = 0
    }
  } finally {
    if (seq === probeSeq) {
      appUpdateDialogState.probingMirrors = false
    }
  }
}

export function enterUpdateConfigureStep(): void {
  const info = appUpdateDialogState.updateInfo
  appUpdateDialogState.selectedMode = info?.supportsDifferential ? 'differential' : 'full'
  appUpdateDialogState.scene = 'configure'
  appUpdateDialogState.mirrors = []
  void reprobeUpdateMirrors()
}

export function confirmAppUpdateAction(): void {
  const scene = appUpdateDialogState.scene
  if (scene === 'resume') {
    const taskId = appUpdateDialogState.pausedTaskId
    closeAppUpdateDialog()
    if (taskId) {
      try {
        desktopBridge.api.download.resumeTask(taskId)
        NotifyPlugin.info({
          title: '已继续下载',
          content: '可在“下载管理”查看进度',
          duration: 2200
        })
      } catch (e) {
        console.warn('恢复更新下载任务失败:', e)
      }
    }
    return
  }

  if (scene === 'ready-file' || scene === 'downloaded') {
    closeAppUpdateDialog()
    void autoUpdateService.quitAndInstall()
    return
  }

  if (scene === 'configure') {
    const chosen = appUpdateDialogState.mirrors[appUpdateDialogState.selectedMirrorIndex]
    const mirror = chosen?.url || ''
    const mode = appUpdateDialogState.updateInfo?.supportsDifferential
      ? appUpdateDialogState.selectedMode
      : 'full'
    closeAppUpdateDialog()
    void autoUpdateService.downloadUpdate(mode, mirror)
  }
}

export class AutoUpdateService {
  private static instance: AutoUpdateService
  private isListening = false

  constructor() {
    this.startListening()
  }

  static getInstance(): AutoUpdateService {
    if (!AutoUpdateService.instance) {
      AutoUpdateService.instance = new AutoUpdateService()
    }
    return AutoUpdateService.instance
  }

  startListening() {
    if (this.isListening) return
    this.isListening = true

    desktopBridge.api.autoUpdater.onCheckingForUpdate(() => {
      this.showCheckingNotification()
    })

    desktopBridge.api.autoUpdater.onUpdateAvailable((_, updateInfo: UpdateInfo) => {
      void this.showUpdateAvailableDialog(updateInfo)
    })

    desktopBridge.api.autoUpdater.onUpdateNotAvailable(() => {
      this.showNoUpdateNotification()
    })

    desktopBridge.api.autoUpdater.onDownloadStarted((updateInfo: UpdateInfo) => {
      this.handleDownloadStarted(updateInfo)
    })

    desktopBridge.api.autoUpdater.onDownloadProgress((progress: DownloadProgress) => {
      this.showDownloadProgressNotification(progress)
    })

    desktopBridge.api.autoUpdater.onUpdateDownloaded(() => {
      this.showUpdateDownloadedDialog()
    })

    desktopBridge.api.autoUpdater.onError(
      (error: string | { code?: string; message: string; raw?: string }) => {
        this.showUpdateErrorNotification(error)
      }
    )

    desktopBridge.api.autoUpdater.onDifferentialFallback((info: { reason: string }) => {
      this.showDifferentialFallbackNotification(info?.reason)
    })
  }

  stopListening() {
    if (!this.isListening) return
    this.isListening = false
    desktopBridge.api.autoUpdater.removeAllListeners()
  }

  async checkForUpdates() {
    try {
      await desktopBridge.api.autoUpdater.checkForUpdates()
    } catch (error) {
      console.error('检查更新失败:', error)
      NotifyPlugin.error({
        title: '更新检查失败',
        content: '无法检查更新，请稍后重试',
        duration: 3000
      })
    }
  }

  async downloadUpdate(mode?: 'differential' | 'full', mirror = '') {
    try {
      await desktopBridge.api.autoUpdater.downloadUpdate(mode, mirror)
    } catch (error) {
      console.error('下载更新失败:', error)
      NotifyPlugin.error({
        title: '下载更新失败',
        content: '无法下载更新，请稍后重试',
        duration: 3000
      })
    }
  }

  async quitAndInstall() {
    try {
      await desktopBridge.api.autoUpdater.quitAndInstall()
    } catch (error) {
      console.error('安装更新失败:', error)
      NotifyPlugin.error({
        title: '安装更新失败',
        content: '无法安装更新，请稍后重试',
        duration: 3000
      })
    }
  }

  private showCheckingNotification() {
    return
  }

  private async showUpdateAvailableDialog(updateInfo: UpdateInfo) {
    downloadState.updateInfo = updateInfo
    appUpdateDialogState.updateInfo = updateInfo
    appUpdateDialogState.pausedTaskId = ''

    // 1. 先检测是否存在未完成的“应用更新”任务
    try {
      const tasks = await desktopBridge.api.download.getTasks()
      const updateTask = (tasks || []).find((t: any) => t?.songInfo?.source === 'update')

      if (updateTask) {
        if (['downloading', 'queued'].includes(updateTask.status)) {
          NotifyPlugin.info({
            title: '正在后台下载更新',
            content: '已在“下载管理”继续下载，完成后将提示安装',
            duration: 2500
          })
          return
        }

        if (updateTask.status === 'paused') {
          appUpdateDialogState.pausedTaskId = String(updateTask.id || '')
          appUpdateDialogState.scene = 'resume'
          appUpdateDialogState.visible = true
          return
        }
      }
    } catch {
      /* ignore */
    }

    // 2. 检测是否已下载完成，若已下载则提示安装
    try {
      const downloadedPath = await desktopBridge.api.autoUpdater.getDownloadedPath(updateInfo)
      if (downloadedPath) {
        appUpdateDialogState.scene = 'ready-file'
        appUpdateDialogState.visible = true
        return
      }
    } catch {
      /* ignore */
    }

    // 3. 展示 Apple 风格版本更新概览 Sheet
    appUpdateDialogState.scene = 'available'
    appUpdateDialogState.selectedMode = updateInfo.supportsDifferential ? 'differential' : 'full'
    appUpdateDialogState.visible = true
  }

  private showNoUpdateNotification() {
    NotifyPlugin.info({
      title: '已是最新版本',
      content: '当前已是最新版本，无需更新',
      closeBtn: true,
      duration: 1500
    })
  }

  private handleDownloadStarted(updateInfo: UpdateInfo) {
    downloadState.isDownloading = false
    downloadState.updateInfo = updateInfo
    downloadState.progress = { percent: 0, transferred: 0, total: 0 }
    const isDifferential = updateInfo.mode === 'differential'
    NotifyPlugin.info({
      title: '开始下载更新',
      content: isDifferential
        ? '正在以静默差分方式下载，完成后将提示安装'
        : '已加入下载管理，可在“下载管理”查看进度',
      duration: 3000
    })
  }

  private showDownloadProgressNotification(progress: DownloadProgress) {
    downloadState.progress = progress
  }

  private showUpdateDownloadedDialog() {
    downloadState.isDownloading = false
    downloadState.progress.percent = 100
    appUpdateDialogState.updateInfo = downloadState.updateInfo
    appUpdateDialogState.scene = 'downloaded'
    appUpdateDialogState.visible = true
  }

  private showUpdateErrorNotification(
    error: string | { code?: string; message?: string; raw?: string } | null | undefined
  ) {
    if (!error) {
      NotifyPlugin.error({
        title: '更新失败',
        content: '未知错误，请稍后重试',
        duration: 5000
      })
      return
    }

    if (typeof error === 'string') {
      NotifyPlugin.error({
        title: '更新失败',
        content: error,
        duration: 5000
      })
      return
    }

    const friendly = error.message || error.raw || '未知错误，请稍后重试'
    const lines = [friendly]
    if (error.code && friendly !== error.code) lines.push(`错误代码: ${error.code}`)
    NotifyPlugin.error({
      title: '更新失败',
      content: lines.join('\n'),
      duration: 6000
    })
  }

  private showDifferentialFallbackNotification(reason?: string) {
    NotifyPlugin.warning({
      title: '差分更新失败',
      content: `${reason || '差分下载失败'}，已自动切换到全量下载`,
      duration: 4000
    })
  }
}

export const autoUpdateService = AutoUpdateService.getInstance()
