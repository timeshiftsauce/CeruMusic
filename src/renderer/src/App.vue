<template>
  <Provider v-if="!isAuxiliaryWindow">
    <GlobalBackground />
    <PluginHostBridge />
    <div v-show="false" inert aria-hidden="true"><PluginSlot name="host.resident" /></div>
    <PluginDropOverlay />
    <NotificationCenter />

    <router-view v-slot="{ Component }">
      <Transition
        :enter-active-class="`animate__animated animate__fadeIn  pagesApp`"
        :leave-active-class="`animate__animated animate__fadeOut pagesApp`"
      >
        <KeepAlive include="HomeRoot"><component :is="Component" /></KeepAlive>
      </Transition>
    </router-view>

    <PluginPageCache />

    <!-- 一起听 Toast —— 全屏播放器未展开时新聊天走这里(节流) -->
    <LtChatToast />

    <!-- Apple × shadcn-vue 一体化应用更新与镜像测速弹窗 -->
    <AppUpdateDialog />

    <!-- AI 助手升级为「小酱」的新特性互动引导弹窗 -->
    <XiaojiangUpgradeDialog />

    <!-- 小鱼干钱包与全局充值成功庆祝遮罩（Duolingo 级编舞 + Canvas 粒子） -->
    <FishWalletModal />
    <FishRechargeSuccessOverlay />
  </Provider>
  <router-view v-else />
  <GlobalContextMenu v-if="!isAuxiliaryWindow" />
  <AppSonner v-if="!isAuxiliaryWindow" />
</template>

<script setup lang="ts">
import { desktopBridge } from '@renderer/services/desktopBridge'
import NotificationCenter from '@renderer/components/notifications/NotificationCenter.vue'
import AppSonner from '@renderer/components/ui/sonner/Sonner.vue'
import AppUpdateDialog from '@renderer/components/Update/AppUpdateDialog.vue'
import XiaojiangUpgradeDialog from '@renderer/components/AI/XiaojiangUpgradeDialog.vue'
import FishWalletModal from '@renderer/components/fish/FishWalletModal.vue'
import FishRechargeSuccessOverlay from '@renderer/components/fish/FishRechargeSuccessOverlay.vue'
import {
  openXiaojiangUpgradeGuide,
  shouldAutoShowXiaojiangUpgrade
} from '@renderer/services/xiaojiangOnboarding'
import { runWindowClose } from '@renderer/plugin/operations'
import { installLinkEntries, openPublicLink } from '@renderer/plugin/systemOperations'
import { closeConfiguredWindow } from '@renderer/plugin/windowClose'
import { onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { coordinateMusicDataRepair, startupNeedsRepair } from '@renderer/services/musicDataRepair'
import {
  musicStartupReady,
  getMusicStorage,
  setMusicDataPersistence
} from '@renderer/services/musicDataPersistence'
import { useRoute, useRouter } from 'vue-router'
import { MessagePlugin } from '@renderer/plugin/notifications'
import shareAPI from '@renderer/api/share'
import PluginDropOverlay from '@renderer/components/PluginDropOverlay.vue'
import PluginHostBridge from '@renderer/components/PluginHostBridge.vue'
import { appEntryQueue } from '@renderer/services/entryQueue'
import { showListenTogetherInvite } from '@renderer/services/listenTogetherInvite'
import { showExternalPluginInstall } from '@renderer/services/externalPluginInstall'
import { LocalUserDetailStore } from '@renderer/store/LocalUserDetail'
import { addToPlaylistAndPlay } from '@renderer/utils/playlist/playlistManager'
import { startPluginMarketUpdateWatcher } from '@renderer/services/pluginMarketUpdates'
import type { QueuedDeepLink } from '@common/types/deepLink'

const route = useRoute()
const router = useRouter()
const isAuxiliaryWindow = /^#\/(?:desktop-lyric|recognition-worker)(?:\/|$)/.test(
  window.location.hash
)

// Welcome remains uninterrupted. The repair prompt belongs to the first main page.
let startupDecision: Promise<void> | undefined
watch(
  () => route.path,
  (path) => {
    if (isAuxiliaryWindow || (!path.startsWith('/home') && path !== '/settings')) return
    startupDecision ??= (async () => {
      // 播放恢复（含音频 URL / 封面 / 歌词预取）已在欢迎页完成。
      // 这里只处理「数据修复」这件必须在主界面做的事：
      // 大多数用户不需要修复，coordinateMusicDataRepair 会立即返回。
      const force = sessionStorage.getItem('ceru-open-music-repair') === '1'
      sessionStorage.removeItem('ceru-open-music-repair')

      // 只有真的会弹修复窗时，才等欢迎页退场动画结束，避免弹窗盖在转场上。
      if (force || startupNeedsRepair()) {
        await nextTick()
        await new Promise((resolve) => setTimeout(resolve, 600))
      }

      const repaired = await coordinateMusicDataRepair(force)

      if (repaired) {
        // 只有真的回滚/修复了数据，才需要用新数据覆盖已恢复的状态。
        setMusicDataPersistence(false)
        const store = LocalUserDetailStore()
        store.list = JSON.parse(getMusicStorage('songList') || '[]')
        store.userInfo = JSON.parse(getMusicStorage('userInfo') || '{}')
        const { useGlobalPlayStatusStore } = await import('@renderer/store/GlobalPlayStatus')
        useGlobalPlayStatusStore().reloadSnapshot()
        await nextTick()
        setMusicDataPersistence(true)
      }

      musicStartupReady.value = true
      updateQueueReady()
      if (shouldAutoShowXiaojiangUpgrade()) {
        void appEntryQueue.enqueue('onboarding:xiaojiang-upgrade', async () => {
          await new Promise((resolve) => setTimeout(resolve, 420))
          if (shouldAutoShowXiaojiangUpgrade()) {
            await openXiaojiangUpgradeGuide({ automatic: true })
          }
        })
      }
      stopMarketUpdateWatcher = startPluginMarketUpdateWatcher(router)
      // 幂等：欢迎页已初始化时这里会直接返回，不会重复安装。
      const { initPlayback } = await import('@renderer/utils/audio/globaPlayList')
      await initPlayback()
    })().catch((error) => {
      console.error('初始化播放器失败:', error)
      MessagePlugin.error('播放器初始化失败，请重新打开软件后重试')
    })
  },
  { immediate: true, flush: 'post' }
)

async function openSongShare(id: string) {
  console.log('[share] 处理分享 id:', id)
  MessagePlugin.info(`正在打开分享：${id}`)
  try {
    let detail: any
    if (id.startsWith('v2_')) {
      const descriptor = await desktopBridge.api.share.readDescriptor(id)
      const registry = await desktopBridge.api.plugins.contributions()
      const installed = registry.find((item) => item.descriptor.id === descriptor.track.pluginId)
      if (!installed && descriptor.track.scope !== 'provider') {
        MessagePlugin.warning('请先安装分享歌曲所需的插件：' + descriptor.track.pluginId)
        return
      }
      detail = {
        source: descriptor.track.providerId,
        song: {
          songmid: descriptor.track.id,
          name: descriptor.title,
          singer: descriptor.artists.join('、'),
          source: descriptor.track.providerId,
          pluginResource: descriptor.track,
          albumName: '',
          albumId: '',
          types: [],
          _types: {},
          lrc: null
        }
      }
    } else detail = await shareAPI.getById(id)
    if (!detail || !detail.song) {
      MessagePlugin.error('分享已失效或已过期')
      return
    }
    const song: any = {
      ...detail.song,
      source: (detail.song as any).source || detail.source
    }
    const { playSong } = await import('@renderer/utils/audio/globaPlayList')
    await addToPlaylistAndPlay(song, LocalUserDetailStore(), playSong)
  } catch (e: any) {
    console.error('打开分享失败', e)
    MessagePlugin.error('打开分享失败：' + (e?.response?.data?.message || e?.message || '未知错误'))
  }
}

async function openPlaylistShare(id: string) {
  console.log('[playlist-share] 处理歌单分享 id:', id)
  MessagePlugin.info(`正在打开歌单分享：${id}`)
  try {
    const detail = await shareAPI.getPlaylistById(id, 0)
    if (!detail?.playlist) {
      MessagePlugin.error('歌单分享不存在或已失效')
      return
    }
    await router.push({
      name: 'list',
      params: { id },
      query: {
        title: detail.playlist.name,
        author: detail.username || 'share',
        cover: detail.playlist.cover || '',
        total: String(detail.playlist.total || 0),
        source: 'share',
        type: 'playlist_share',
        description: detail.playlist.describe || '',
        cloudId: detail.playlist.id,
        meta: JSON.stringify({
          cloudId: detail.playlist.id,
          playlistShareId: detail.id,
          sourceShare: true,
          canPlay: detail.canPlay,
          playExpiresAt: detail.playExpiresAt,
          openInAppScheme: detail.openInAppScheme
        })
      }
    })
  } catch (e: any) {
    console.error('打开歌单分享失败', e)
    MessagePlugin.error(
      '打开歌单分享失败：' + (e?.response?.data?.message || e?.message || '未知错误')
    )
  }
}

let unsubDeepLinks: (() => void) | undefined
let cleanupLinkEntries: (() => void) | undefined
let unsubCloseRequest: (() => void) | null = null
let mounted = false
let inbox: Promise<void> = Promise.resolve()
const received = new Set<number>()
let inboxReady = false
let enteredHome = false
function updateQueueReady() {
  if (route.path.startsWith('/home/')) enteredHome = true
  const interactive = route.path.startsWith('/home/') || route.path.startsWith('/settings')
  appEntryQueue.setReady(
    mounted && inboxReady && enteredHome && interactive && musicStartupReady.value
  )
}
async function handleDeepLink(item: QueuedDeepLink) {
  try {
    if (item.kind === 'public-link') await openPublicLink(item.value,'deeplink')
    else if (item.kind === 'song-share') await openSongShare(item.value)
    else if (item.kind === 'playlist-share') await openPlaylistShare(item.value)
    else if (item.kind === 'listen-together') await showListenTogetherInvite('deeplink', item.value)
    else await showExternalPluginInstall(item.sequence)
  } finally {
    await desktopBridge.api.deepLinks.acknowledge(item.sequence)
  }
}
function syncDeepLinks() {
  inbox = inbox
    .catch(() => {})
    .then(async () => {
      const links = await desktopBridge.api.deepLinks.pending()
      if (!mounted) return
      for (const item of links.sort((a, b) => a.sequence - b.sequence)) {
        if (received.has(item.sequence)) continue
        received.add(item.sequence)
        void appEntryQueue.enqueue(`deeplink:${item.sequence}`, () => handleDeepLink(item))
      }
      inboxReady = true
      await nextTick()
      updateQueueReady()
    })
    .catch((error) => console.warn('读取外部链接队列失败:', error))
  return inbox
}
watch(
  () => route.path,
  () => {
    void nextTick().then(updateQueueReady)
  }
)

// 处理 Ctrl+W / Alt+F4 的关闭请求，模拟点击关闭按钮行为
const handleWindowCloseRequest = () => {
  void runWindowClose(closeWindow,'shortcut').catch(error=>console.warn('窗口关闭失败',error))
}
const closeWindow = closeConfiguredWindow

let languageObserver: MutationObserver | undefined
function reportEnvironment() {
  void desktopBridge.api.plugins.reportEnvironment(navigator.onLine, document.documentElement.lang)
    .catch(error => console.warn('[app] environment report failed', error))
}

let stopMarketUpdateWatcher: (() => void) | undefined
onMounted(async () => {
  if (isAuxiliaryWindow) return
  mounted = true
  cleanupLinkEntries=installLinkEntries()
  window.addEventListener('online', reportEnvironment)
  window.addEventListener('offline', reportEnvironment)
  languageObserver = new MutationObserver(reportEnvironment)
  languageObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  reportEnvironment()
  unsubDeepLinks = desktopBridge.api.deepLinks.onChanged(() => {
    void syncDeepLinks()
  })
  void syncDeepLinks()
  // 启动时把窗口标题置为软件名(若 PlayMusic 后续挂载且有歌,会立刻覆盖为"歌名 - 歌手")
  try {
    ;(desktopBridge as any).api?.app?.setTitle?.('澜音 Ceru Music')
    ;(desktopBridge as any).api?.app?.setProgress?.(-1)
  } catch (e) {
    console.warn('[app] init title/progress failed', e)
  }

  // 监听主进程发送的关闭请求（Ctrl+W / Alt+F4）
  if (desktopBridge.api?.windowClose?.onRequest) {
    unsubCloseRequest = desktopBridge.api.windowClose.onRequest(() => handleWindowCloseRequest())
  }
})

onBeforeUnmount(() => {
  if (isAuxiliaryWindow) return
  mounted = false
  cleanupLinkEntries?.()
  stopMarketUpdateWatcher?.()
  stopMarketUpdateWatcher = undefined
  window.removeEventListener('online', reportEnvironment)
  window.removeEventListener('offline', reportEnvironment)
  languageObserver?.disconnect()
  unsubDeepLinks?.()
  appEntryQueue.setReady(false)
  unsubCloseRequest?.()
  unsubCloseRequest = null
})
</script>
