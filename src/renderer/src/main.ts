import { desktopBridge } from '@renderer/services/desktopBridge'
// 基础样式
import './assets/base.css'
import 'animate.css'
// 引入iconfont图标样式
import './assets/icon_font/iconfont.css'
import './assets/icon_font/iconfont.js'
// vue

import App from './App.vue'
import { createApp, watch } from 'vue'
import LogtoClient, { LogtoConfig, UserScope } from '@logto/browser'
import config from './config'
const { endpoint, appId, resources } = config
import { Request } from '@renderer/utils/request'
// router
import router from './router'
import { useSettingsStore } from '@renderer/store/Settings'
import { useAppBackground } from './composables/useAppBackground'
// pinia
import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
const appConfig: LogtoConfig = {
  endpoint,
  appId,
  resources,
  scopes: [
    UserScope.Email,
    UserScope.Phone,
    UserScope.CustomData,
    UserScope.Identities,
    UserScope.Profile
  ]
}
const isAuxiliaryWindow = /^#\/(?:desktop-lyric|recognition-worker)(?:\/|$)/.test(location.hash)
if (!isAuxiliaryWindow) {
  const logtoClient = new LogtoClient(appConfig)
  Request.setLogtoClient(logtoClient)
  config.instance = logtoClient
}

// 尽早建立“窗口后台状态”订阅（最小化 / 隐藏到托盘 → 渲染层降载），
// 不依赖具体页面组件是否已挂载。
useAppBackground()

// 挂载
const app = createApp(App)
// pinia
const pinia = createPinia()
pinia.use(piniaPluginPersistedstate)
app.use(pinia)

// macOS 状态栏歌词：watch 设置变化并通知主进程
const settingsStore = useSettingsStore(pinia)
watch(
  () => settingsStore.settings.macStatusBarLyricEnabled,
  (enabled) => {
    ;(desktopBridge as any).electron?.ipcRenderer?.send?.('set-mac-status-bar-lyric-enabled', !!enabled)
  },
  { immediate: true }
)
// router
app.use(router)
// Read-only preflight; the in-app prompt waits until the welcome page has exited.
if (!/^#\/(?:desktop-lyric|recognition-worker)(?:\/|$)/.test(location.hash)) {
  const { inspectMusicDataAtStartup } = await import('./services/musicDataRepair')
  await inspectMusicDataAtStartup()
}
// app
app.mount('#app')
