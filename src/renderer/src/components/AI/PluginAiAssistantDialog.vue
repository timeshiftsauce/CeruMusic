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
  AlertCircle,
  Check,
  Copy,
  Eye,
  Pencil,
  RefreshCw,
  Settings,
  Sparkles,
  Square,
  X
} from 'lucide-vue-next'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { useAgentStore } from '@renderer/store/Agent'
import { MessagePlugin } from '@renderer/plugin/notifications'
import AgentStreamProse from './ui/AgentStreamProse.vue'
import './ui/shadcn.scss'

export interface PluginAiDialogSession {
  title?: string
  description?: string
  prompt: string
  system?: string
  temperature?: number
  maxOutputChars?: number
  confirmText?: string
  editable?: boolean
  pluginName?: string
}

const props = defineProps<{
  session: PluginAiDialogSession | null
}>()

const emit = defineEmits<{
  (e: 'resolve', result: { accepted: boolean; text: string; model: string }): void
}>()

const router = useRouter()
const agentStore = useAgentStore()

const isStreaming = ref(false)
const activeStreamId = ref('')
const outputText = ref('')
const editedText = ref('')
const isEditing = ref(false)
const activeModel = ref('')
const errorMessage = ref('')
const copied = ref(false)
const scrollViewportRef = ref<HTMLElement | null>(null)

let unsubStream: (() => void) | null = null
let copyResetTimer: number | null = null

const isOpen = computed(() => Boolean(props.session))
const dialogTitle = computed(() => props.session?.title?.trim() || 'AI 智能助手')
const confirmLabel = computed(() => {
  const custom = props.session?.confirmText
  return typeof custom === 'string' && custom.trim() ? custom.trim() : '采纳结果'
})
const finalResultText = computed(() =>
  props.session?.editable && isEditing.value ? editedText.value : outputText.value
)
const providerBadge = computed(() => {
  const label = agentStore.currentProviderPreset?.label || agentStore.config.provider || 'AI'
  const model = activeModel.value || agentStore.config.model || ''
  return model ? `${label} · ${model}` : label
})

function scrollToLatest(): void {
  nextTick(() => {
    const el = scrollViewportRef.value
    if (!el || isEditing.value) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    if (dist < 140) {
      el.scrollTop = el.scrollHeight
    }
  })
}

async function stopActiveStream(): Promise<void> {
  const sid = activeStreamId.value
  activeStreamId.value = ''
  isStreaming.value = false
  if (sid) {
    await desktopBridge.api?.ai?.cancelDialogStream?.(sid).catch(() => {})
  }
}

function bindStreamListener(): void {
  if (unsubStream || !desktopBridge.api?.ai?.onDialogStreamEvent) return
  unsubStream = desktopBridge.api.ai.onDialogStreamEvent((event) => {
    if (!event || event.streamId !== activeStreamId.value) return
    if (event.model) activeModel.value = event.model
    if (event.type === 'start') {
      isStreaming.value = true
      errorMessage.value = ''
    } else if (event.type === 'delta') {
      if (typeof event.text === 'string') {
        outputText.value = event.text
      } else if (typeof event.delta === 'string') {
        outputText.value += event.delta
      }
      editedText.value = outputText.value
      scrollToLatest()
    } else if (event.type === 'finish') {
      if (typeof event.text === 'string' && event.text.length >= outputText.value.length) {
        outputText.value = event.text
      }
      editedText.value = outputText.value
      isStreaming.value = false
      activeStreamId.value = ''
      scrollToLatest()
    } else if (event.type === 'error') {
      isStreaming.value = false
      activeStreamId.value = ''
      errorMessage.value = event.error || 'AI 生成失败，请检查模型配置或稍后重试'
    }
  })
}

async function startGeneration(): Promise<void> {
  const current = props.session
  if (!current) return
  await stopActiveStream()
  outputText.value = ''
  editedText.value = ''
  isEditing.value = false
  errorMessage.value = ''

  if (!agentStore.configReady) {
    await agentStore.init(router)
  }
  if (!agentStore.isConfigured) {
    return
  }

  bindStreamListener()
  isStreaming.value = true
  try {
    const started = await desktopBridge.api.ai.startDialogStream({
      prompt: current.prompt,
      system: current.system,
      temperature: current.temperature,
      maxOutputChars: current.maxOutputChars
    })
    activeStreamId.value = started.streamId
    activeModel.value = started.model || ''
  } catch (error) {
    isStreaming.value = false
    activeStreamId.value = ''
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
}

function toggleEditMode(): void {
  if (!props.session?.editable || isStreaming.value) return
  if (!isEditing.value) {
    editedText.value = outputText.value
    isEditing.value = true
  } else {
    outputText.value = editedText.value
    isEditing.value = false
  }
}

async function copyContent(): Promise<void> {
  const text = finalResultText.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    if (copyResetTimer !== null) window.clearTimeout(copyResetTimer)
    copyResetTimer = window.setTimeout(() => {
      copied.value = false
      copyResetTimer = null
    }, 1800)
  } catch {
    void MessagePlugin.warning('复制失败，请手动选中复制')
  }
}

function openHostAiSettings(): void {
  void stopActiveStream()
  emit('resolve', { accepted: false, text: '', model: activeModel.value })
  void router.push({ path: '/settings', query: { category: 'ai' } })
}

function handleCancel(): void {
  const text = finalResultText.value
  const model = activeModel.value
  void stopActiveStream()
  emit('resolve', { accepted: false, text, model })
}

function handleConfirm(): void {
  if (isStreaming.value) return
  const text = finalResultText.value
  const model = activeModel.value
  emit('resolve', { accepted: true, text, model })
}

watch(
  () => props.session,
  (next) => {
    if (next) {
      void startGeneration()
    } else {
      void stopActiveStream()
    }
  },
  { immediate: true }
)

watch(
  () => agentStore.isConfigured,
  (configured, prev) => {
    if (configured && !prev && props.session && !outputText.value && !isStreaming.value) {
      void startGeneration()
    }
  }
)

onBeforeUnmount(() => {
  void stopActiveStream()
  unsubStream?.()
  unsubStream = null
  if (copyResetTimer !== null) window.clearTimeout(copyResetTimer)
})
</script>

<template>
  <DialogRoot :open="isOpen" @update:open="(val) => !val && handleCancel()">
    <DialogPortal>
      <Transition name="pai-backdrop">
        <DialogOverlay v-if="isOpen" class="pai-overlay" />
      </Transition>
      <Transition name="pai-sheet">
        <DialogContent
          v-if="isOpen && session"
          class="pai-dialog"
          @escape-key-down.prevent="handleCancel"
          @pointer-down-outside.prevent
        >
          <!-- Header -->
          <div class="pai-header">
            <div class="pai-header-main">
              <div class="pai-icon-badge">
                <Sparkles :size="17" />
              </div>
              <div class="pai-titles">
                <div class="pai-title-row">
                  <DialogTitle class="pai-title">{{ dialogTitle }}</DialogTitle>
                  <span v-if="session.pluginName" class="pai-plugin-pill">
                    {{ session.pluginName }}
                  </span>
                </div>
                <DialogDescription class="pai-subtitle">
                  {{ session.description || providerBadge }}
                </DialogDescription>
              </div>
            </div>
            <DialogClose as-child>
              <button type="button" class="pai-close-btn" aria-label="关闭" @click="handleCancel">
                <X :size="16" />
              </button>
            </DialogClose>
          </div>

          <!-- Body -->
          <div ref="scrollViewportRef" class="pai-body">
            <!-- Unconfigured empty state -->
            <div v-if="agentStore.configReady && !agentStore.isConfigured" class="pai-empty-card">
              <div class="pai-empty-icon">
                <Settings :size="22" />
              </div>
              <div class="pai-empty-title">尚未配置宿主 AI 服务</div>
              <p class="pai-empty-desc">
                此插件直接复用澜音内置的 AI 模型服务，无需在插件中重复填写密钥。配置一次即可在全软件与插件中通用。
              </p>
              <button type="button" class="pai-btn pai-btn-primary" @click="openHostAiSettings">
                <Settings :size="14" />
                <span>前往配置 AI 服务</span>
              </button>
            </div>

            <!-- Streaming / Completed Content -->
            <template v-else>
              <div v-if="errorMessage" class="pai-error-banner">
                <AlertCircle :size="15" />
                <span>{{ errorMessage }}</span>
              </div>

              <div v-if="session.editable && isEditing" class="pai-editor-wrap">
                <textarea
                  v-model="editedText"
                  class="pai-textarea"
                  rows="10"
                  placeholder="在此微调 AI 生成的内容..."
                />
              </div>
              <div v-else-if="outputText || isStreaming" class="pai-prose-container">
                <AgentStreamProse :text="outputText" :streaming="isStreaming" />
              </div>
              <div v-else-if="!errorMessage" class="pai-waiting">
                <span class="pai-pulse-dot" />
                <span>正在连接 {{ providerBadge }} 生成内容...</span>
              </div>
            </template>
          </div>

          <!-- Footer Toolbar + Actions -->
          <div class="pai-footer">
            <div class="pai-toolbar">
              <button
                v-if="isStreaming"
                type="button"
                class="pai-tool-btn is-danger"
                @click="stopActiveStream"
              >
                <Square :size="13" />
                <span>停止生成</span>
              </button>
              <button
                v-else-if="agentStore.isConfigured"
                type="button"
                class="pai-tool-btn"
                @click="startGeneration"
              >
                <RefreshCw :size="13" />
                <span>重新生成</span>
              </button>

              <button
                v-if="finalResultText"
                type="button"
                class="pai-tool-btn"
                @click="copyContent"
              >
                <Check v-if="copied" :size="13" />
                <Copy v-else :size="13" />
                <span>{{ copied ? '已复制' : '复制' }}</span>
              </button>

              <button
                v-if="session.editable && outputText && !isStreaming"
                type="button"
                class="pai-tool-btn"
                @click="toggleEditMode"
              >
                <Eye v-if="isEditing" :size="13" />
                <Pencil v-else :size="13" />
                <span>{{ isEditing ? '预览排版' : '编辑微调' }}</span>
              </button>
            </div>

            <div class="pai-actions">
              <button type="button" class="pai-btn pai-btn-ghost" @click="handleCancel">
                取消
              </button>
              <button
                type="button"
                class="pai-btn pai-btn-primary"
                :disabled="isStreaming || !finalResultText.trim()"
                @click="handleConfirm"
              >
                {{ confirmLabel }}
              </button>
            </div>
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped lang="scss">
.pai-overlay {
  position: fixed;
  inset: 0;
  z-index: 2400;
  background: rgba(10, 12, 18, 0.44);
  backdrop-filter: blur(8px);
}

.pai-dialog {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 2401;
  transform: translate(-50%, -50%);
  width: min(620px, calc(100vw - 36px));
  max-height: min(78vh, 680px);
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  background: var(--td-bg-color-container, #ffffff);
  color: var(--td-text-color-primary, #1d1d1f);
  border: 1px solid rgba(128, 128, 138, 0.18);
  box-shadow:
    0 24px 64px rgba(0, 0, 0, 0.24),
    0 4px 16px rgba(0, 0, 0, 0.08);
  overflow: hidden;
  outline: none;
}

.pai-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 14px;
  border-bottom: 1px solid rgba(128, 128, 138, 0.14);
}

.pai-header-main {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.pai-icon-badge {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, rgba(0, 122, 255, 0.16), rgba(88, 86, 214, 0.16));
  color: #007aff;
  flex-shrink: 0;
}

.pai-titles {
  min-width: 0;
}

.pai-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pai-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.pai-plugin-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 1.5px 7px;
  border-radius: 999px;
  background: rgba(0, 122, 255, 0.1);
  color: #007aff;
}

.pai-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--td-text-color-secondary, #6e6e73);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pai-close-btn {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: none;
  background: rgba(128, 128, 138, 0.1);
  color: var(--td-text-color-secondary, #6e6e73);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;

  &:hover {
    background: rgba(128, 128, 138, 0.18);
    color: var(--td-text-color-primary, #1d1d1f);
  }
}

.pai-body {
  flex: 1;
  min-height: 160px;
  max-height: 52vh;
  overflow-y: auto;
  padding: 16px 18px;
}

.pai-prose-container {
  :deep(.imessage-assistant) {
    max-width: 100%;
    border-radius: 14px;
  }
}

.pai-editor-wrap {
  display: flex;
  flex-direction: column;
}

.pai-textarea {
  width: 100%;
  min-height: 210px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid rgba(128, 128, 138, 0.24);
  background: rgba(128, 128, 138, 0.05);
  color: inherit;
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.64;
  resize: vertical;
  outline: none;

  &:focus {
    border-color: #007aff;
    box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.14);
  }
}

.pai-waiting {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 28px 8px;
  font-size: 13px;
  color: var(--td-text-color-secondary, #6e6e73);
}

.pai-pulse-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #007aff;
  animation: paiPulse 1.1s ease-in-out infinite;
}

.pai-error-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: 11px;
  background: rgba(255, 59, 48, 0.1);
  color: #d70015;
  font-size: 12.5px;
  line-height: 1.5;
}

.pai-empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 24px 16px;
  gap: 10px;
}

.pai-empty-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(128, 128, 138, 0.1);
  color: var(--td-text-color-secondary, #6e6e73);
}

.pai-empty-title {
  font-size: 15px;
  font-weight: 600;
}

.pai-empty-desc {
  margin: 0 0 6px;
  max-width: 420px;
  font-size: 12.8px;
  line-height: 1.6;
  color: var(--td-text-color-secondary, #6e6e73);
}

.pai-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 18px 14px;
  border-top: 1px solid rgba(128, 128, 138, 0.14);
}

.pai-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.pai-tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(128, 128, 138, 0.18);
  background: transparent;
  color: var(--td-text-color-secondary, #6e6e73);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    background: rgba(128, 128, 138, 0.1);
    color: var(--td-text-color-primary, #1d1d1f);
  }

  &.is-danger {
    color: #ff3b30;
    border-color: rgba(255, 59, 48, 0.28);
    &:hover {
      background: rgba(255, 59, 48, 0.08);
    }
  }
}

.pai-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.pai-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 15px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 500;
  border: none;
  cursor: pointer;
  transition: all 0.16s ease;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.pai-btn-ghost {
  background: rgba(128, 128, 138, 0.12);
  color: var(--td-text-color-primary, #1d1d1f);
  &:hover:not(:disabled) {
    background: rgba(128, 128, 138, 0.2);
  }
}

.pai-btn-primary {
  background: #007aff;
  color: #ffffff;
  &:hover:not(:disabled) {
    background: #0066d6;
  }
}

.pai-backdrop-enter-active,
.pai-backdrop-leave-active {
  transition: opacity 0.22s ease;
}
.pai-backdrop-enter-from,
.pai-backdrop-leave-to {
  opacity: 0;
}

.pai-sheet-enter-active {
  transition:
    opacity 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}
.pai-sheet-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}
.pai-sheet-enter-from,
.pai-sheet-leave-to {
  opacity: 0;
  transform: translate(-50%, -48%) scale(0.96);
}

@keyframes paiPulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.85);
  }
}
</style>
