<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { gsap } from 'gsap'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListMusic,
  Maximize2,
  Minimize2,
  PenLine,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Trash2,
  Users,
  X
} from 'lucide-vue-next'
import { useAgentStore } from '@renderer/store/Agent'
import { useFishWalletStore } from '@renderer/store/FishWallet'
import { formatFishAmount } from '@common/fish/types'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { ControlAudioStore } from '@renderer/store/ControlAudio'
import { useGlobalPlayStatusStore } from '@renderer/store/GlobalPlayStatus'
import { cancelSleepTimer, sleepTimerStatus } from '@renderer/services/agent/sleepTimer'
import {
  supportsReasoningControl,
  type AgentMessagePart,
  type AgentReasoningLevel,
  type AgentTaskPlanPayload,
  type AgentTaskPlanStep,
  type AgentWelcomeCategory
} from '@common/agent/types'
import RightSideDrawer from '../common/RightSideDrawer.vue'
import AgentMessageItem from './AgentMessageItem.vue'
import AgentModelConfigPanel from './AgentModelConfigPanel.vue'
import AgentTaskPlanCard from './AgentTaskPlanCard.vue'
import ShButton from './ui/ShButton.vue'
import ShExpand from './ui/ShExpand.vue'
import ShTooltip from './ui/ShTooltip.vue'
import AgentReasoningPicker from './ui/AgentReasoningPicker.vue'
import FishCurrencyPill from '@renderer/components/fish/FishCurrencyPill.vue'
import './ui/shadcn.scss'

type DrawerView = 'chat' | 'history' | 'setup'

const router = useRouter()
const hasPlayerBar = computed(() =>
  router.currentRoute.value.matched.some((route) => route.name === 'home')
)
const agentStore = useAgentStore()
const fishWallet = useFishWalletStore()
const audioStore = ControlAudioStore()
const playStatus = useGlobalPlayStatusStore()

const inputDraft = ref('')
const isExpanded = ref(false)
const drawerSize = computed(() =>
  isExpanded.value ? 'min(860px, calc(100vw - 24px))' : 'min(420px, calc(100vw - 24px))'
)
const drawerSizeLabel = computed(() => (isExpanded.value ? '恢复抽屉宽度' : '放大聊天面板'))
const activeView = ref<DrawerView>('chat')
const manualSetupRequested = ref(false)
const viewSlideName = ref<'ap-view-push' | 'ap-view-pop'>('ap-view-push')
const panelRoot = ref<HTMLElement | null>(null)
const messagesViewport = ref<HTMLElement | null>(null)
const messagesListRef = ref<HTMLElement | null>(null)
const composerAreaRef = ref<HTMLElement | null>(null)
const composerInput = ref<HTMLTextAreaElement | null>(null)
const textareaHeight = ref(22)

const reasoningControlEnabled = computed(
  () => supportsReasoningControl(agentStore.config) && agentStore.reasoningProfile.supported
)

async function onReasoningLevelChange(level: AgentReasoningLevel): Promise<void> {
  try {
    await agentStore.setReasoningLevel(level)
  } catch {
    MessagePlugin.warning('思考强度保存失败，请稍后重试')
  }
}

// Intelligent sticky-bottom smooth scroll follower (never yanks user when scrolling up!)
const isPinnedToBottom = ref(true)
const showJumpBottom = ref(false)
let followRafId: number | null = null
let lastFollowTs = 0
let touchStartY = 0
let userDraggingScroll = false
let settleTimer: number | null = null
let scrollLayoutObserver: ResizeObserver | null = null
let gsapCtx: gsap.Context | null = null

const currentSong = computed(() => {
  const s = playStatus.player.songInfo
  return s && s.songmid != null && s.source ? s : null
})

const statusLine = computed(() => {
  if (sleepTimerStatus.value.active) {
    return sleepTimerStatus.value.remainingSec
      ? `${Math.ceil(sleepTimerStatus.value.remainingSec / 60)} 分钟后休息`
      : '播完本首休息'
  }
  if (currentSong.value && audioStore.Audio.isPlay) {
    return `正在听 ${currentSong.value.name}`
  }
  return ''
})

const CATEGORY_VISUALS: Record<
  AgentWelcomeCategory,
  { icon: typeof ListMusic; color: string }
> = {
  curate: { icon: ListMusic, color: '#007aff' },
  social: { icon: Users, color: '#34c759' },
  story: { icon: PenLine, color: '#ff9500' },
  tuning: { icon: SlidersHorizontal, color: '#af52de' }
}

const timeGreetingFallback = computed(() => {
  const h = new Date().getHours()
  if (h >= 5 && h < 11) return '早安，今天想听点什么？'
  if (h >= 11 && h < 18) return '午后好呀，想听点什么？'
  if (h >= 18 && h < 23) return '晚上好，今晚想听什么歌？'
  return '夜深啦，想听点温柔的歌吗？'
})

const welcomeHeadline = computed(
  () => agentStore.welcomeDigest?.headline || timeGreetingFallback.value
)

const welcomeSubtitle = computed(
  () =>
    agentStore.welcomeDigest?.subtitle || '试试点选下面的灵感，或直接告诉我此刻的心情。'
)

const suggestions = computed(() => {
  const aiItems = agentStore.welcomeDigest?.items
  if (aiItems && aiItems.length > 0) {
    return aiItems.map((item, idx) => {
      const vis = CATEGORY_VISUALS[item.category] ?? CATEGORY_VISUALS.curate
      return {
        id: `${item.category}_${idx}`,
        icon: vis.icon,
        color: vis.color,
        title: item.title,
        prompt: item.prompt
      }
    })
  }

  return [
    {
      id: 'curate',
      icon: ListMusic,
      color: '#007aff',
      title: currentSong.value ? `按《${currentSong.value.name}》续一套同频歌单` : '组一套契合此刻氛围的歌单',
      prompt: currentSong.value
        ? `按我现在听的《${currentSong.value.name}》的风格，挑 15 首好听的原唱歌曲换到播放列表开始播放`
        : '小酱，帮我挑 15 首适合现在放松听的好歌直接开始播放吧'
    },
    {
      id: 'social',
      icon: Users,
      color: '#34c759',
      title: '开个一起听房间并复制邀请口令',
      prompt: '帮我开一个一起听房间，把邀请口令复制给我'
    },
    {
      id: 'story',
      icon: PenLine,
      color: '#ff9500',
      title: currentSong.value ? `翻翻《${currentSong.value.name}》热评写段随笔` : '推荐一首宝藏好歌并写段乐评',
      prompt: currentSong.value
        ? `看看《${currentSong.value.name}》的歌词和热门评论，帮我写一段走心的推歌短文`
        : '帮我推荐一首适合夜晚安静听的宝藏歌曲，并写一段走心的推歌介绍'
    },
    {
      id: 'tuning',
      icon: SlidersHorizontal,
      color: '#af52de',
      title: '搭配当前曲风音效或查看音源曲库',
      prompt: '帮我看看当前启用了哪些音源插件、支持什么音质，并按现在的听歌氛围调一套好听的音效'
    }
  ]
})

const activeFollowUps = computed(() => agentStore.latestFollowUps)
const dismissedPlanMsgId = ref('')

const META_PLAN_IGNORED_TOOLS = new Set([
  'update_task_plan',
  'skill_activate',
  'present_options',
  'ask_user_question',
  'memory_preference_manage'
])

const activeTaskPlan = computed<{ messageId: string; plan: AgentTaskPlanPayload } | null>(() => {
  const msgs = agentStore.messages
  if (!msgs.length) return null
  const lastMsg = msgs[msgs.length - 1]
  // Automatically clear previous turn's dock as soon as user sends a new message
  if (lastMsg.role !== 'assistant' || dismissedPlanMsgId.value === lastMsg.id) {
    return null
  }

  let latestPlanIdx = -1
  let latestPlanPart: Extract<AgentMessagePart, { type: 'tool-call' }> | null = null
  for (let i = 0; i < lastMsg.parts.length; i++) {
    const p = lastMsg.parts[i]
    if (p.type === 'tool-call' && p.toolName === 'update_task_plan') {
      latestPlanIdx = i
      latestPlanPart = p
    }
  }
  if (!latestPlanPart) return null

  const res =
    latestPlanPart.result && typeof latestPlanPart.result === 'object'
      ? (latestPlanPart.result as Record<string, any>)
      : null
  const rawTitle =
    (typeof res?.plan?.title === 'string' && res.plan.title) ||
    (typeof latestPlanPart.args?.title === 'string' && latestPlanPart.args.title) ||
    '任务执行计划'
  const rawSteps: any[] = Array.isArray(res?.plan?.steps)
    ? res.plan.steps
    : Array.isArray(latestPlanPart.args?.steps)
      ? (latestPlanPart.args.steps as any[])
      : []
  if (!rawSteps.length) return null

  const steps: AgentTaskPlanStep[] = rawSteps.map((s) => ({
    title: String(s?.title || ''),
    status: (s?.status || 'pending') as AgentTaskPlanStep['status']
  }))

  if (lastMsg.status === 'completed') {
    for (const st of steps) {
      if (st.status !== 'skipped') st.status = 'done'
    }
  } else if (lastMsg.status === 'cancelled' || lastMsg.status === 'error') {
    for (const st of steps) {
      if (st.status === 'in_progress') st.status = 'pending'
    }
  } else {
    // Live auto-advance: if subsequent business tools completed after the last update_task_plan call,
    // advance that many steps automatically so the progress dock never freezes at 0/N!
    let completedAfterPlan = 0
    for (let j = latestPlanIdx + 1; j < lastMsg.parts.length; j++) {
      const p = lastMsg.parts[j]
      if (
        p.type === 'tool-call' &&
        p.status === 'completed' &&
        !META_PLAN_IGNORED_TOOLS.has(p.toolName)
      ) {
        completedAfterPlan++
      }
    }
    let remainingToAdvance = completedAfterPlan
    for (let k = 0; k < steps.length && remainingToAdvance > 0; k++) {
      if (steps[k].status === 'in_progress' || steps[k].status === 'pending') {
        steps[k].status = 'done'
        remainingToAdvance--
      }
    }
    if (!steps.some((s) => s.status === 'in_progress')) {
      const nextPending = steps.find((s) => s.status === 'pending')
      if (nextPending) nextPending.status = 'in_progress'
    }
  }

  const completedCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length
  return {
    messageId: lastMsg.id,
    plan: {
      title: rawTitle,
      steps,
      completedCount,
      totalCount: steps.length
    }
  }
})

function switchView(next: DrawerView, manual = false): void {
  if (next === activeView.value) return
  viewSlideName.value = next === 'chat' ? 'ap-view-pop' : 'ap-view-push'
  manualSetupRequested.value = next === 'setup' && manual
  activeView.value = next
}

function runStageAnimation(): void {
  nextTick(() => {
    if (!panelRoot.value) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    gsapCtx?.revert()
    gsapCtx = gsap.context(() => {
      const items = panelRoot.value?.querySelectorAll('.ap-anim')
      if (items && items.length > 0) {
        gsap.fromTo(
          items,
          { autoAlpha: 0, y: 10 },
          {
            autoAlpha: 1,
            y: 0,
            duration: 0.36,
            stagger: 0.04,
            ease: 'power3.out',
            clearProps: 'transform,visibility'
          }
        )
      }
    }, panelRoot.value)
  })
}

function getDistanceFromBottom(el: HTMLElement): number {
  return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)
}

function stopSmoothFollow(): void {
  if (followRafId !== null) {
    cancelAnimationFrame(followRafId)
    followRafId = null
  }
  lastFollowTs = 0
}

function disengageAutoFollow(): void {
  isPinnedToBottom.value = false
  stopSmoothFollow()
  if (settleTimer !== null) {
    window.clearTimeout(settleTimer)
    settleTimer = null
  }
  if (messagesViewport.value) {
    showJumpBottom.value =
      getDistanceFromBottom(messagesViewport.value) > 56 && agentStore.messages.length > 0
  }
}

function pinToBottomInstant(): void {
  stopSmoothFollow()
  const el = messagesViewport.value
  if (!el) return
  el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
  showJumpBottom.value = false
}

function stepSmoothFollow(ts: number): void {
  followRafId = null
  if (!isPinnedToBottom.value || userDraggingScroll) {
    lastFollowTs = 0
    return
  }
  const el = messagesViewport.value
  if (!el) return

  const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
  const diff = maxTop - el.scrollTop
  if (diff <= 0.8) {
    if (diff > 0) {
      el.scrollTop = maxTop
    }
    showJumpBottom.value = false
    lastFollowTs = 0
    return
  }

  const dtSec = lastFollowTs > 0 ? Math.min(0.064, (ts - lastFollowTs) / 1000) : 1 / 60
  lastFollowTs = ts
  // Responsive frame-rate independent damping (~0.32 per 60Hz frame)
  const alpha = 1 - Math.pow(0.00008, dtSec)
  const step = Math.max(1.2, diff * alpha)

  el.scrollTop = Math.min(maxTop, el.scrollTop + step)
  showJumpBottom.value = false

  followRafId = requestAnimationFrame(stepSmoothFollow)
}

function startSmoothFollow(): void {
  if (!isPinnedToBottom.value) return
  showJumpBottom.value = false
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    pinToBottomInstant()
    return
  }
  if (followRafId === null) {
    followRafId = requestAnimationFrame(stepSmoothFollow)
  }
}

function schedulePostAnimationFollow(delayMs = 290): void {
  if (!isPinnedToBottom.value) return
  if (settleTimer !== null) {
    window.clearTimeout(settleTimer)
  }
  settleTimer = window.setTimeout(() => {
    settleTimer = null
    if (activeView.value === 'chat' && isPinnedToBottom.value) {
      startSmoothFollow()
    }
  }, delayMs)
}

function scrollToBottomIfPinned(instant = false): void {
  if (!isPinnedToBottom.value) return
  nextTick(() => {
    if (!isPinnedToBottom.value) return
    if (instant) {
      pinToBottomInstant()
    } else {
      startSmoothFollow()
    }
  })
}

function jumpToBottom(): void {
  isPinnedToBottom.value = true
  showJumpBottom.value = false
  startSmoothFollow()
}

function handleViewportWheel(e: WheelEvent): void {
  if (e.deltaY < 0) {
    disengageAutoFollow()
  } else if (e.deltaY > 0 && messagesViewport.value) {
    // If user wheels back down right to the bottom, re-arm auto-follow immediately
    requestAnimationFrame(() => {
      const el = messagesViewport.value
      if (el && getDistanceFromBottom(el) <= 22) {
        isPinnedToBottom.value = true
        showJumpBottom.value = false
      }
    })
  }
}

function handleViewportTouchStart(e: TouchEvent): void {
  touchStartY = e.touches[0]?.clientY ?? 0
}

function handleViewportTouchMove(e: TouchEvent): void {
  const curY = e.touches[0]?.clientY ?? touchStartY
  // Finger dragging downward = scrolling viewport content upward
  if (curY - touchStartY > 5) {
    disengageAutoFollow()
  }
}

function handleViewportPointerDown(e: PointerEvent): void {
  const el = messagesViewport.value
  if (!el) return
  if (e.pointerType === 'touch' || e.offsetX >= el.clientWidth - 16) {
    userDraggingScroll = true
    stopSmoothFollow()
    const onUp = () => {
      userDraggingScroll = false
      if (messagesViewport.value && getDistanceFromBottom(messagesViewport.value) <= 24) {
        isPinnedToBottom.value = true
        showJumpBottom.value = false
      }
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointerup', onUp, { once: true })
    window.addEventListener('pointercancel', onUp, { once: true })
  }
}

function handleViewportKeydown(e: KeyboardEvent): void {
  if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'Home') {
    disengageAutoFollow()
  }
}

function handleViewportScroll(): void {
  const el = messagesViewport.value
  if (!el) return
  const dist = getDistanceFromBottom(el)

  // Only unpin inside @scroll when the user is actively dragging the scrollbar thumb/track upward.
  // Never unpin from passive browser scrollTop clamping when pills collapse or typing dots unmount!
  if (userDraggingScroll && dist > 28) {
    isPinnedToBottom.value = false
  } else if (!isPinnedToBottom.value && dist <= 24) {
    isPinnedToBottom.value = true
  }

  showJumpBottom.value = !isPinnedToBottom.value && dist > 56 && agentStore.messages.length > 0
}

function bindScrollLayoutObserver(): void {
  scrollLayoutObserver?.disconnect()
  if (typeof ResizeObserver === 'undefined') return
  let composerWidth = 0
  scrollLayoutObserver = new ResizeObserver((entries) => {
    const composer = entries.find((entry) => entry.target === composerAreaRef.value)
    if (composer && composer.contentRect.width !== composerWidth) {
      composerWidth = composer.contentRect.width
      if (inputDraft.value) adjustHeight()
    }
    if (activeView.value === 'chat' && isPinnedToBottom.value) {
      startSmoothFollow()
    } else if (messagesViewport.value) {
      showJumpBottom.value =
        getDistanceFromBottom(messagesViewport.value) > 72 && agentStore.messages.length > 0
    }
  })
  if (messagesListRef.value) scrollLayoutObserver.observe(messagesListRef.value)
  if (composerAreaRef.value) scrollLayoutObserver.observe(composerAreaRef.value)
}

watch(
  () => [messagesListRef.value, composerAreaRef.value] as const,
  () => {
    bindScrollLayoutObserver()
    scrollToBottomIfPinned(true)
  }
)

watch(
  () => agentStore.currentSessionId,
  () => {
    isPinnedToBottom.value = true
    showJumpBottom.value = false
    nextTick(() => pinToBottomInstant())
  }
)

// Whenever a tool pauses for inline confirmation at the tail of the stream, glide it smoothly into view
watch(
  () => Object.keys(agentStore.pendingApprovals).length,
  (nextCount, prevCount) => {
    if (nextCount > (prevCount ?? 0) && activeView.value === 'chat') {
      isPinnedToBottom.value = true
      showJumpBottom.value = false
      nextTick(() => startSmoothFollow())
    }
  }
)

watch(
  () => [
    agentStore.messages.length,
    agentStore.messages[agentStore.messages.length - 1]?.parts.length,
    agentStore.messages[agentStore.messages.length - 1]?.parts[
      (agentStore.messages[agentStore.messages.length - 1]?.parts.length || 1) - 1
    ]
  ],
  () => {
    if (activeView.value === 'chat') {
      scrollToBottomIfPinned(false)
      schedulePostAnimationFollow(220)
    }
  },
  { deep: true }
)

// Follow through smoothly when streaming finishes & follow-up suggestion pills animate open
watch(
  () => [agentStore.isStreaming, activeFollowUps.value.length] as const,
  () => {
    if (activeView.value === 'chat' && isPinnedToBottom.value) {
      scrollToBottomIfPinned(false)
      schedulePostAnimationFollow(300)
    }
  }
)

watch(activeView, (view) => {
  runStageAnimation()
  if (view === 'chat') {
    isPinnedToBottom.value = true
    nextTick(() => {
      bindScrollLayoutObserver()
      pinToBottomInstant()
      composerInput.value?.focus()
    })
  }
})

// Reactively unlock chat view as soon as encrypted config finishes loading on startup
watch(
  () => [agentStore.configReady, agentStore.isConfigured] as const,
  ([ready, configured]) => {
    if (!ready) return
    if (configured && activeView.value === 'setup' && !manualSetupRequested.value) {
      switchView('chat')
    } else if (!configured && activeView.value === 'chat') {
      switchView('setup')
    }
  }
)

watch(
  () => agentStore.drawerOpen,
  async (open) => {
    if (open) {
      if (!agentStore.configReady) {
        await agentStore.init(router)
      }
      const requestedSetup = agentStore.activeTab === 'settings'
      manualSetupRequested.value = requestedSetup
      activeView.value = requestedSetup || !agentStore.isConfigured ? 'setup' : 'chat'
      isPinnedToBottom.value = true
      if (agentStore.isConfigured && agentStore.messages.length === 0) {
        void agentStore.refreshWelcome(false)
      }
      runStageAnimation()
      nextTick(() => {
        bindScrollLayoutObserver()
        pinToBottomInstant()
        if (agentStore.isConfigured) composerInput.value?.focus()
      })
    }
  }
)

watch(
  () => agentStore.pendingComposerDraft,
  (draft) => {
    if (!draft) return
    inputDraft.value = draft
    agentStore.pendingComposerDraft = ''
    nextTick(() => {
      adjustHeight()
      if (agentStore.drawerOpen && activeView.value === 'chat') {
        composerInput.value?.focus()
      }
    })
  }
)

function adjustHeight(): void {
  const el = composerInput.value
  if (!el) return
  const prevHeight = el.style.height || `${textareaHeight.value}px`
  const prevTransition = el.style.transition
  el.style.transition = 'none'
  el.style.height = '22px'
  const measured = Math.min(104, Math.max(22, el.scrollHeight))
  el.style.height = prevHeight
  void el.offsetHeight
  el.style.transition = prevTransition
  textareaHeight.value = measured
  el.style.height = `${measured}px`
}

async function handleSend(customPrompt?: string): Promise<void> {
  const text = (customPrompt ?? inputDraft.value).trim()
  if (!text || agentStore.isStreaming) return
  if (!agentStore.isConfigured) {
    switchView('setup')
    return
  }
  if (!customPrompt) {
    inputDraft.value = ''
    textareaHeight.value = 22
    if (composerInput.value) composerInput.value.style.height = '22px'
  }
  switchView('chat')
  isPinnedToBottom.value = true
  showJumpBottom.value = false
  await agentStore.sendPrompt(text)
  scrollToBottomIfPinned(false)
}

function handleKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void handleSend()
  }
}

function handleGlobalKeydown(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j') {
    e.preventDefault()
    agentStore.toggleDrawer()
  }
}

function openFullSettings(): void {
  router.push({ path: '/settings', query: { category: 'ai' } })
  agentStore.closeDrawer()
}

onMounted(() => {
  void agentStore.init(router)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  stopSmoothFollow()
  if (settleTimer !== null) {
    window.clearTimeout(settleTimer)
    settleTimer = null
  }
  scrollLayoutObserver?.disconnect()
  scrollLayoutObserver = null
  gsapCtx?.revert()
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <RightSideDrawer
    v-model:visible="agentStore.drawerOpen"
    drawer-id="agent"
    :size="drawerSize"
    animate-size
    :reserve-player-space="hasPlayerBar"
    :z-index="1900"
    :frosted="true"
    drawer-class="xiaojiang-drawer"
  >
    <section ref="panelRoot" class="ap-sheet" aria-label="小酱">
      <!-- Progressive Top-to-Bottom Frosted Glass Header (opaque blur at top -> transparent fade at bottom) -->
      <header class="ap-navbar">
        <div class="nav-left">
          <Transition name="ap-nav-swap" mode="out-in">
            <button
              v-if="activeView !== 'chat' && agentStore.isConfigured"
              key="back"
              type="button"
              class="nav-back"
              @click="switchView('chat')"
            >
              <ChevronLeft :size="17" />
              <span>聊天</span>
            </button>

            <div v-else key="title" class="identity">
              <span
                v-if="activeView === 'chat' && agentStore.messages.length > 0"
                class="siri-orb"
                :class="{ active: agentStore.isStreaming }"
                aria-hidden="true"
              ></span>
              <span class="name">小酱</span>
              <span
                v-if="statusLine"
                class="status"
                :class="{ timer: sleepTimerStatus.active }"
                @click="sleepTimerStatus.active && cancelSleepTimer()"
              >
                · {{ statusLine }}
              </span>
            </div>
          </Transition>
        </div>

        <div class="nav-actions">
          <FishCurrencyPill
            v-if="agentStore.config.routeMode === 'managed_proxy' && activeView === 'chat'"
            :amount-text="fishWallet.signedIn ? formatFishAmount(fishWallet.balanceMilli) : '登录'"
            :unit-label="fishWallet.signedIn ? '小鱼干' : ''"
            compact
            clickable
            @click="fishWallet.openWalletModal()"
          />
          <template v-if="agentStore.isConfigured && activeView === 'chat'">
            <ShTooltip v-if="agentStore.messages.length > 0" content="新对话">
              <ShButton
                variant="ghost"
                size="icon-sm"
                aria-label="新对话"
                @click="agentStore.startNewSession()"
              >
                <Plus :size="16" />
              </ShButton>
            </ShTooltip>

            <ShTooltip v-if="agentStore.sessions.length > 0" content="历史对话">
              <ShButton
                variant="ghost"
                size="icon-sm"
                aria-label="历史对话"
                @click="switchView('history')"
              >
                <Clock :size="15" />
              </ShButton>
            </ShTooltip>

            <ShTooltip content="设置">
              <ShButton
                variant="ghost"
                size="icon-sm"
                aria-label="设置"
                @click="switchView('setup', true)"
              >
                <SlidersHorizontal :size="15" />
              </ShButton>
            </ShTooltip>
          </template>

          <ShTooltip :content="drawerSizeLabel">
            <ShButton
              variant="ghost"
              size="icon-sm"
              :aria-label="drawerSizeLabel"
              @click="isExpanded = !isExpanded"
            >
              <Minimize2 v-if="isExpanded" :size="15" />
              <Maximize2 v-else :size="15" />
            </ShButton>
          </ShTooltip>

          <ShTooltip content="关闭">
            <ShButton
              variant="ghost"
              size="icon-sm"
              aria-label="关闭"
              @click="agentStore.closeDrawer()"
            >
              <X :size="16.5" />
            </ShButton>
          </ShTooltip>
        </div>
      </header>

      <!-- Smooth Cross-View Stage (Setup ⇄ History ⇄ Chat) -->
      <Transition :name="viewSlideName" mode="out-in">
        <!-- View 1: Serene Apple Setup Assistant View (anchored top so height morphs expand calmly downward) -->
        <div v-if="activeView === 'setup'" key="setup" class="ap-setup-stage">
          <div class="setup-anchor">
            <div class="hero-orb-wrap ap-anim">
              <div class="hero-orb"></div>
            </div>

            <h3 class="ap-anim">{{ agentStore.isConfigured ? '小酱连接设置' : '你好，我是小酱' }}</h3>
            <p class="hero-sub ap-anim">
              {{
                agentStore.isConfigured
                  ? '随时切换模型服务或调整你的听歌偏好。'
                  : '填入 AI 密钥后，就能用自然语言让我找歌、配歌单和开房一起听。'
              }}
            </p>

            <div class="setup-panel ap-anim">
              <AgentModelConfigPanel :compact="true" @saved="switchView('chat')" />
            </div>

            <button type="button" class="more-prefs-btn ap-anim" @click="openFullSettings">
              <span>更多习惯与安全设置</span>
              <ChevronRight :size="13" />
            </button>
          </div>
        </div>

        <!-- View 2: Apple Inset-Grouped History List -->
        <div v-else-if="activeView === 'history'" key="history" class="ap-history-stage">
          <div class="history-head ap-anim">
            <span>最近对话</span>
            <button
              v-if="agentStore.sessions.length > 0"
              type="button"
              class="clear-btn"
              @click="agentStore.clearAllSessions()"
            >
              清空
            </button>
          </div>

          <div class="history-inset-list ap-anim">
            <div
              v-for="sess in agentStore.sessions"
              :key="sess.id"
              class="history-item"
              :class="{ current: sess.id === agentStore.currentSessionId }"
              @click="
                agentStore.selectSession(sess.id);
                switchView('chat')
              "
            >
              <div class="item-body">
                <div class="item-title">{{ sess.title }}</div>
                <div class="item-time">
                  {{ new Date(sess.updatedAt).toLocaleDateString('zh-CN') }} · {{ sess.messageCount }} 条
                </div>
              </div>
              <button
                type="button"
                class="item-del"
                aria-label="删除"
                @click.stop="agentStore.removeSession(sess.id)"
              >
                <Trash2 :size="13.5" />
              </button>
            </div>
          </div>
        </div>

        <!-- View 3: Primary iMessage / Apple Intelligence Chat -->
        <div v-else key="chat" class="ap-chat-stage">
          <div class="ap-viewport-shell">
            <div
              ref="messagesViewport"
              class="ap-chat-viewport"
              tabindex="-1"
              @wheel.passive="handleViewportWheel"
              @touchstart.passive="handleViewportTouchStart"
              @touchmove.passive="handleViewportTouchMove"
              @pointerdown="handleViewportPointerDown"
              @keydown="handleViewportKeydown"
              @scroll.passive="handleViewportScroll"
            >
              <Transition name="ap-stage-fade" mode="out-in">
                <!-- Empty State -->
                <div v-if="agentStore.messages.length === 0" key="empty" class="ap-empty-chat">
                  <div class="empty-hero ap-anim">
                    <div class="hero-orb"></div>
                    <h3>{{ welcomeHeadline }}</h3>
                    <p>{{ welcomeSubtitle }}</p>
                  </div>

                  <div class="welcome-card-group ap-anim">
                    <div class="suggestion-inset-card">
                      <button
                        v-for="item in suggestions"
                        :key="item.id"
                        type="button"
                        class="suggestion-row"
                        @click="handleSend(item.prompt)"
                      >
                        <span class="row-icon" :style="{ backgroundColor: item.color }">
                          <component :is="item.icon" :size="14" />
                        </span>
                        <span class="row-text">{{ item.title }}</span>
                        <ChevronRight :size="14" class="row-arrow" />
                      </button>
                    </div>

                    <button
                      v-if="agentStore.isConfigured"
                      type="button"
                      class="refresh-welcome-btn"
                      :disabled="agentStore.isRefreshingWelcome"
                      @click="agentStore.refreshWelcome(true)"
                    >
                      <RefreshCw
                        :size="11.5"
                        :class="{ spinning: agentStore.isRefreshingWelcome }"
                      />
                      <span>{{ agentStore.isRefreshingWelcome ? '正在构思新灵感…' : '换一批灵感' }}</span>
                    </button>
                  </div>
                </div>

                <!-- Active Message Stream -->
                <div v-else key="stream" ref="messagesListRef" class="ap-messages-list">
                  <AgentMessageItem
                    v-for="msg in agentStore.messages"
                    :key="msg.id"
                    :message="msg"
                    @decide-approval="
                      ({ toolCallId, decision }) => agentStore.decideApproval(toolCallId, decision)
                    "
                    @submit-user-input="
                      (payload) => agentStore.submitUserInput(payload.toolCallId, payload)
                    "
                    @play-track="(trk) => agentStore.playPreviewTrack(trk)"
                    @open-settings="switchView('setup', true)"
                    @open-wallet="fishWallet.openWalletModal()"
                  />
                </div>
              </Transition>
            </div>

            <!-- Floating Circular Scroll-to-Bottom Orb (anchored inside viewport-shell so it automatically clears follow-up pills!) -->
            <Transition name="ap-orb-pop">
              <button
                v-if="showJumpBottom"
                type="button"
                class="ap-jump-orb"
                aria-label="回到底部"
                title="回到底部"
                @click="jumpToBottom"
              >
                <ArrowDown :size="15" :stroke-width="2.1" />
              </button>
            </Transition>
          </div>

          <!-- Iconic Single-Capsule iMessage Input Bar -->
          <footer ref="composerAreaRef" class="ap-composer-area">
            <!-- Pinned Live Task Progress Dock (never scrolled away by song lists or long prose!) -->
            <ShExpand :open="Boolean(activeTaskPlan)">
              <AgentTaskPlanCard
                v-if="activeTaskPlan"
                :plan="activeTaskPlan.plan"
                :streaming="agentStore.isStreaming"
                @dismiss="dismissedPlanMsgId = activeTaskPlan.messageId"
              />
            </ShExpand>

            <ShExpand
              :open="
                agentStore.messages.length > 0 &&
                !agentStore.isStreaming &&
                activeFollowUps.length > 0
              "
            >
              <div class="ap-pills-row">
                <button
                  v-for="pill in activeFollowUps"
                  :key="pill.label"
                  type="button"
                  class="ap-pill"
                  @click="handleSend(pill.prompt)"
                >
                  {{ pill.label }}
                </button>
              </div>
            </ShExpand>

            <div class="imessage-capsule">
              <textarea
                ref="composerInput"
                v-model="inputDraft"
                rows="1"
                :style="{ height: `${textareaHeight}px` }"
                placeholder="和小酱聊聊音乐…"
                :disabled="agentStore.isStreaming"
                @input="adjustHeight"
                @keydown="handleKeydown"
              ></textarea>

              <Transition name="ap-btn-pop">
                <span v-if="reasoningControlEnabled" class="capsule-reasoning">
                  <AgentReasoningPicker
                    :model-value="agentStore.config.reasoningLevel ?? 'auto'"
                    :profile="agentStore.reasoningProfile"
                    @update:model-value="onReasoningLevelChange"
                  />
                </span>
              </Transition>

              <Transition name="ap-btn-pop" mode="out-in">
                <button
                  v-if="agentStore.isStreaming"
                  key="stop"
                  type="button"
                  class="capsule-send stop"
                  aria-label="停止"
                  @click="agentStore.stopGeneration()"
                >
                  <Square :size="10.5" fill="currentColor" />
                </button>

                <button
                  v-else
                  key="send"
                  type="button"
                  class="capsule-send"
                  :class="{ ready: inputDraft.trim().length > 0 }"
                  :disabled="!inputDraft.trim()"
                  aria-label="发送"
                  @click="handleSend()"
                >
                  <ArrowUp :size="15.5" :stroke-width="2.4" />
                </button>
              </Transition>
            </div>
          </footer>
        </div>
      </Transition>
    </section>
  </RightSideDrawer>
</template>

<style scoped lang="scss">
:global(.xiaojiang-drawer.is-frosted-glass:not(.is-fullscreen-immersive)) {
  background-color: color-mix(in srgb, var(--ap-surface) 85%, transparent);
  backdrop-filter: saturate(180%) blur(28px);
  -webkit-backdrop-filter: saturate(180%) blur(28px);
}

.ap-sheet {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  font-family: var(--ap-font);
  user-select: none;
  color: var(--ap-text);
  background: transparent;
  overflow: hidden;
  -webkit-app-region: no-drag;

  :deep(input),
  :deep(textarea) {
    user-select: text;
  }
}

/**
 * Apple Progressive Blur Top Bar:
 * Floats over scroll content; opaque frosted glass at the top edge, smoothly
 * feathering to 100% transparent at the bottom so scrolling bubbles melt through!
 */
.ap-navbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  height: 62px;
  padding: 0 12px 12px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  pointer-events: none;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background: linear-gradient(
      180deg,
      var(--ap-nav-solid) 0%,
      var(--ap-nav-mid) 56%,
      rgba(0, 0, 0, 0) 100%
    );
    backdrop-filter: saturate(190%) blur(24px);
    -webkit-backdrop-filter: saturate(190%) blur(24px);
    mask-image: linear-gradient(
      to bottom,
      #000000 0%,
      #000000 46%,
      rgba(0, 0, 0, 0.45) 76%,
      transparent 100%
    );
    -webkit-mask-image: linear-gradient(
      to bottom,
      #000000 0%,
      #000000 46%,
      rgba(0, 0, 0, 0.45) 76%,
      transparent 100%
    );
  }
}

.nav-left,
.nav-actions {
  pointer-events: auto;
}

.nav-left {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: center;

  .nav-back {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    margin-left: -6px;
    padding: 4px 8px 4px 4px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--ap-accent);
    font-family: var(--ap-font);
    font-size: 13.5px;
    font-weight: 500;
    cursor: pointer;

    &:hover {
      background: var(--ap-fill-soft);
    }
  }

  .identity {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;

    .name {
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.015em;
      color: var(--ap-text);
      flex-shrink: 0;
    }

    .status {
      font-size: 12px;
      color: var(--ap-text-2);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;

      &.timer {
        color: var(--ap-accent);
        cursor: pointer;
      }
    }
  }
}

.siri-orb {
  width: 19px;
  height: 19px;
  border-radius: 50%;
  flex-shrink: 0;
  background:
    radial-gradient(circle at 30% 28%, #ffffff 0%, rgba(255, 255, 255, 0) 45%),
    conic-gradient(from 140deg, #5ac8fa, #007aff, #af52de, #ff6482, #5ac8fa);
  box-shadow:
    0 2px 8px rgba(0, 122, 255, 0.25),
    inset 0 0 4px rgba(255, 255, 255, 0.65);

  &.active {
    animation: orbSpin 2.4s linear infinite;
  }
}

.hero-orb {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background:
    radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.92) 0%, rgba(255, 255, 255, 0) 48%),
    conic-gradient(from 120deg, #64d2ff, #007aff, #bf5af2, #ff6482, #5ac8fa, #64d2ff);
  box-shadow:
    0 10px 28px rgba(0, 122, 255, 0.22),
    0 2px 8px rgba(191, 90, 242, 0.16),
    inset 0 1px 8px rgba(255, 255, 255, 0.75);
  animation: orbFloat 4.5s ease-in-out infinite;
}

@keyframes orbSpin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes orbFloat {
  0%,
  100% {
    transform: translateY(0) scale(1);
  }
  50% {
    transform: translateY(-4px) scale(1.02);
  }
}

.nav-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

// Smooth View Push/Pop Transitions
.ap-view-push-enter-active,
.ap-view-push-leave-active,
.ap-view-pop-enter-active,
.ap-view-pop-leave-active {
  transition:
    opacity 0.24s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
}
.ap-view-push-enter-from {
  opacity: 0;
  transform: translateX(14px);
}
.ap-view-push-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}
.ap-view-pop-enter-from {
  opacity: 0;
  transform: translateX(-14px);
}
.ap-view-pop-leave-to {
  opacity: 0;
  transform: translateX(10px);
}

.ap-nav-swap-enter-active,
.ap-nav-swap-leave-active,
.ap-stage-fade-enter-active,
.ap-stage-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s cubic-bezier(0.32, 0.72, 0, 1);
}
.ap-nav-swap-enter-from,
.ap-stage-fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.ap-nav-swap-leave-to,
.ap-stage-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.capsule-reasoning {
  display: inline-flex;
  flex-shrink: 0;
}

.ap-btn-pop-enter-active,
.ap-btn-pop-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s cubic-bezier(0.32, 0.72, 0, 1);
}
.ap-btn-pop-enter-from,
.ap-btn-pop-leave-to {
  opacity: 0;
  transform: scale(0.8);
}

.ap-chat-stage {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.ap-viewport-shell {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

// Scroll containers extend all the way under the progressive frosted header
// Reset global `scrollbar-color / scrollbar-width` from base.css so Chromium renders pure trackless floating thumbs (matching PlaylistDrawer)
.ap-setup-stage,
.ap-chat-viewport {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: auto;
  scrollbar-color: auto;

  &::-webkit-scrollbar {
    width: 6px;
  }
  &::-webkit-scrollbar-button {
    display: none;
    width: 0;
    height: 0;
  }
  &::-webkit-scrollbar-track {
    background: transparent;
    margin-block: 58px 8px;
  }
  &::-webkit-scrollbar-thumb {
    border-radius: 4px;
    background: var(--ap-scrollbar-thumb, rgba(91, 91, 91, 0.28));
    transition: background-color 0.2s ease;
  }
  &::-webkit-scrollbar-thumb:hover {
    background: var(--ap-scrollbar-thumb-hover, rgba(91, 91, 91, 0.46));
  }
}

// View 1: Stable Top-Anchored Setup Stage (no vertical bounce when card smoothly expands!)
.ap-setup-stage {
  padding: 64px 22px 28px;
  display: flex;
  flex-direction: column;
}

.setup-anchor {
  padding-top: clamp(14px, 5vh, 44px);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;

  .hero-orb-wrap {
    margin-bottom: 16px;
  }

  h3 {
    margin: 0 0 6px;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--ap-text);
  }

  .hero-sub {
    margin: 0 0 22px;
    max-width: 300px;
    font-size: 13px;
    line-height: 1.5;
    color: var(--ap-text-2);
  }

  .setup-panel {
    width: 100%;
    padding: 16px;
    border-radius: 18px;
    background: var(--ap-card);
    box-shadow:
      inset 0 0 0 0.5px var(--ap-hairline-soft),
      var(--ap-shadow-card);
    text-align: left;
  }

  .more-prefs-btn {
    margin-top: 16px;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    border: 0;
    padding: 4px 10px;
    background: transparent;
    color: var(--ap-text-2);
    font-family: var(--ap-font);
    font-size: 12px;
    cursor: pointer;
    transition: color 0.16s ease;

    &:hover {
      color: var(--ap-accent);
    }
  }
}

// View 2: History
.ap-history-stage {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 60px 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ap-text-2);

  .clear-btn {
    border: 0;
    padding: 2px 6px;
    background: transparent;
    color: var(--ap-accent);
    font-family: var(--ap-font);
    font-size: 12px;
    cursor: pointer;
  }
}

.history-inset-list {
  flex: 0 1 auto;
  min-height: 0;
  border-radius: 14px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline-soft),
    var(--ap-shadow-card);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: auto;
  scrollbar-color: auto;

  &::-webkit-scrollbar {
    width: 6px;
  }
  &::-webkit-scrollbar-button {
    display: none;
    width: 0;
    height: 0;
  }
  &::-webkit-scrollbar-track {
    background: transparent;
    margin-block: 6px;
  }
  &::-webkit-scrollbar-thumb {
    border-radius: 4px;
    background: var(--ap-scrollbar-thumb, rgba(91, 91, 91, 0.28));
    transition: background-color 0.2s ease;
  }
  &::-webkit-scrollbar-thumb:hover {
    background: var(--ap-scrollbar-thumb-hover, rgba(91, 91, 91, 0.46));
  }
}

.history-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  cursor: pointer;
  transition: background-color 0.15s ease;

  &:not(:last-child)::after {
    content: '';
    position: absolute;
    left: 14px;
    right: 0;
    bottom: 0;
    height: 0.5px;
    background: var(--ap-hairline-soft);
  }

  &:hover {
    background: var(--ap-fill-soft);
    .item-del {
      opacity: 1;
    }
  }

  &.current .item-title {
    color: var(--ap-accent);
  }

  .item-body {
    min-width: 0;
    flex: 1;
  }

  .item-title {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--ap-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item-time {
    margin-top: 2px;
    font-size: 11.5px;
    color: var(--ap-text-3);
  }

  .item-del {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--ap-text-3);
    opacity: 0;
    cursor: pointer;
    transition: all 0.14s ease;

    &:hover {
      background: var(--ap-fill);
      color: var(--ap-danger);
    }
  }
}

// View 3: Chat Viewport (top padding lets messages glide smoothly under progressive blur header!)
.ap-chat-viewport {
  padding: 60px 16px 14px;
}

.ap-empty-chat {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 24px;
  padding: 4px 2px 16px;
}

.empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;

  .hero-orb {
    margin-bottom: 6px;
  }

  h3 {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--ap-text);
  }

  p {
    margin: 0;
    font-size: 13px;
    color: var(--ap-text-2);
  }
}

.welcome-card-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.suggestion-inset-card {
  width: 100%;
  border-radius: 16px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline-soft),
    var(--ap-shadow-card);
  overflow: hidden;
}

.refresh-welcome-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ap-text-3);
  font-family: var(--ap-font);
  font-size: 11.5px;
  cursor: pointer;
  transition:
    color 0.16s ease,
    background-color 0.16s ease;

  &:hover:not(:disabled) {
    color: var(--ap-text-2);
    background: var(--ap-fill-soft);
  }

  &:disabled {
    cursor: default;
    opacity: 0.75;
  }

  .spinning {
    animation: orbSpin 1s linear infinite;
  }
}

.suggestion-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 12.5px 14px;
  border: 0;
  background: transparent;
  text-align: left;
  font-family: var(--ap-font);
  cursor: pointer;
  transition: background-color 0.16s ease;

  &:not(:last-child)::after {
    content: '';
    position: absolute;
    left: 52px;
    right: 0;
    bottom: 0;
    height: 0.5px;
    background: var(--ap-hairline-soft);
  }

  &:hover {
    background: var(--ap-fill-soft);
    .row-arrow {
      transform: translateX(2px);
      color: var(--ap-text-2);
    }
  }

  &:active {
    background: var(--ap-fill);
  }

  .row-icon {
    width: 26px;
    height: 26px;
    border-radius: 7px;
    color: #ffffff;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .row-text {
    flex: 1;
    min-width: 0;
    font-size: 13.5px;
    font-weight: 450;
    color: var(--ap-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-arrow {
    color: var(--ap-text-3);
    flex-shrink: 0;
    transition:
      transform 0.16s ease,
      color 0.16s ease;
  }
}

.ap-messages-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 12px;
}

// Floating Circular Scroll-to-Bottom Orb
.ap-jump-orb {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translate3d(-50%, 0, 0) scale(1);
  z-index: 16;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 50%;
  border: 0;
  display: grid;
  place-items: center;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    0 6px 20px rgba(0, 0, 0, 0.14);
  color: var(--ap-text-2);
  cursor: pointer;
  backdrop-filter: saturate(190%) blur(20px);
  -webkit-backdrop-filter: saturate(190%) blur(20px);
  transition:
    color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);

  &:hover {
    color: var(--ap-text);
    background: var(--ap-card-hover);
    transform: translate3d(-50%, -1.5px, 0) scale(1.04);
    box-shadow:
      inset 0 0 0 0.5px var(--ap-hairline),
      0 8px 22px rgba(0, 0, 0, 0.18);
  }

  &:active {
    transform: translate3d(-50%, 0, 0) scale(0.92);
  }
}

.ap-orb-pop-enter-active {
  transition:
    opacity 0.22s ease,
    transform 0.28s cubic-bezier(0.22, 1.28, 0.36, 1);
}

.ap-orb-pop-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.32, 0.72, 0, 1);
}

.ap-orb-pop-enter-from,
.ap-orb-pop-leave-to {
  opacity: 0;
  transform: translate3d(-50%, 10px, 0) scale(0.65);
}

// Bottom Single-Capsule iMessage Input Bar
.ap-composer-area {
  flex-shrink: 0;
  padding: 4px 14px 14px;
  display: flex;
  flex-direction: column;
}

.ap-pills-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-bottom: 8px;
  overflow-x: auto;
  scrollbar-width: none;
  &::-webkit-scrollbar {
    display: none;
  }

  .ap-pill {
    flex-shrink: 0;
    padding: 4.5px 11px;
    border-radius: 999px;
    border: 0;
    background: var(--ap-card);
    box-shadow:
      inset 0 0 0 0.5px var(--ap-hairline-soft),
      0 1px 4px rgba(0, 0, 0, 0.03);
    color: var(--ap-text-2);
    font-family: var(--ap-font);
    font-size: 11.5px;
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;

    &:hover {
      background: var(--ap-card-hover);
      box-shadow:
        inset 0 0 0 0.5px var(--ap-hairline),
        0 2px 6px rgba(0, 0, 0, 0.06);
      color: var(--ap-text);
    }
  }
}

.imessage-capsule {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  min-height: 40px;
  padding: 5px 5px 5px 15px;
  border-radius: 22px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    0 4px 18px rgba(0, 0, 0, 0.045);
  transition:
    background-color 0.18s ease,
    box-shadow 0.18s ease;

  &:focus-within {
    background: var(--ap-card-hover);
    box-shadow:
      inset 0 0 0 1px var(--ap-accent),
      0 0 0 3px var(--ap-ring),
      0 6px 20px rgba(0, 0, 0, 0.06);
  }

  textarea {
    flex: 1;
    min-width: 0;
    min-height: 22px;
    max-height: 104px;
    margin: 4px 0;
    padding: 0;
    border: 0;
    outline: none;
    resize: none;
    background: transparent;
    color: var(--ap-text);
    font-family: var(--ap-font);
    font-size: 13.5px;
    line-height: 1.48;
    transition: height 0.16s cubic-bezier(0.32, 0.72, 0, 1);

    &::placeholder {
      color: var(--ap-text-3);
    }
  }

  .capsule-send {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 0;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    background: var(--ap-fill);
    color: var(--ap-text-3);
    cursor: pointer;
    transition:
      background-color 0.18s ease,
      color 0.18s ease,
      transform 0.15s cubic-bezier(0.16, 1, 0.3, 1);

    &.ready {
      background: var(--ap-accent);
      color: #ffffff;
    }

    &.stop {
      background: var(--ap-text);
      color: var(--ap-card-solid);
    }

    &:active:not(:disabled) {
      transform: scale(0.92);
    }

    &:disabled {
      cursor: default;
    }
  }
}
</style>
