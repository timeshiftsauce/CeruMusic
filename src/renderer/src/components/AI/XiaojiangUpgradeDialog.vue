<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import {
  ArrowRight,
  Compass,
  HardDrive,
  Heart,
  ListMusic,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Volume2,
  X
} from 'lucide-vue-next'
import { gsap } from 'gsap'
import { useAgentStore } from '@renderer/store/Agent'
import { useGlobalPlayStatusStore } from '@renderer/store/GlobalPlayStatus'
import {
  armXiaojiangReturnHint,
  closeXiaojiangUpgradeGuide,
  xiaojiangUpgradeDialogOpen
} from '@renderer/services/xiaojiangOnboarding'
import './ui/shadcn.scss'

interface FeatureChipItem {
  label: string
  prompt?: string
}

interface FeatureCardItem {
  id: string
  icon: typeof ListMusic
  color: string
  softBg: string
  title: string
  badge?: string
  description: string
  chips: FeatureChipItem[]
  actionLabel: string
  defaultPrompt: string
}

const router = useRouter()
const agentStore = useAgentStore()
const playStatus = useGlobalPlayStatusStore()

const cardsContainerRef = ref<HTMLElement | null>(null)
let gsapCtx: gsap.Context | null = null

const isMac =
  typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/i.test(navigator.platform || '')

const currentSongName = computed(() => {
  const s = playStatus.player.songInfo
  return s && s.songmid != null && s.name ? String(s.name) : ''
})

const primaryCtaLabel = computed(() => {
  if (agentStore.config.enabled === false) return '前往开启并体验小酱'
  return agentStore.isConfigured ? '立即唤醒小酱' : '连接模型并唤醒小酱'
})

const overviewBadges = [
  '50+ 原生软件控制工具',
  '零密钥联网检索与网页提曲',
  '全量设置自然语言代办',
  '音效 / 歌词 / DLNA / 本地库全控'
]

async function ensureStoreReady(): Promise<void> {
  if (!agentStore.configReady) {
    await agentStore.init(router)
  }
}

async function launchXiaojiang(prompt?: string): Promise<void> {
  const fromAutomaticGuide = closeXiaojiangUpgradeGuide(true)
  await ensureStoreReady()
  if (agentStore.config.enabled === false) {
    void router.push({ path: '/settings', query: { category: 'ai' } })
    return
  }
  if (prompt) agentStore.setComposerDraft(prompt)
  if (fromAutomaticGuide) armXiaojiangReturnHint()
  agentStore.openDrawer('chat', false)
}

function openXiaojiangSettings(section?: 'ai-skills-manage' | 'ai-tools-manage'): void {
  closeXiaojiangUpgradeGuide(true)
  void router.push({
    path: '/settings',
    query: section ? { category: 'ai', section } : { category: 'ai' }
  })
}

function handleDismissLater(): void {
  closeXiaojiangUpgradeGuide(false)
}

const featureCards = computed<FeatureCardItem[]>(() => [
  {
    id: 'software-control',
    icon: Compass,
    color: '#007aff',
    softBg: 'rgba(0, 122, 255, 0.12)',
    title: '软件全局控制与窗口导航',
    badge: '软件全控',
    description:
      '直接操控播控音量、循环模式与睡眠定时，一句话切换页面或全屏播放页、开启常亮防息屏、检查软件测速更新。',
    chips: [
      { label: '播控与睡眠定时', prompt: '小酱，帮我设置 30 分钟后睡眠暂停播放' },
      { label: '页面 / 全屏跳转', prompt: '小酱，帮我打开全屏播放界面' },
      { label: '常亮防息屏', prompt: '小酱，帮我开启屏幕常亮防息屏模式' },
      { label: '软件检查更新', prompt: '小酱，帮我检查一下澜音有没有新版本可以更新' }
    ],
    actionLabel: '试试操控',
    defaultPrompt: '小酱，帮我看看当前播放状态，并设置 30 分钟后睡眠暂停'
  },
  {
    id: 'settings-concierge',
    icon: Settings,
    color: '#5856d6',
    softBg: 'rgba(88, 86, 214, 0.13)',
    title: '全量软件设置调节与排障',
    badge: '免翻菜单',
    description:
      '不用在多层设置中翻找，一句话帮你改主题深浅色、自定义壁纸、默认音质与自动换源、全局快捷键或网络代理测速。',
    chips: [
      {
        label: '主题外观 / 壁纸',
        prompt: '小酱，帮我调整一下外观主题和播放器流动动态背景效果'
      },
      {
        label: '默认音质 / 自动换源',
        prompt: '小酱，帮我查看并配置默认优先播放高音质与自动换源策略'
      },
      { label: '全局快捷键改键', prompt: '小酱，帮我查看一下当前配置的全局快捷键列表' },
      { label: '网络代理与测速', prompt: '小酱，帮我检测一下当前的网络代理配置与连通状态' }
    ],
    actionLabel: '试试调设置',
    defaultPrompt: '小酱，帮我检查一下当前的默认播放音质、自动换源和外观动效设置'
  },
  {
    id: 'search-curation',
    icon: ListMusic,
    color: '#0a84ff',
    softBg: 'rgba(10, 132, 255, 0.12)',
    title: '多源搜歌、联网检索与网页提曲',
    badge: '零密钥联网',
    description:
      '跨音源并发搜歌与榜单浏览，内置免 Key 多引擎联网检索新番 OST、演唱会歌单或读取任意网页文章提取歌曲成单。',
    chips: [
      {
        label: '联网查新番 OST / 演出歌单',
        prompt: '小酱，联网帮我查一下最近热门新番的官方 OP/ED 曲目，并在澜音里找出来播放'
      },
      {
        label: '网页链接提取歌单',
        prompt: '小酱，我可以发给你一篇乐评或推荐网页链接，你帮我把里面提到的歌提出来播放吗？'
      },
      {
        label: '歌词赏析 / 热评',
        prompt: currentSongName.value
          ? `小酱，帮我看看《${currentSongName.value}》的歌词和精选评论`
          : '小酱，帮我读取当前正在播放歌曲的歌词与热门评论'
      },
      { label: '播放队列清洗重排', prompt: '小酱，帮我整理并去重一下当前的播放列表' }
    ],
    actionLabel: '试试选歌',
    defaultPrompt: currentSongName.value
      ? `小酱，按我现在听的《${currentSongName.value}》的风格，挑 12 首同频原唱好歌接续播放`
      : '小酱，帮我挑 12 首适合现在放松听的原唱好歌开始播放'
  },
  {
    id: 'audio-lyric-dlna',
    icon: Volume2,
    color: '#ff9500',
    softBg: 'rgba(255, 149, 0, 0.13)',
    title: '专业音效、桌面歌词与投屏',
    description:
      '自然语言调节 EQ 均衡器与 DSP 音效，开关校准桌面悬浮歌词字号配色与时间偏移，切换输出设备、DLNA 投屏或伴奏分离。',
    chips: [
      { label: 'EQ 均衡器 / DSP', prompt: '小酱，帮我调节适合流行人声的均衡器音效' },
      { label: '桌面歌词与轴校准', prompt: '小酱，帮我打开桌面悬浮歌词并把字号调舒适一点' },
      { label: '声卡 / DLNA 投屏', prompt: '小酱，帮我扫描看看当前可用的音频输出设备和 DLNA 投屏设备' },
      { label: '卡拉 OK 伴奏分离', prompt: '小酱，帮我看看卡拉 OK 人声伴奏分离功能的状态' }
    ],
    actionLabel: '试试调音',
    defaultPrompt: '小酱，帮我打开桌面悬浮歌词，并看看有哪些适合当前曲风的均衡器音效'
  },
  {
    id: 'playlist-cloud',
    icon: Heart,
    color: '#ff2d55',
    softBg: 'rgba(255, 45, 85, 0.12)',
    title: '本地 / 云歌单批处理与喜欢',
    description:
      '新建或改名歌单、一键加入「我的喜欢」、对数百首大歌单按歌手或曲风批量拆分归档，并支持云端歌单查看与同步。',
    chips: [
      { label: '大歌单智能整理', prompt: '小酱，帮我看看我有哪些本地歌单，分析一下里面的曲风和歌手分布' },
      { label: '我的喜欢管理', prompt: '小酱，把当前播放的这首歌加入我的喜欢' },
      { label: '云歌单查看同步', prompt: '小酱，帮我查看一下我的云端歌单列表' }
    ],
    actionLabel: '整理歌单',
    defaultPrompt: '小酱，帮我列出我的本地歌单，看看哪些歌单可以帮你分类整理'
  },
  {
    id: 'local-download-cache',
    icon: HardDrive,
    color: '#00c7be',
    softBg: 'rgba(0, 199, 190, 0.13)',
    title: '本地曲库、下载与缓存清理',
    description:
      '检索扫描本地音乐目录、自动在线匹配封面歌词补全 ID3 标签，批量下载歌曲管理并发，一键诊断并清理缓存占用。',
    chips: [
      { label: '本地扫描 / ID3 补全', prompt: '小酱，帮我查看本地音乐库里的歌曲概况' },
      { label: '下载队列管理', prompt: '小酱，帮我查看当前的下载任务列表与下载目录状态' },
      { label: '缓存占用与清理', prompt: '小酱，帮我检查一下当前音频缓存占用了多少磁盘空间' }
    ],
    actionLabel: '检查存储',
    defaultPrompt: '小酱，帮我查看一下当前音乐缓存占用了多少空间，以及本地曲库概况'
  },
  {
    id: 'social-community',
    icon: Users,
    color: '#34c759',
    softBg: 'rgba(52, 199, 89, 0.12)',
    title: '一起听房间、音乐社区与分享',
    description:
      '创建或加入「一起听」房间与好友实时同频，生成网页试听分享链接，浏览社区热帖、起草发布听歌笔记或查看消息通知。',
    chips: [
      { label: '一起听开房同频', prompt: '小酱，帮我创建一个一起听房间，准备邀朋友一起听歌' },
      { label: '生成网页分享链', prompt: '小酱，帮我为当前播放的歌曲生成一个网页试听分享链接' },
      { label: '逛社区 / 写笔记', prompt: '小酱，帮我看看音乐社区最近有哪些热门动态笔记' },
      { label: '通知中心查看', prompt: '小酱，帮我看看通知中心有没有新的未读消息' }
    ],
    actionLabel: '试试社交',
    defaultPrompt: '小酱，帮我看看音乐社区里最近有什么热门听歌笔记'
  },
  {
    id: 'plugin-memory-safety',
    icon: Sparkles,
    color: '#af52de',
    softBg: 'rgba(175, 82, 222, 0.13)',
    title: '长期口味记忆与插件市场协同',
    badge: 'NEW',
    description:
      '长期记住你的选歌喜好与避雷习惯；支持直接浏览插件市场测速安装/更新插件、导入外部平台歌单与调用插件扩展技能。',
    chips: [
      { label: '长期听歌记忆', prompt: '小酱，记住我平时听歌优先选原唱高音质版本，避开 DJ 慢摇版' },
      { label: '插件市场测速安装', prompt: '小酱，帮我浏览一下官方插件市场，看看已安装插件有没有更新' },
      { label: '外部平台歌单导入', prompt: '小酱，我想从外部音乐平台链接导入一张歌单' },
      { label: '插件专属 AI 技能' }
    ],
    actionLabel: '诊断插件',
    defaultPrompt: '小酱，帮我诊断一下当前已安装的插件与音源分配状态，并检查有没有插件更新'
  }
])

watch(
  xiaojiangUpgradeDialogOpen,
  async (open) => {
    if (!open) {
      gsapCtx?.revert()
      gsapCtx = null
      return
    }
    void ensureStoreReady()
    await nextTick()
    const el = cardsContainerRef.value
    if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    gsapCtx?.revert()
    gsapCtx = gsap.context(() => {
      gsap.fromTo(
        '.xj-stagger',
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.36,
          stagger: 0.035,
          ease: 'power3.out',
          clearProps: 'transform,opacity'
        }
      )
    }, el)
  }
)

onBeforeUnmount(() => {
  gsapCtx?.revert()
  gsapCtx = null
})
</script>

<template>
  <DialogRoot
    :open="xiaojiangUpgradeDialogOpen"
    @update:open="(val) => !val && handleDismissLater()"
  >
    <DialogPortal>
      <Transition name="xj-upgrade-fade">
        <DialogOverlay v-if="xiaojiangUpgradeDialogOpen" class="xj-upgrade-overlay" />
      </Transition>

      <Transition name="xj-upgrade-sheet">
        <DialogContent
          v-if="xiaojiangUpgradeDialogOpen"
          class="xj-upgrade-dialog"
          @escape-key-down.prevent="handleDismissLater"
        >
          <!-- 顶部彩虹极光氛围层 -->
          <div class="xj-ambient-mesh" aria-hidden="true" />

          <DialogClose as-child>
            <button
              type="button"
              class="xj-close-btn"
              aria-label="稍后再看"
              @click="handleDismissLater"
            >
              <X :size="16" />
            </button>
          </DialogClose>

          <div ref="cardsContainerRef" class="xj-scroll-body">
            <!-- Hero 区 -->
            <header class="xj-hero xj-stagger">
              <div class="xj-orb-stage" aria-hidden="true">
                <div class="xj-orb-halo" />
                <div class="xj-orb" />
              </div>

              <div class="xj-update-pill">
                <Sparkles :size="12" />
                <span>AI 助手全面进化 · 全能软件管家</span>
              </div>

              <DialogTitle class="xj-title">你好，AI 现已升级为「小酱」</DialogTitle>
              <DialogDescription class="xj-subtitle">
                不再只是聊天问答——小酱现已接入澜音全量控制能力：能替你调节各项复杂设置、操控播放与窗口、调音效校准歌词、清理缓存、逛插件市场，并记住你的专属口味。点击任意卡片或功能标签即可直接体验：
              </DialogDescription>

              <!-- 能力总览亮点胶囊条 -->
              <div class="xj-overview-strip">
                <span v-for="tag in overviewBadges" :key="tag" class="xj-overview-tag">
                  {{ tag }}
                </span>
              </div>
            </header>

            <!-- 8 大能力域双列 Bento 导览矩阵 -->
            <div class="xj-bento-grid">
              <div
                v-for="item in featureCards"
                :key="item.id"
                class="xj-bento-card xj-stagger"
                role="button"
                tabindex="0"
                @click="launchXiaojiang(item.defaultPrompt)"
                @keydown.enter.prevent="launchXiaojiang(item.defaultPrompt)"
              >
                <div class="xj-card-top">
                  <div
                    class="xj-card-icon"
                    :style="{ color: item.color, background: item.softBg }"
                    aria-hidden="true"
                  >
                    <component :is="item.icon" :size="18" />
                  </div>

                  <div class="xj-card-heading">
                    <span class="xj-card-title">{{ item.title }}</span>
                    <span v-if="item.badge" class="xj-card-badge">{{ item.badge }}</span>
                  </div>

                  <span class="xj-card-cta" aria-hidden="true">
                    <span>{{ item.actionLabel }}</span>
                    <ArrowRight :size="12" />
                  </span>
                </div>

                <p class="xj-card-desc">{{ item.description }}</p>

                <!-- 细分能力快捷胶囊：点击具体子标签可精准带入对应指令 -->
                <div class="xj-chip-row">
                  <button
                    v-for="chip in item.chips"
                    :key="chip.label"
                    type="button"
                    class="xj-sub-chip"
                    @click.stop="launchXiaojiang(chip.prompt || item.defaultPrompt)"
                  >
                    {{ chip.label }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 底部快捷键说明、权限入口与主操作栏 -->
          <footer class="xj-footer">
            <div class="xj-footer-meta">
              <span class="xj-shortcut-hint">
                <span>顶栏图标或</span>
                <kbd>{{ isMac ? '⌘' : 'Ctrl' }}</kbd>
                <kbd>J</kbd>
                <span>随时呼出</span>
              </span>
              <span class="xj-meta-sep">·</span>
              <button
                type="button"
                class="xj-safety-link"
                @click="openXiaojiangSettings('ai-tools-manage')"
              >
                <ShieldCheck :size="13" />
                <span>习惯与权限开关</span>
              </button>
            </div>

            <div class="xj-footer-actions">
              <button type="button" class="xj-btn xj-btn-ghost" @click="handleDismissLater">
                稍后再看
              </button>
              <button type="button" class="xj-btn xj-btn-primary" @click="launchXiaojiang()">
                <span>{{ primaryCtaLabel }}</span>
                <ArrowRight :size="14" />
              </button>
            </div>
          </footer>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped lang="scss">
.xj-upgrade-overlay {
  position: fixed;
  inset: 0;
  z-index: 2600;
  background: rgba(10, 12, 18, 0.44);
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
}

.xj-upgrade-dialog {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 2601;
  transform: translate(-50%, -50%);
  width: min(756px, calc(100vw - 32px));
  max-height: min(86vh, 760px);
  display: flex;
  flex-direction: column;
  border-radius: 24px;
  background: var(--ap-surface, rgba(250, 251, 253, 0.93));
  backdrop-filter: saturate(180%) blur(28px);
  -webkit-backdrop-filter: saturate(180%) blur(28px);
  color: var(--ap-text, #1d1d1f);
  font-family: var(--ap-font, -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif);
  border: 1px solid var(--ap-hairline, rgba(60, 60, 67, 0.12));
  box-shadow:
    0 28px 72px rgba(0, 0, 0, 0.25),
    0 4px 18px rgba(0, 0, 0, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.45);
  overflow: hidden;
  outline: none;
}

.xj-ambient-mesh {
  position: absolute;
  top: -92px;
  left: 50%;
  transform: translateX(-50%);
  width: 460px;
  height: 200px;
  border-radius: 50%;
  background: conic-gradient(from 120deg, #64d2ff, #007aff, #bf5af2, #ff6482, #5ac8fa, #64d2ff);
  opacity: 0.16;
  filter: blur(38px);
  pointer-events: none;
}

.xj-close-btn {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 3;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  border: none;
  background: var(--ap-fill, rgba(118, 118, 128, 0.12));
  color: var(--ap-text-2, #6e6e73);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;

  &:hover {
    background: var(--ap-fill-hover, rgba(118, 118, 128, 0.2));
    color: var(--ap-text, #1d1d1f);
    transform: scale(1.04);
  }
}

.xj-scroll-body {
  position: relative;
  z-index: 1;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding: 24px 18px 18px 24px;
  scrollbar-width: auto;
  scrollbar-color: auto;

  &::-webkit-scrollbar {
    width: 12px;
  }
  &::-webkit-scrollbar-track {
    margin-block: 48px 8px;
    background: transparent;
  }
  &::-webkit-scrollbar-thumb {
    border-radius: 999px;
    border: 4px solid transparent;
    background: var(--ap-fill-hover, rgba(118, 118, 128, 0.24));
    background-clip: padding-box;
  }
  &::-webkit-scrollbar-thumb:hover,
  &::-webkit-scrollbar-thumb:active {
    background-color: var(--ap-text-3, rgba(118, 118, 128, 0.5));
  }
  &::-webkit-scrollbar-button {
    display: none;
  }
}

.xj-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  margin-bottom: 16px;
}

.xj-orb-stage {
  position: relative;
  width: 54px;
  height: 54px;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.xj-orb-halo {
  position: absolute;
  inset: -8px;
  border-radius: 50%;
  background: conic-gradient(from 120deg, #64d2ff, #007aff, #bf5af2, #ff6482, #64d2ff);
  opacity: 0.28;
  filter: blur(12px);
  animation: xjHaloPulse 4s ease-in-out infinite;
}

.xj-orb {
  position: relative;
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background:
    radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.94) 0%, rgba(255, 255, 255, 0) 48%),
    conic-gradient(from 120deg, #64d2ff, #007aff, #bf5af2, #ff6482, #5ac8fa, #64d2ff);
  box-shadow:
    0 10px 26px rgba(0, 122, 255, 0.25),
    0 2px 8px rgba(191, 90, 242, 0.18),
    inset 0 1px 8px rgba(255, 255, 255, 0.78);
  animation: xjOrbFloat 4.2s ease-in-out infinite;
}

.xj-update-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3.5px 11px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: #007aff;
  background: linear-gradient(135deg, rgba(0, 122, 255, 0.12), rgba(175, 82, 222, 0.12));
  border: 0.5px solid rgba(0, 122, 255, 0.2);
  margin-bottom: 8px;
}

:global(:root[theme-mode='dark']) .xj-update-pill,
:global(:root[data-theme='dark']) .xj-update-pill {
  color: #64d2ff;
  background: linear-gradient(135deg, rgba(10, 132, 255, 0.2), rgba(191, 90, 242, 0.2));
  border-color: rgba(100, 210, 255, 0.24);
}

.xj-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--ap-text, #1d1d1f);
}

.xj-subtitle {
  margin: 6px 0 0;
  max-width: 620px;
  font-size: 12.8px;
  line-height: 1.56;
  color: var(--ap-text-2, #6e6e73);
}

.xj-overview-strip {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 11px;
}

.xj-overview-tag {
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 550;
  color: var(--ap-text-2, #6e6e73);
  background: var(--ap-fill-soft, rgba(118, 118, 128, 0.08));
  border: 0.5px solid var(--ap-hairline-soft, rgba(60, 60, 67, 0.08));
}

.xj-bento-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 620px) {
  .xj-bento-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.xj-bento-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 13px 14px;
  border-radius: 16px;
  border: 0.5px solid var(--ap-hairline, rgba(60, 60, 67, 0.1));
  background: var(--ap-card, rgba(255, 255, 255, 0.76));
  box-shadow: var(--ap-shadow-card, 0 2px 10px rgba(0, 0, 0, 0.03));
  cursor: pointer;
  outline: none;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease,
    transform 0.2s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.2s ease;

  &:hover,
  &:focus-visible {
    background: var(--ap-card-hover, rgba(255, 255, 255, 0.95));
    border-color: rgba(0, 122, 255, 0.28);
    transform: translateY(-1.5px);
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.07);

    .xj-card-cta {
      color: #007aff;
      background: rgba(0, 122, 255, 0.1);
      transform: translateX(1.5px);
    }
  }
}

:global(:root[theme-mode='dark']) .xj-bento-card:hover,
:global(:root[data-theme='dark']) .xj-bento-card:hover {
  border-color: rgba(100, 210, 255, 0.32);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.32);

  .xj-card-cta {
    color: #64d2ff;
    background: rgba(10, 132, 255, 0.2);
  }
}

.xj-card-top {
  display: flex;
  align-items: center;
  gap: 9px;
}

.xj-card-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.xj-card-heading {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.xj-card-title {
  font-size: 13.6px;
  font-weight: 640;
  color: var(--ap-text, #1d1d1f);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.xj-card-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.03em;
  background: linear-gradient(135deg, #007aff, #5856d6);
  color: #ffffff;
  flex-shrink: 0;
}

.xj-card-cta {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  padding: 3.5px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 560;
  color: var(--ap-text-2, #6e6e73);
  background: var(--ap-fill-soft, rgba(118, 118, 128, 0.08));
  flex-shrink: 0;
  transition:
    color 0.18s ease,
    background-color 0.18s ease,
    transform 0.18s ease;
}

.xj-card-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ap-text-2, #6e6e73);
}

.xj-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: auto;
  padding-top: 2px;
}

.xj-sub-chip {
  padding: 2.5px 8px;
  border-radius: 7px;
  border: 0.5px solid var(--ap-hairline-soft, rgba(60, 60, 67, 0.09));
  background: var(--ap-fill-soft, rgba(118, 118, 128, 0.07));
  color: var(--ap-text-2, #6e6e73);
  font-family: inherit;
  font-size: 11px;
  font-weight: 520;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;

  &:hover {
    color: var(--ap-accent, #007aff);
    border-color: rgba(0, 122, 255, 0.3);
    background: rgba(0, 122, 255, 0.09);
  }
}

:global(:root[theme-mode='dark']) .xj-sub-chip:hover,
:global(:root[data-theme='dark']) .xj-sub-chip:hover {
  color: #64d2ff;
  border-color: rgba(100, 210, 255, 0.32);
  background: rgba(10, 132, 255, 0.18);
}

.xj-footer {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 24px 15px;
  border-top: 0.5px solid var(--ap-hairline, rgba(60, 60, 67, 0.1));
  background: var(--ap-nav-mid, rgba(250, 251, 253, 0.58));
}

.xj-footer-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.xj-shortcut-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--ap-text-2, #6e6e73);

  kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 19px;
    padding: 0 5px;
    border-radius: 5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--ap-text, #1d1d1f);
    background: var(--ap-fill, rgba(118, 118, 128, 0.12));
    border: 0.5px solid var(--ap-hairline, rgba(60, 60, 67, 0.14));
  }
}

.xj-meta-sep {
  color: var(--ap-text-3, #aeaeb2);
  font-size: 12px;
}

.xj-safety-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--ap-text-2, #6e6e73);
  font-family: inherit;
  font-size: 12px;
  font-weight: 540;
  cursor: pointer;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;

  &:hover {
    color: var(--ap-accent, #007aff);
    background: var(--ap-fill-soft, rgba(118, 118, 128, 0.1));
  }
}

.xj-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.xj-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 34px;
  padding: 0 16px;
  border-radius: 999px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 580;
  border: none;
  cursor: pointer;
  transition:
    background 0.18s ease,
    transform 0.16s ease,
    box-shadow 0.18s ease;

  &:active {
    transform: scale(0.97);
  }
}

.xj-btn-ghost {
  background: var(--ap-fill, rgba(118, 118, 128, 0.12));
  color: var(--ap-text, #1d1d1f);

  &:hover {
    background: var(--ap-fill-hover, rgba(118, 118, 128, 0.2));
  }
}

.xj-btn-primary {
  background: linear-gradient(135deg, #007aff, #5856d6);
  color: #ffffff;
  box-shadow: 0 6px 16px rgba(0, 122, 255, 0.28);

  &:hover {
    box-shadow: 0 8px 20px rgba(0, 122, 255, 0.38);
    transform: translateY(-1px);
  }
}

.xj-upgrade-fade-enter-active,
.xj-upgrade-fade-leave-active {
  transition: opacity 0.24s ease;
}
.xj-upgrade-fade-enter-from,
.xj-upgrade-fade-leave-to {
  opacity: 0;
}

.xj-upgrade-sheet-enter-active {
  transition:
    opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}
.xj-upgrade-sheet-leave-active {
  transition:
    opacity 0.18s cubic-bezier(0.4, 0, 1, 1),
    transform 0.18s cubic-bezier(0.4, 0, 1, 1);
}
.xj-upgrade-sheet-enter-from,
.xj-upgrade-sheet-leave-to {
  opacity: 0;
  transform: translate(-50%, -47%) scale(0.95);
}

@keyframes xjOrbFloat {
  0%,
  100% {
    transform: translateY(0) scale(1);
  }
  50% {
    transform: translateY(-3.5px) scale(1.02);
  }
}

@keyframes xjHaloPulse {
  0%,
  100% {
    opacity: 0.24;
    transform: scale(0.96);
  }
  50% {
    opacity: 0.38;
    transform: scale(1.05);
  }
}

@media (prefers-reduced-motion: reduce) {
  .xj-orb,
  .xj-orb-halo {
    animation: none;
  }
}
</style>
