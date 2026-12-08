<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import { Check, ChevronRight, ListChecks, MessageSquarePlus, Sparkles, X } from 'lucide-vue-next'
import type { AiOptionChoice, AiQuestionField } from '@shiqianjiang/ceru-plugin-sdk'

export type PluginAiWidgetSession =
  | {
      kind: 'promptInput'
      pluginName?: string
      title?: string
      description?: string
      placeholder?: string
      initialValue?: string
      suggestions?: string[]
      submitText?: string
    }
  | {
      kind: 'askQuestions'
      pluginName?: string
      title?: string
      description?: string
      questions: AiQuestionField[]
      submitText?: string
      allowSkip?: boolean
    }
  | {
      kind: 'pickOption'
      pluginName?: string
      title: string
      description?: string
      options: (string | AiOptionChoice)[]
    }

const props = defineProps<{
  session: PluginAiWidgetSession | null
}>()

const emit = defineEmits<{
  (e: 'resolve', result: any): void
}>()

const promptDraft = ref('')
const promptTextareaRef = ref<HTMLTextAreaElement | null>(null)
const questionSelections = ref<Record<string, string[]>>({})
const questionCustoms = ref<Record<string, string>>({})

const isOpen = computed(() => Boolean(props.session))

const headerTitle = computed(() => {
  const s = props.session
  if (!s) return ''
  if (s.kind === 'promptInput') return s.title?.trim() || '输入 AI 指令'
  if (s.kind === 'askQuestions') return s.title?.trim() || '请确认定制偏好'
  return s.title?.trim() || '请选择一项操作'
})

function normalizeOption(opt: string | AiOptionChoice): AiOptionChoice {
  return typeof opt === 'string' ? { label: opt, value: opt } : opt
}

watch(
  () => props.session,
  (next) => {
    if (!next) return
    if (next.kind === 'promptInput') {
      promptDraft.value = next.initialValue || ''
      nextTick(() => promptTextareaRef.value?.focus())
    } else if (next.kind === 'askQuestions') {
      questionSelections.value = {}
      questionCustoms.value = {}
    }
  },
  { immediate: true }
)

function toggleQuestionOption(q: AiQuestionField, value: string): void {
  const cur = questionSelections.value[q.id] ?? []
  if (q.multiple) {
    questionSelections.value = {
      ...questionSelections.value,
      [q.id]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]
    }
  } else {
    questionSelections.value = {
      ...questionSelections.value,
      [q.id]: cur[0] === value ? [] : [value]
    }
  }
}

function collectQuestionAnswers(): Record<string, string | string[]> {
  const s = props.session
  if (!s || s.kind !== 'askQuestions') return {}
  const answers: Record<string, string | string[]> = {}
  for (const q of s.questions) {
    const picked = [...(questionSelections.value[q.id] ?? [])]
    const custom = (questionCustoms.value[q.id] ?? '').trim()
    if (q.multiple) {
      if (custom) picked.push(custom)
      answers[q.id] = picked
    } else {
      answers[q.id] = custom || picked[0] || ''
    }
  }
  return answers
}

function handleCancel(): void {
  const s = props.session
  if (!s) return
  if (s.kind === 'promptInput') {
    emit('resolve', { submitted: false, prompt: '' })
  } else if (s.kind === 'askQuestions') {
    emit('resolve', { action: 'cancelled', answers: {} })
  } else {
    emit('resolve', { selected: false, value: null })
  }
}

function handleSubmitPrompt(): void {
  const text = promptDraft.value.trim()
  if (!text) return
  emit('resolve', { submitted: true, prompt: text })
}

function handlePromptKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    handleSubmitPrompt()
  }
}

function handleSkipQuestions(): void {
  emit('resolve', { action: 'skip', answers: {} })
}

function handleSubmitQuestions(): void {
  emit('resolve', { action: 'submit', answers: collectQuestionAnswers() })
}

function handlePickOption(value: string): void {
  emit('resolve', { selected: true, value })
}
</script>

<template>
  <DialogRoot :open="isOpen" @update:open="(val) => !val && handleCancel()">
    <DialogPortal>
      <Transition name="paw-backdrop">
        <DialogOverlay v-if="isOpen" class="paw-overlay" />
      </Transition>
      <Transition name="paw-sheet">
        <DialogContent
          v-if="isOpen && session"
          class="paw-dialog"
          @escape-key-down.prevent="handleCancel"
          @pointer-down-outside.prevent="handleCancel"
        >
          <!-- Header -->
          <div class="paw-header">
            <div class="paw-header-main">
              <div class="paw-icon">
                <MessageSquarePlus v-if="session.kind === 'promptInput'" :size="17" />
                <ListChecks v-else-if="session.kind === 'askQuestions'" :size="17" />
                <Sparkles v-else :size="17" />
              </div>
              <div class="paw-titles">
                <div class="paw-title-row">
                  <DialogTitle class="paw-title">{{ headerTitle }}</DialogTitle>
                  <span v-if="session.pluginName" class="paw-plugin-pill">
                    {{ session.pluginName }}
                  </span>
                </div>
                <DialogDescription v-if="session.description" class="paw-desc">
                  {{ session.description }}
                </DialogDescription>
              </div>
            </div>
            <DialogClose as-child>
              <button type="button" class="paw-close" aria-label="关闭" @click="handleCancel">
                <X :size="16" />
              </button>
            </DialogClose>
          </div>

          <!-- Body: 1) Prompt Input Widget -->
          <div v-if="session.kind === 'promptInput'" class="paw-body">
            <div v-if="session.suggestions?.length" class="paw-chips">
              <button
                v-for="(chip, idx) in session.suggestions"
                :key="idx"
                type="button"
                class="paw-chip"
                @click="promptDraft = chip"
              >
                {{ chip }}
              </button>
            </div>
            <textarea
              ref="promptTextareaRef"
              v-model="promptDraft"
              class="paw-textarea"
              rows="4"
              :placeholder="session.placeholder || '输入你的定制要求或问题（Enter 发送，Shift+Enter 换行）…'"
              @keydown="handlePromptKeydown"
            />
          </div>

          <!-- Body: 2) Multi-Question Questionnaire Widget -->
          <div v-else-if="session.kind === 'askQuestions'" class="paw-body paw-questions">
            <div v-for="(q, qIdx) in session.questions" :key="q.id" class="paw-qblock">
              <div class="paw-qlabel">
                <span class="paw-qindex">{{ qIdx + 1 }}.</span>
                <span>{{ q.question }}</span>
                <span v-if="q.multiple" class="paw-qtag">可多选</span>
              </div>
              <div class="paw-chips">
                <button
                  v-for="rawOpt in q.options"
                  :key="normalizeOption(rawOpt).value"
                  type="button"
                  class="paw-chip"
                  :class="{
                    'is-active': (questionSelections[q.id] ?? []).includes(
                      normalizeOption(rawOpt).value
                    )
                  }"
                  :title="normalizeOption(rawOpt).description || normalizeOption(rawOpt).label"
                  @click="toggleQuestionOption(q, normalizeOption(rawOpt).value)"
                >
                  <Check
                    v-if="(questionSelections[q.id] ?? []).includes(normalizeOption(rawOpt).value)"
                    :size="13"
                  />
                  <span>{{ normalizeOption(rawOpt).label }}</span>
                </button>
              </div>
              <input
                v-if="q.allowCustom !== false"
                v-model="questionCustoms[q.id]"
                type="text"
                class="paw-input"
                :placeholder="q.placeholder || '或输入自定义说明（选填）…'"
              />
            </div>
          </div>

          <!-- Body: 3) Quick Option Picker Widget -->
          <div v-else-if="session.kind === 'pickOption'" class="paw-body paw-option-list">
            <button
              v-for="rawOpt in session.options"
              :key="normalizeOption(rawOpt).value"
              type="button"
              class="paw-option-card"
              @click="handlePickOption(normalizeOption(rawOpt).value)"
            >
              <div class="paw-option-copy">
                <span class="paw-option-label">{{ normalizeOption(rawOpt).label }}</span>
                <span v-if="normalizeOption(rawOpt).description" class="paw-option-desc">
                  {{ normalizeOption(rawOpt).description }}
                </span>
              </div>
              <ChevronRight :size="16" class="paw-option-arrow" />
            </button>
          </div>

          <!-- Footer -->
          <div v-if="session.kind !== 'pickOption'" class="paw-footer">
            <button type="button" class="paw-btn paw-btn-ghost" @click="handleCancel">取消</button>
            <button
              v-if="session.kind === 'askQuestions' && session.allowSkip !== false"
              type="button"
              class="paw-btn paw-btn-ghost"
              @click="handleSkipQuestions"
            >
              跳过并按默认处理
            </button>
            <button
              v-if="session.kind === 'promptInput'"
              type="button"
              class="paw-btn paw-btn-primary"
              :disabled="!promptDraft.trim()"
              @click="handleSubmitPrompt"
            >
              {{ session.submitText?.trim() || '发送' }}
            </button>
            <button
              v-else-if="session.kind === 'askQuestions'"
              type="button"
              class="paw-btn paw-btn-primary"
              @click="handleSubmitQuestions"
            >
              {{ session.submitText?.trim() || '确定' }}
            </button>
          </div>
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped lang="scss">
.paw-overlay {
  position: fixed;
  inset: 0;
  z-index: 2410;
  background: rgba(10, 12, 18, 0.42);
  backdrop-filter: blur(8px);
}

.paw-dialog {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 2411;
  transform: translate(-50%, -50%);
  width: min(540px, calc(100vw - 32px));
  max-height: min(80vh, 660px);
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

.paw-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 13px;
  border-bottom: 1px solid rgba(128, 128, 138, 0.14);
}

.paw-header-main {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  min-width: 0;
}

.paw-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, rgba(0, 122, 255, 0.15), rgba(88, 86, 214, 0.15));
  color: #007aff;
  flex-shrink: 0;
}

.paw-titles {
  min-width: 0;
}

.paw-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.paw-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 600;
}

.paw-plugin-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 1.5px 7px;
  border-radius: 999px;
  background: rgba(0, 122, 255, 0.1);
  color: #007aff;
}

.paw-desc {
  margin: 3px 0 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--td-text-color-secondary, #6e6e73);
}

.paw-close {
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

  &:hover {
    background: rgba(128, 128, 138, 0.18);
    color: var(--td-text-color-primary, #1d1d1f);
  }
}

.paw-body {
  flex: 1;
  overflow-y: auto;
  padding: 15px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.paw-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.paw-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 138, 0.22);
  background: rgba(128, 128, 138, 0.06);
  color: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    border-color: #007aff;
  }

  &.is-active {
    background: #007aff;
    border-color: #007aff;
    color: #ffffff;
  }
}

.paw-textarea,
.paw-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(128, 128, 138, 0.22);
  background: rgba(128, 128, 138, 0.05);
  color: inherit;
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.55;
  outline: none;

  &:focus {
    border-color: #007aff;
    box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.12);
  }
}

.paw-textarea {
  resize: vertical;
  min-height: 92px;
}

.paw-questions {
  gap: 16px;
}

.paw-qblock {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.paw-qlabel {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 600;
}

.paw-qindex {
  color: #007aff;
}

.paw-qtag {
  font-size: 11px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(128, 128, 138, 0.12);
  color: var(--td-text-color-secondary, #6e6e73);
}

.paw-option-list {
  gap: 8px;
}

.paw-option-card {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 13px;
  border: 1px solid rgba(128, 128, 138, 0.18);
  background: rgba(128, 128, 138, 0.04);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: all 0.16s ease;

  &:hover {
    border-color: #007aff;
    background: rgba(0, 122, 255, 0.06);
  }
}

.paw-option-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.paw-option-label {
  font-size: 13.5px;
  font-weight: 600;
}

.paw-option-desc {
  font-size: 12px;
  color: var(--td-text-color-secondary, #6e6e73);
}

.paw-option-arrow {
  color: var(--td-text-color-secondary, #6e6e73);
  flex-shrink: 0;
}

.paw-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px 14px;
  border-top: 1px solid rgba(128, 128, 138, 0.14);
}

.paw-btn {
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

.paw-btn-ghost {
  background: rgba(128, 128, 138, 0.12);
  color: inherit;
  &:hover:not(:disabled) {
    background: rgba(128, 128, 138, 0.2);
  }
}

.paw-btn-primary {
  background: #007aff;
  color: #ffffff;
  &:hover:not(:disabled) {
    background: #0066d6;
  }
}

.paw-backdrop-enter-active,
.paw-backdrop-leave-active {
  transition: opacity 0.2s ease;
}
.paw-backdrop-enter-from,
.paw-backdrop-leave-to {
  opacity: 0;
}

.paw-sheet-enter-active {
  transition:
    opacity 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.paw-sheet-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}
.paw-sheet-enter-from,
.paw-sheet-leave-to {
  opacity: 0;
  transform: translate(-50%, -48%) scale(0.96);
}
</style>
