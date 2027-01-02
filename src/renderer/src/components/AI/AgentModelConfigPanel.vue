<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { gsap } from 'gsap'
import { ArrowUpRight, Check, ChevronRight, Lock, RotateCw } from 'lucide-vue-next'
import { useAgentStore } from '@renderer/store/Agent'
import { useFishWalletStore } from '@renderer/store/FishWallet'
import { useAuthStore } from '@renderer/store/Auth'
import { formatFishAmount, type AgentRouteMode } from '@common/fish/types'
import { MessagePlugin } from '@renderer/plugin/notifications'
import {
  AGENT_PROVIDER_PRESETS,
  type AgentModelListResult,
  type AgentProviderId
} from '@common/agent/types'
import FishCurrencyPill from '@renderer/components/fish/FishCurrencyPill.vue'
import ShButton from './ui/ShButton.vue'
import ShExpand from './ui/ShExpand.vue'
import ShInput from './ui/ShInput.vue'
import ShSegmented from './ui/ShSegmented.vue'
import ShSelect from './ui/ShSelect.vue'
import ShSmoothSize from './ui/ShSmoothSize.vue'
import ShSwitch from './ui/ShSwitch.vue'

const props = withDefaults(
  defineProps<{
    compact?: boolean
  }>(),
  {
    compact: false
  }
)

const emit = defineEmits<{
  (e: 'saved'): void
}>()

const agentStore = useAgentStore()
const fishWallet = useFishWalletStore()
const authStore = useAuthStore()

const routeModeOptions = [
  { value: 'managed_proxy', label: '澜音官方' },
  { value: 'custom_byok', label: '自带 Key' }
]

const KEY_PORTAL_LINKS: Partial<Record<AgentProviderId, { url: string; label: string }>> = {
  deepseek: {
    url: 'https://platform.deepseek.com/api_keys',
    label: '获取 DeepSeek 密钥'
  },
  siliconflow: {
    url: 'https://cloud.siliconflow.cn/account/ak',
    label: '领取硅基流动免费密钥'
  },
  openai: {
    url: 'https://platform.openai.com/api-keys',
    label: '获取 OpenAI Key'
  },
  google: {
    url: 'https://aistudio.google.com/app/apikey',
    label: '获取 Gemini Key'
  },
  anthropic: {
    url: 'https://console.anthropic.com/settings/keys',
    label: '获取 Claude Key'
  },
  openrouter: {
    url: 'https://openrouter.ai/keys',
    label: '获取 OpenRouter Key'
  }
}

const topSegmentOptions = computed(() => [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'siliconflow', label: '硅基流动' },
  { value: 'more', label: props.compact ? '更多' : '其他' }
])

const extraProviderOptions = (
  ['openai', 'google', 'anthropic', 'openrouter', 'ollama', 'custom'] as AgentProviderId[]
).map((id) => ({
  value: id,
  label: AGENT_PROVIDER_PRESETS[id].label
}))

const showAdvanced = ref(false)
const saving = ref(false)
const testing = ref(false)
const testPassedFlash = ref(false)
const keyBoxRef = ref<HTMLElement | null>(null)
let flashTimer: number | null = null

const draft = reactive({
  routeMode: (agentStore.config.routeMode ?? 'custom_byok') as AgentRouteMode,
  managedModelKey: agentStore.config.managedModelKey || 'ceru-deepseek-v4',
  managedModelName: agentStore.config.managedModelName || 'DeepSeek V4 (极速)',
  provider: agentStore.config.provider as AgentProviderId,
  apiKey: agentStore.config.apiKey || '',
  baseURL: agentStore.config.baseURL || '',
  model: agentStore.config.model || '',
  temperature: agentStore.config.temperature ?? 0.55,
  maxSteps: agentStore.config.maxSteps ?? 14,
  customInstructions: agentStore.config.customInstructions || '',
  searxngUrl: agentStore.config.searxngUrl || '',
  showTopbarEntry: agentStore.config.showTopbarEntry !== false
})

watch(
  () => agentStore.config,
  (cfg) => {
    draft.routeMode = (cfg.routeMode ?? 'custom_byok') as AgentRouteMode
    draft.managedModelKey = cfg.managedModelKey || 'ceru-deepseek-v4'
    draft.managedModelName = cfg.managedModelName || 'DeepSeek V4 (极速)'
    draft.provider = cfg.provider
    draft.apiKey = cfg.apiKey || ''
    draft.baseURL = cfg.baseURL || ''
    draft.model = cfg.model || ''
    draft.temperature = cfg.temperature ?? 0.55
    draft.maxSteps = cfg.maxSteps ?? 14
    draft.customInstructions = cfg.customInstructions || ''
    draft.searxngUrl = cfg.searxngUrl || ''
    draft.showTopbarEntry = cfg.showTopbarEntry !== false
  },
  { deep: true }
)

const isManagedMode = computed(() => draft.routeMode === 'managed_proxy')

onMounted(() => {
  fishWallet.ensureInitialized()
})

function onRouteModeChange(mode: string): void {
  draft.routeMode = mode === 'managed_proxy' ? 'managed_proxy' : 'custom_byok'
  if (draft.routeMode === 'managed_proxy') {
    fishWallet.ensureInitialized()
    const picked = fishWallet.findModel(draft.managedModelKey) ?? fishWallet.activeModels[0]
    if (picked) {
      draft.managedModelKey = picked.modelKey
      draft.managedModelName = picked.displayName
    }
  }
}

function selectManagedModel(modelKey: string, displayName: string): void {
  draft.managedModelKey = modelKey
  draft.managedModelName = displayName
}

const isExtraProvider = computed(
  () => draft.provider !== 'deepseek' && draft.provider !== 'siliconflow'
)

const activeTopSegment = computed(() => (isExtraProvider.value ? 'more' : draft.provider))

const currentPreset = computed(
  () => AGENT_PROVIDER_PRESETS[draft.provider] ?? AGENT_PROVIDER_PRESETS.deepseek
)

const currentPortal = computed(() => KEY_PORTAL_LINKS[draft.provider] ?? null)

const effectiveModelName = computed(
  () => draft.model.trim() || currentPreset.value.defaultModel || '默认模型'
)

// ==================== 实时模型列表（官方 GET /models） ====================
const MODEL_PILL_LIMIT = 12
const modelList = ref<AgentModelListResult | null>(null)
const modelsLoading = ref(false)
let modelFetchSeq = 0
let modelFetchTimer: number | null = null

async function loadModels(force = false): Promise<void> {
  const seq = ++modelFetchSeq
  modelsLoading.value = true
  try {
    const res = await agentStore.listModels(
      {
        provider: draft.provider,
        apiKey: draft.apiKey.trim(),
        baseURL: draft.baseURL.trim() || currentPreset.value.defaultBaseURL
      },
      force
    )
    if (seq === modelFetchSeq) modelList.value = res
  } catch {
    // IPC 本身失败时保留上一次结果
  } finally {
    if (seq === modelFetchSeq) modelsLoading.value = false
  }
}

// 只在展开「高级连接参数」时拉；改 Key/地址时防抖 500ms，避免每敲一个字符打一次接口
watch(
  () => [showAdvanced.value, draft.provider, draft.apiKey, draft.baseURL] as const,
  ([open], prev) => {
    if (!open) return
    if (modelFetchTimer !== null) window.clearTimeout(modelFetchTimer)
    const providerChanged = !prev || prev[1] !== draft.provider || !prev[0]
    if (providerChanged) modelList.value = null
    modelFetchTimer = window.setTimeout(() => void loadModels(), providerChanged ? 0 : 500)
  }
)

const visibleModelPills = computed(() => {
  const ids = modelList.value
    ? modelList.value.models.map((m) => m.id)
    : currentPreset.value.suggestedModels
  const q = draft.model.trim().toLowerCase()
  // 输入框里已是完整模型名时不过滤，方便横向对比切换
  const filtered = q && !ids.includes(draft.model.trim()) ? ids.filter((id) => id.toLowerCase().includes(q)) : ids
  return filtered.slice(0, MODEL_PILL_LIMIT)
})

const modelListHint = computed(() => {
  if (modelsLoading.value && !modelList.value) return '正在从官方获取模型列表…'
  const res = modelList.value
  if (!res) return ''
  if (res.source === 'live') {
    const total = res.models.length
    return total > MODEL_PILL_LIMIT
      ? `官方实时列表 · 共 ${total} 个，输入关键字筛选`
      : `官方实时列表 · 共 ${total} 个`
  }
  return `预置推荐（${res.error || '实时列表不可用'}）`
})

const currentModelMissing = computed(
  () =>
    modelList.value?.source === 'live' &&
    Boolean(draft.model.trim()) &&
    !modelList.value.models.some((m) => m.id === draft.model.trim())
)

function shakeKeyField(): void {
  const el = keyBoxRef.value
  if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  gsap.killTweensOf(el)
  gsap.fromTo(
    el,
    { x: -6 },
    {
      x: 0,
      duration: 0.42,
      ease: 'elastic.out(1.2, 0.3)',
      clearProps: 'transform'
    }
  )
}

function selectProvider(id: string): void {
  const nextId = id as AgentProviderId
  draft.provider = nextId
  const saved = agentStore.config.profiles?.[nextId]
  const preset = AGENT_PROVIDER_PRESETS[nextId]
  draft.apiKey = saved?.apiKey ?? ''
  draft.baseURL = saved?.baseURL || preset.defaultBaseURL
  draft.model = saved?.model || preset.defaultModel
  testPassedFlash.value = false
  if (nextId === 'custom') showAdvanced.value = true
}

function onTopSegmentChange(seg: string): void {
  if (seg === 'more') {
    if (!isExtraProvider.value) selectProvider('openai')
  } else {
    selectProvider(seg)
  }
}

async function onToggleTopbar(nextVal: boolean): Promise<void> {
  draft.showTopbarEntry = nextVal
  try {
    await agentStore.updateConfig({ showTopbarEntry: nextVal })
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '更新标题栏开关失败')
  }
}

function openExternalUrl(url: string): void {
  void agentStore.openExternalLink(url)
}

async function handleSave(): Promise<void> {
  if (isManagedMode.value) {
    const picked = fishWallet.findModel(draft.managedModelKey)
    if (!draft.managedModelKey.trim()) {
      MessagePlugin.warning('请选择一个澜音官方模型')
      return
    }
    saving.value = true
    try {
      await agentStore.updateConfig({
        routeMode: 'managed_proxy',
        managedModelKey: draft.managedModelKey.trim(),
        managedModelName: picked?.displayName || draft.managedModelName.trim(),
        customInstructions: draft.customInstructions,
        showTopbarEntry: draft.showTopbarEntry
      })
      MessagePlugin.success('已切换至澜音官方')
      emit('saved')
    } catch (error) {
      MessagePlugin.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      saving.value = false
    }
    return
  }
  if (currentPreset.value.requiresApiKey && !draft.apiKey.trim()) {
    shakeKeyField()
    MessagePlugin.warning(`请先填入 ${currentPreset.value.label} 的密钥`)
    return
  }
  saving.value = true
  try {
    await agentStore.updateConfig({
      routeMode: 'custom_byok',
      provider: draft.provider,
      apiKey: draft.apiKey.trim(),
      baseURL: draft.baseURL.trim() || currentPreset.value.defaultBaseURL,
      model: draft.model.trim() || currentPreset.value.defaultModel,
      temperature: draft.temperature,
      maxSteps: draft.maxSteps,
      customInstructions: draft.customInstructions,
      searxngUrl: draft.searxngUrl.trim(),
      showTopbarEntry: draft.showTopbarEntry
    })
    MessagePlugin.success('已加密保存到本地，小酱随时待命')
    emit('saved')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleTest(): Promise<void> {
  if (currentPreset.value.requiresApiKey && !draft.apiKey.trim()) {
    shakeKeyField()
    MessagePlugin.warning('请先粘贴密钥后再测试连接')
    return
  }
  testing.value = true
  testPassedFlash.value = false
  try {
    const res = await agentStore.testConnection({
      provider: draft.provider,
      apiKey: draft.apiKey.trim(),
      baseURL: draft.baseURL.trim() || currentPreset.value.defaultBaseURL,
      model: draft.model.trim() || currentPreset.value.defaultModel
    })
    if (res.ok) {
      testPassedFlash.value = true
      if (flashTimer) window.clearTimeout(flashTimer)
      flashTimer = window.setTimeout(() => {
        testPassedFlash.value = false
      }, 2400)
      MessagePlugin.success(`连接顺畅（${res.latencyMs}ms）`)
    } else {
      shakeKeyField()
      MessagePlugin.error(res.error || '连接未通过，请核对密钥是否正确')
    }
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <!-- Mode A: Minimalist Apple Setup Sheet inside Drawer -->
  <ShSmoothSize v-if="props.compact">
    <div class="ap-compact-setup">
      <ShSegmented
        :model-value="draft.routeMode"
        :options="routeModeOptions"
        block
        @update:model-value="onRouteModeChange"
      />

      <template v-if="isManagedMode">
        <div class="managed-compact-wallet">
          <FishCurrencyPill
            :amount-text="fishWallet.signedIn ? formatFishAmount(fishWallet.balanceMilli) : '未登录'"
            :unit-label="fishWallet.signedIn ? '小鱼干' : ''"
            compact
            clickable
            @click="fishWallet.openWalletModal()"
          />
          <button
            type="button"
            class="apple-link"
            @click="fishWallet.signedIn ? fishWallet.openWalletModal() : authStore.login()"
          >
            {{ fishWallet.signedIn ? '去充值 / 明细' : '立即登录' }}
          </button>
        </div>

        <div class="managed-model-list compact">
          <button
            v-for="m in fishWallet.models"
            :key="m.modelKey"
            type="button"
            class="managed-model-card"
            :class="{ active: draft.managedModelKey === m.modelKey, disabled: !m.enabled }"
            :disabled="!m.enabled"
            @click="selectManagedModel(m.modelKey, m.displayName)"
          >
            <div class="mm-top">
              <span class="mm-name">{{ m.displayName }}</span>
              <span class="mm-price">{{ m.estimatedPerTurnLabel }}</span>
            </div>
            <span class="mm-desc">{{ m.enabled ? m.description : m.maintenanceMessage || '维护中' }}</span>
          </button>
        </div>

        <div class="compact-cta">
          <ShButton variant="brand" size="lg" block :loading="saving" @click="handleSave">
            使用所选模型
          </ShButton>
        </div>
      </template>

      <template v-else>
      <ShSegmented
        :model-value="activeTopSegment"
        :options="topSegmentOptions"
        block
        @update:model-value="onTopSegmentChange"
      />

      <ShExpand :open="isExtraProvider">
        <div class="expand-slot">
          <ShSelect
            :model-value="draft.provider"
            :options="extraProviderOptions"
            placeholder="选择服务"
            @update:model-value="selectProvider"
          />
        </div>
      </ShExpand>

      <Transition name="ap-swap" mode="out-in">
        <div v-if="currentPreset.requiresApiKey" key="key" ref="keyBoxRef" class="compact-key-block">
          <ShInput
            v-model="draft.apiKey"
            type="password"
            clearable
            :placeholder="`粘贴 ${currentPreset.label} API Key`"
          />
          <div class="compact-helper">
            <span class="local-note">密钥已加密保存在本机</span>
            <button
              v-if="currentPortal"
              type="button"
              class="apple-link"
              @click="openExternalUrl(currentPortal.url)"
            >
              <span>{{ currentPortal.label }}</span>
              <ArrowUpRight :size="12" />
            </button>
          </div>
        </div>

        <p v-else key="local" class="ollama-note">
          本地模型免密钥，请保持 Ollama 或 LM Studio 运行中。
        </p>
      </Transition>

      <div class="ap-disclosure">
        <button
          type="button"
          class="disclosure-trigger"
          @click="showAdvanced = !showAdvanced"
        >
          <ChevronRight :size="13" class="chev" :class="{ open: showAdvanced }" />
          <span>听歌偏好与高级选项</span>
        </button>

        <ShExpand :open="showAdvanced">
          <div class="disclosure-body">
            <ShInput
              v-model="draft.customInstructions"
              clearable
              placeholder="听歌偏好，如：喜欢周杰伦和日系摇滚"
            />
            <ShInput
              v-model="draft.model"
              :placeholder="currentPreset.defaultModel || '模型名称'"
            />
            <ShInput
              v-if="draft.provider === 'custom' || draft.provider === 'ollama'"
              v-model="draft.baseURL"
              :placeholder="currentPreset.defaultBaseURL || '接口地址 Base URL'"
            />
            <ShInput
              v-model="draft.searxngUrl"
              clearable
              placeholder="自建 SearXNG 搜索地址（可选，如 http://127.0.0.1:8080）"
            />
          </div>
        </ShExpand>
      </div>

      <div class="compact-cta">
        <ShButton variant="brand" size="lg" block :loading="saving" @click="handleSave">
          {{ agentStore.isConfigured ? '完成' : '继续' }}
        </ShButton>

        <button
          type="button"
          class="subtle-test-btn"
          :class="{ ok: testPassedFlash }"
          :disabled="testing"
          @click="handleTest"
        >
          <Transition name="ap-swap" mode="out-in">
            <span v-if="testing" key="ing">正在验证连接…</span>
            <span v-else-if="testPassedFlash" key="ok" class="ok-inline">
              <Check :size="12.5" />
              已连通
            </span>
            <span v-else key="idle">测试连接</span>
          </Transition>
        </button>
      </div>
      </template>
    </div>
  </ShSmoothSize>

  <!-- Mode B: Self-Contained macOS Sequoia System Settings Inset Grouped Card -->
  <ShSmoothSize v-else>
    <div class="ap-inset-group">
      <!-- Route Mode Switcher -->
      <div class="ap-row">
        <div class="row-label">
          <span class="title">模型来源</span>
          <span class="sub">澜音官方开箱即用，按用量扣小鱼干；自带 Key 免费直连</span>
        </div>
        <div class="row-control">
          <ShSegmented
            :model-value="draft.routeMode"
            :options="routeModeOptions"
            @update:model-value="onRouteModeChange"
          />
        </div>
      </div>

      <template v-if="isManagedMode">
        <div class="ap-row has-top-line">
          <div class="row-label">
            <span class="title">小鱼干余额</span>
            <span class="sub">
              {{
                !fishWallet.signedIn
                  ? '使用澜音官方模型需先登录并充值小鱼干'
                  : fishWallet.hasSufficientBalance
                    ? '余额充足，可随时和小酱对话与联网搜索'
                    : '新账号无免费赠送，充值后即可开启对话'
              }}
            </span>
          </div>
          <div class="row-control managed-wallet-ctrl">
            <FishCurrencyPill
              :amount-text="fishWallet.signedIn ? formatFishAmount(fishWallet.balanceMilli) : '未登录'"
              :unit-label="fishWallet.signedIn ? '小鱼干' : ''"
              clickable
              @click="fishWallet.openWalletModal()"
            />
            <ShButton
              variant="secondary"
              size="sm"
              @click="fishWallet.signedIn ? fishWallet.openWalletModal() : authStore.login()"
            >
              {{ fishWallet.signedIn ? '充值 / 账本' : '登录账号' }}
            </ShButton>
          </div>
        </div>

        <div class="ap-row has-top-line managed-models-row">
          <div class="row-label">
            <span class="title">澜音官方模型</span>
            <span class="sub">
              无需配置密钥，按实际对话与缓存用量计费<template v-if="fishWallet.managedSearchEnabled"> · 已接入官方联网搜索，约 {{ formatFishAmount(fishWallet.searchCostMilli, 3) }} 小鱼干/次（空结果免费）</template>
            </span>
          </div>
          <div class="managed-model-list">
            <button
              v-for="m in fishWallet.models"
              :key="m.modelKey"
              type="button"
              class="managed-model-card"
              :class="{ active: draft.managedModelKey === m.modelKey, disabled: !m.enabled }"
              :disabled="!m.enabled"
              @click="selectManagedModel(m.modelKey, m.displayName)"
            >
              <div class="mm-top">
                <span class="mm-name">{{ m.displayName }}</span>
                <span class="mm-price">{{ m.estimatedPerTurnLabel }}</span>
              </div>
              <span class="mm-desc">{{ m.enabled ? m.description : m.maintenanceMessage || '维护中' }}</span>
            </button>
          </div>
        </div>

        <div class="ap-row has-top-line">
          <div class="row-label">
            <span class="title">听歌口味偏好</span>
            <span class="sub">小酱推歌和组歌单时会参考你的喜好</span>
          </div>
          <div class="row-control wide">
            <ShInput
              v-model="draft.customInstructions"
              clearable
              placeholder="例如：偏爱周杰伦、日音与爵士，不听 DJ 慢摇"
            />
          </div>
        </div>

        <div class="ap-row has-top-line">
          <div class="row-label">
            <span class="title">在标题栏显示小酱</span>
            <span class="sub">关闭后仍可随时按 Ctrl + J 呼出</span>
          </div>
          <div class="row-control">
            <ShSwitch
              :model-value="draft.showTopbarEntry"
              @update:model-value="onToggleTopbar"
            />
          </div>
        </div>

        <div class="ap-card-footer has-top-line">
          <span class="vault-hint">
            <Lock :size="12" />
            <span>仅使用当前登录凭证，不在本地保存密钥</span>
          </span>
          <div class="footer-btns">
            <ShButton variant="brand" size="sm" :loading="saving" @click="handleSave">
              保存设置
            </ShButton>
          </div>
        </div>
      </template>

      <template v-else>
      <!-- Row 1: Service Segmented -->
      <div class="ap-row has-top-line">
        <div class="row-label">
          <span class="title">智能服务</span>
          <span class="sub">推荐使用 DeepSeek 或硅基流动（国内直连）</span>
        </div>
        <div class="row-control">
          <ShSegmented
            :model-value="activeTopSegment"
            :options="topSegmentOptions"
            @update:model-value="onTopSegmentChange"
          />
        </div>
      </div>

      <!-- Row 1b: Extra Provider Dropdown -->
      <ShExpand :open="isExtraProvider">
        <div class="ap-row has-top-line">
          <div class="row-label">
            <span class="title">服务提供商</span>
          </div>
          <div class="row-control wide">
            <ShSelect
              :model-value="draft.provider"
              :options="extraProviderOptions"
              @update:model-value="selectProvider"
            />
          </div>
        </div>
      </ShExpand>

      <!-- Row 2: API Key -->
      <ShExpand :open="currentPreset.requiresApiKey">
        <div ref="keyBoxRef" class="ap-row has-top-line">
          <div class="row-label">
            <span class="title">API 密钥</span>
            <span class="sub">
              使用本机安全存储加密保存
              <button
                v-if="currentPortal"
                type="button"
                class="apple-link inline"
                @click="openExternalUrl(currentPortal.url)"
              >
                <span>· {{ currentPortal.label }}</span>
                <ArrowUpRight :size="11.5" />
              </button>
            </span>
          </div>
          <div class="row-control wide">
            <ShInput
              v-model="draft.apiKey"
              type="password"
              clearable
              :placeholder="`粘贴 ${currentPreset.label} Key`"
            />
          </div>
        </div>
      </ShExpand>

      <!-- Row 3: Music Taste -->
      <div class="ap-row has-top-line">
        <div class="row-label">
          <span class="title">听歌口味偏好</span>
          <span class="sub">小酱推歌和组歌单时会参考你的喜好</span>
        </div>
        <div class="row-control wide">
          <ShInput
            v-model="draft.customInstructions"
            clearable
            placeholder="例如：偏爱周杰伦、日音与爵士，不听 DJ 慢摇"
          />
        </div>
      </div>

      <!-- Row 4: Titlebar Icon Toggle (instant auto-save!) -->
      <div class="ap-row has-top-line">
        <div class="row-label">
          <span class="title">在标题栏显示小酱</span>
          <span class="sub">关闭后仍可随时按 Ctrl + J 呼出</span>
        </div>
        <div class="row-control">
          <ShSwitch
            :model-value="draft.showTopbarEntry"
            @update:model-value="onToggleTopbar"
          />
        </div>
      </div>

      <!-- Row 5: Integrated Disclosure Row for Model & Base URL -->
      <button
        type="button"
        class="ap-row-disclosure has-top-line"
        @click="showAdvanced = !showAdvanced"
      >
        <div class="disc-left">
          <span class="title">高级连接参数</span>
          <span class="sub">当前模型：{{ effectiveModelName }}</span>
        </div>
        <ChevronRight :size="15" class="disc-chev" :class="{ open: showAdvanced }" />
      </button>

      <ShExpand :open="showAdvanced">
        <div>
          <div class="ap-row has-top-line sub-tint">
            <div class="row-label">
              <span class="title">模型名称</span>
              <div class="model-source">
                <span :class="{ warn: currentModelMissing }">{{
                  currentModelMissing ? '当前模型不在官方列表中，可能已下线' : modelListHint
                }}</span>
                <button
                  type="button"
                  class="refresh-btn"
                  :class="{ spinning: modelsLoading }"
                  title="重新获取"
                  :disabled="modelsLoading"
                  @click="loadModels(true)"
                >
                  <RotateCw :size="11" />
                </button>
              </div>
              <TransitionGroup v-if="visibleModelPills.length" tag="div" name="pill" class="preset-pills">
                <button
                  v-for="m in visibleModelPills"
                  :key="m"
                  type="button"
                  class="mini-pill"
                  :class="{ active: effectiveModelName === m }"
                  @click="draft.model = m"
                >
                  {{ m }}
                </button>
              </TransitionGroup>
            </div>
            <div class="row-control wide">
              <ShInput
                v-model="draft.model"
                :placeholder="currentPreset.defaultModel || '输入模型名称'"
              />
            </div>
          </div>

          <div class="ap-row has-top-line sub-tint">
            <div class="row-label">
              <span class="title">接口地址</span>
              <span class="sub">留空即使用官方默认地址</span>
            </div>
            <div class="row-control wide">
              <ShInput
                v-model="draft.baseURL"
                :placeholder="currentPreset.defaultBaseURL || 'https://api.example.com/v1'"
              />
            </div>
          </div>

          <div class="ap-row has-top-line sub-tint">
            <div class="row-label">
              <span class="title">自建 SearXNG 搜索后端</span>
              <span class="sub">可选；留空使用内置零密钥多引擎瀑布流，填入后优先走自建实例</span>
            </div>
            <div class="row-control wide">
              <ShInput
                v-model="draft.searxngUrl"
                clearable
                placeholder="如 http://127.0.0.1:8080（留空即可免配置使用）"
              />
            </div>
          </div>
        </div>
      </ShExpand>

      <!-- Card Footer Bar (keeps Test & Save anchored cleanly inside the card!) -->
      <div class="ap-card-footer has-top-line">
        <span class="vault-hint">
          <Lock :size="12" />
          <span>密钥通过系统安全存储加密保存在本机</span>
        </span>
        <div class="footer-btns">
          <ShButton variant="secondary" size="sm" :loading="testing" @click="handleTest">
            {{ testPassedFlash ? '✓ 已连通' : '测试连接' }}
          </ShButton>
          <ShButton variant="brand" size="sm" :loading="saving" @click="handleSave">
            保存设置
          </ShButton>
        </div>
      </div>
      </template>
    </div>
  </ShSmoothSize>
</template>

<style scoped lang="scss">
.ap-compact-setup {
  display: flex;
  flex-direction: column;
  gap: 13px;
  width: 100%;
  font-family: var(--ap-font);
}

.expand-slot {
  padding-top: 1px;
}

.compact-key-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.compact-helper {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 3px;

  .local-note {
    font-size: 11.5px;
    color: var(--ap-text-3);
  }
}

.apple-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ap-accent);
  font-family: var(--ap-font);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }

  &.inline {
    font-size: 11.5px;
    margin-left: 3px;
  }
}

.ollama-note {
  margin: 0;
  padding: 10px 12px;
  border-radius: 11px;
  background: var(--ap-fill-soft);
  color: var(--ap-text-2);
  font-size: 12px;
  text-align: center;
}

.ap-disclosure {
  display: flex;
  flex-direction: column;

  .disclosure-trigger {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    width: fit-content;
    padding: 2px 0;
    border: 0;
    background: transparent;
    color: var(--ap-text-2);
    font-family: var(--ap-font);
    font-size: 12px;
    cursor: pointer;
    transition: color 0.16s ease;

    &:hover {
      color: var(--ap-text);
    }

    .chev {
      transition: transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
      &.open {
        transform: rotate(90deg);
      }
    }
  }

  .disclosure-body {
    display: flex;
    flex-direction: column;
    gap: 9px;
    padding-top: 10px;
  }
}

.compact-cta {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  margin-top: 2px;

  .subtle-test-btn {
    height: 22px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    padding: 0 10px;
    background: transparent;
    color: var(--ap-text-2);
    font-family: var(--ap-font);
    font-size: 12px;
    cursor: pointer;
    transition: color 0.18s ease;

    &:hover:not(:disabled) {
      color: var(--ap-accent);
    }

    &.ok {
      color: var(--ap-success);
    }

    &:disabled {
      opacity: 0.55;
    }

    .ok-inline {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
  }
}

.ap-swap-enter-active,
.ap-swap-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s cubic-bezier(0.32, 0.72, 0, 1);
}
.ap-swap-enter-from {
  opacity: 0;
  transform: translateY(3px);
}
.ap-swap-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}

// macOS System Settings Inset Grouped Card
.ap-inset-group {
  border-radius: 14px;
  background: var(--ap-card);
  box-shadow:
    inset 0 0 0 0.5px var(--ap-hairline),
    var(--ap-shadow-card);
  overflow: hidden;
  font-family: var(--ap-font);
}

.ap-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 18px;

  &.sub-tint {
    background: var(--ap-fill-soft);
  }

  &.has-top-line::before {
    content: '';
    position: absolute;
    left: 18px;
    right: 0;
    top: 0;
    height: 0.5px;
    background: var(--ap-hairline);
  }

  .row-label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;

    .title {
      font-size: 13.5px;
      font-weight: 500;
      color: var(--ap-text);
    }

    .sub {
      font-size: 12px;
      color: var(--ap-text-2);
    }
  }

  .row-control {
    flex-shrink: 0;

    &.wide {
      width: min(310px, 50%);
    }
  }
}

.ap-row-disclosure {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 12px 18px;
  border: 0;
  background: transparent;
  text-align: left;
  font-family: var(--ap-font);
  cursor: pointer;
  transition: background-color 0.16s ease;

  &.has-top-line::before {
    content: '';
    position: absolute;
    left: 18px;
    right: 0;
    top: 0;
    height: 0.5px;
    background: var(--ap-hairline);
  }

  &:hover {
    background: var(--ap-fill-soft);
  }

  .disc-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;

    .title {
      font-size: 13.5px;
      font-weight: 500;
      color: var(--ap-text);
    }

    .sub {
      font-size: 12px;
      color: var(--ap-text-2);
    }
  }

  .disc-chev {
    color: var(--ap-text-3);
    transition: transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
    &.open {
      transform: rotate(90deg);
    }
  }
}

.ap-card-footer {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 18px;
  background: var(--ap-fill-soft);

  &.has-top-line::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 0.5px;
    background: var(--ap-hairline);
  }

  .vault-hint {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--ap-text-2);
  }

  .footer-btns {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }
}

.preset-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px;

  .mini-pill {
    padding: 2px 9px;
    border-radius: 999px;
    border: 0;
    background: var(--ap-card);
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
    color: var(--ap-text-2);
    font-family: var(--ap-font);
    font-size: 11px;
    cursor: pointer;
    transition: all 0.15s ease;

    &:hover,
    &.active {
      background: var(--ap-accent-soft);
      color: var(--ap-accent);
      font-weight: 500;
    }
  }
}

.model-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  color: var(--ap-text-3);

  .warn {
    color: var(--ap-warning);
  }

  .refresh-btn {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--ap-text-3);
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;

    &:hover:not(:disabled) {
      background: var(--ap-fill);
      color: var(--ap-text);
    }

    &.spinning svg {
      animation: apSpin 0.8s linear infinite;
    }
  }
}

.pill-enter-active,
.pill-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.pill-enter-from,
.pill-leave-to {
  opacity: 0;
  transform: scale(0.92);
}

@keyframes apSpin {
  to {
    transform: rotate(360deg);
  }
}

.managed-compact-wallet {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.managed-wallet-ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
}

.managed-models-row {
  flex-direction: column;
  align-items: stretch !important;
  gap: 10px;
}

.managed-model-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;

  &.compact {
    grid-template-columns: 1fr;
  }
}

.managed-model-card {
  appearance: none;
  text-align: left;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--ap-card-sub, rgba(0, 0, 0, 0.03));
  border: 1px solid var(--ap-hairline, rgba(0, 0, 0, 0.08));
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: inherit;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;

  &:hover:not(:disabled) {
    border-color: rgba(242, 107, 78, 0.5);
  }

  &.active {
    border-color: #f26b4e;
    background: rgba(250, 142, 115, 0.09);
  }

  &.disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .mm-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .mm-name {
    font-size: 13px;
    font-weight: 600;
  }

  .mm-price {
    font-size: 11px;
    font-weight: 600;
    color: #d9623f;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .mm-desc {
    font-size: 11.5px;
    color: var(--ap-text-2, #667085);
    line-height: 1.4;
  }
}

@media (max-width: 640px) {
  .ap-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;

    .row-control.wide {
      width: 100%;
    }
  }
}
</style>
