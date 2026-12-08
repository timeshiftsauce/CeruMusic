<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Check, ChevronRight, MessageSquareMore, Sparkles } from 'lucide-vue-next'
import type {
  AgentInteractivePromptPayload,
  AgentMessagePart,
  AgentQuestionField,
  AgentQuestionOption,
  AgentUserInputAnswerItem
} from '@common/agent/types'
import ShButton from './ui/ShButton.vue'
import ShCheckboxGroup from './ui/ShCheckboxGroup.vue'
import ShInput from './ui/ShInput.vue'
import ShRadioGroup from './ui/ShRadioGroup.vue'
import ShSmoothSize from './ui/ShSmoothSize.vue'
import ShTabs from './ui/ShTabs.vue'
import ShToggleGroup from './ui/ShToggleGroup.vue'

type ToolPart = Extract<AgentMessagePart, { type: 'tool-call' }>

const CUSTOM_RADIO_SENTINEL = '__ceru_custom_option__'

const props = defineProps<{
  part: ToolPart
  livePayload?: AgentInteractivePromptPayload
}>()

const emit = defineEmits<{
  (
    e: 'submit',
    payload: {
      toolCallId: string
      action: 'submit' | 'skip'
      answers?: Record<string, AgentUserInputAnswerItem>
    }
  ): void
}>()

function fallbackNormalizeOptions(raw: unknown): AgentQuestionOption[] {
  if (!Array.isArray(raw)) return []
  const list: AgentQuestionOption[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      list.push({ label: item.trim(), value: item.trim() })
    } else if (item && typeof item === 'object' && typeof (item as any).label === 'string') {
      const label = (item as any).label.trim()
      if (!label) continue
      list.push({
        label,
        value: String((item as any).value || label).trim() || label,
        description:
          typeof (item as any).description === 'string' ? (item as any).description : undefined,
        badge: typeof (item as any).badge === 'string' ? (item as any).badge : undefined,
        recommended: Boolean((item as any).recommended)
      })
    }
  }
  return list
}

const resolvedPayload = computed<AgentInteractivePromptPayload | null>(() => {
  if (props.livePayload) return props.livePayload
  const resObj =
    props.part.result && typeof props.part.result === 'object'
      ? (props.part.result as Record<string, any>)
      : null
  if (resObj?.promptPayload) {
    return resObj.promptPayload as AgentInteractivePromptPayload
  }
  const args = props.part.args || {}
  if (props.part.toolName === 'present_options' && typeof args.prompt === 'string') {
    const opts = fallbackNormalizeOptions(args.options)
    return {
      kind: 'options',
      prompt: args.prompt,
      description: typeof args.description === 'string' ? args.description : undefined,
      options: opts,
      selectionMode: args.selectionMode === 'multiple' ? 'multiple' : 'single',
      layout:
        args.layout === 'cards' || opts.some((o) => Boolean(o.description)) ? 'cards' : 'pills',
      allowCustom: Boolean(args.allowCustom),
      placeholder: typeof args.placeholder === 'string' ? args.placeholder : undefined
    }
  }
  if (props.part.toolName === 'ask_user_question' && Array.isArray(args.questions)) {
    const questions: AgentQuestionField[] = args.questions.map((q: any, i: number) => {
      const opts = fallbackNormalizeOptions(q?.options)
      return {
        id: String(q?.id || `q${i + 1}`),
        header: typeof q?.header === 'string' ? q.header : undefined,
        question: String(q?.question || ''),
        options: opts,
        multiSelect: Boolean(q?.multiSelect),
        allowCustom: opts.length === 0 ? true : q?.allowCustom !== false,
        placeholder: typeof q?.placeholder === 'string' ? q.placeholder : undefined
      }
    })
    return {
      kind: 'questions',
      title: typeof args.title === 'string' ? args.title : undefined,
      questions
    }
  }
  return null
})

const isInteractive = computed(() => props.part.status === 'awaiting-input' && !submittedLocal.value)
const submittedLocal = ref(false)

// --- State for `present_options` ---
const optionSelected = ref<string[]>([])
const optionCustomOpen = ref(false)
const optionCustomText = ref('')

// --- State for `ask_user_question` ---
const activeTabId = ref('')
const questionRadioValues = reactive<Record<string, string>>({})
const questionMultiValues = reactive<Record<string, string[]>>({})
const questionCustomTexts = reactive<Record<string, string>>({})

watch(
  resolvedPayload,
  (payload) => {
    if (!payload) return
    if (payload.kind === 'questions' && payload.questions.length > 0) {
      if (!activeTabId.value || !payload.questions.some((q) => q.id === activeTabId.value)) {
        activeTabId.value = payload.questions[0].id
      }
      for (const q of payload.questions) {
        if (!(q.id in questionRadioValues)) {
          const rec = q.options.find((o) => o.recommended)
          questionRadioValues[q.id] = rec ? rec.value : ''
        }
        if (!(q.id in questionMultiValues)) {
          const recs = q.options.filter((o) => o.recommended).map((o) => o.value)
          questionMultiValues[q.id] = recs
        }
        if (!(q.id in questionCustomTexts)) {
          questionCustomTexts[q.id] = ''
        }
      }
    }
  },
  { immediate: true }
)

function radioOptionsFor(q: AgentQuestionField) {
  if (!q.allowCustom) return q.options
  return [
    ...q.options,
    {
      value: CUSTOM_RADIO_SENTINEL,
      label: '其他（自定义输入）'
    }
  ]
}

function isQuestionAnswered(q: AgentQuestionField): boolean {
  const custom = (questionCustomTexts[q.id] || '').trim()
  if (q.options.length === 0) {
    return custom.length > 0
  }
  if (q.multiSelect) {
    return (questionMultiValues[q.id]?.length || 0) > 0 || custom.length > 0
  }
  const radioVal = questionRadioValues[q.id] || ''
  if (radioVal === CUSTOM_RADIO_SENTINEL) {
    return custom.length > 0
  }
  return Boolean(radioVal)
}

const questionTabs = computed(() => {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'questions') return []
  return payload.questions.map((q, idx) => ({
    value: q.id,
    label: q.header || `问题 ${idx + 1}`,
    answered: isQuestionAnswered(q)
  }))
})

const currentQuestionIndex = computed(() => {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'questions') return 0
  const idx = payload.questions.findIndex((q) => q.id === activeTabId.value)
  return idx >= 0 ? idx : 0
})

const hasNextQuestionTab = computed(() => {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'questions') return false
  return currentQuestionIndex.value < payload.questions.length - 1
})

const canSubmitQuestions = computed(() => {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'questions') return false
  return payload.questions.some((q) => isQuestionAnswered(q))
})

const canSubmitOptions = computed(() => {
  return optionSelected.value.length > 0 || optionCustomText.value.trim().length > 0
})

function goNextQuestionTab(): void {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'questions') return
  const next = payload.questions[currentQuestionIndex.value + 1]
  if (next) {
    activeTabId.value = next.id
  }
}

function handleSingleOptionTap(val: string): void {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'options' || !isInteractive.value) return
  if (payload.selectionMode === 'single' && !optionCustomOpen.value) {
    submittedLocal.value = true
    emit('submit', {
      toolCallId: props.part.toolCallId,
      action: 'submit',
      answers: {
        options: {
          selected: [val]
        }
      }
    })
  }
}

function submitOptionsSelection(): void {
  if (!isInteractive.value || !canSubmitOptions.value) return
  submittedLocal.value = true
  emit('submit', {
    toolCallId: props.part.toolCallId,
    action: 'submit',
    answers: {
      options: {
        selected: [...optionSelected.value],
        ...(optionCustomText.value.trim() ? { customText: optionCustomText.value.trim() } : {})
      }
    }
  })
}

function submitQuestionsForm(): void {
  const payload = resolvedPayload.value
  if (!payload || payload.kind !== 'questions' || !isInteractive.value || !canSubmitQuestions.value) {
    return
  }
  const answers: Record<string, AgentUserInputAnswerItem> = {}
  for (const q of payload.questions) {
    const custom = (questionCustomTexts[q.id] || '').trim()
    if (q.options.length === 0) {
      answers[q.id] = {
        selected: [],
        ...(custom ? { customText: custom } : {})
      }
    } else if (q.multiSelect) {
      answers[q.id] = {
        selected: [...(questionMultiValues[q.id] || [])],
        ...(custom ? { customText: custom } : {})
      }
    } else {
      const rVal = questionRadioValues[q.id] || ''
      if (rVal === CUSTOM_RADIO_SENTINEL) {
        answers[q.id] = {
          selected: [],
          ...(custom ? { customText: custom } : {})
        }
      } else {
        answers[q.id] = {
          selected: rVal ? [rVal] : []
        }
      }
    }
  }
  submittedLocal.value = true
  emit('submit', {
    toolCallId: props.part.toolCallId,
    action: 'submit',
    answers
  })
}

function handleSkip(): void {
  if (!isInteractive.value) return
  submittedLocal.value = true
  emit('submit', {
    toolCallId: props.part.toolCallId,
    action: 'skip'
  })
}

// --- Receipt summary for completed / skipped state ---
const receiptEntries = computed<Array<{ label?: string; value: string }>>(() => {
  const res =
    props.part.result && typeof props.part.result === 'object'
      ? (props.part.result as Record<string, any>)
      : null
  if (!res) return []

  if (res.status === 'skipped') {
    return [{ value: '已交由小酱自由发挥' }]
  }

  if (res.status === 'selected') {
    const labels = Array.isArray(res.selectedLabels) ? res.selectedLabels : []
    const pieces = [...labels, ...(res.customText ? [String(res.customText)] : [])]
    if (pieces.length) {
      return [{ value: pieces.join(' · ') }]
    }
  }

  if (res.status === 'answered' && Array.isArray(res.answers)) {
    const items: Array<{ label?: string; value: string }> = []
    for (const ans of res.answers) {
      const labels = Array.isArray(ans.selectedLabels) ? ans.selectedLabels : []
      const pieces = [...labels, ...(ans.customText ? [String(ans.customText)] : [])]
      if (pieces.length) {
        items.push({
          label: typeof ans.header === 'string' && ans.header.length <= 10 ? ans.header : undefined,
          value: pieces.join(' / ')
        })
      }
    }
    return items
  }

  return []
})

const receiptHeading = computed(() => {
  const payload = resolvedPayload.value
  if (payload?.kind === 'options') return payload.prompt
  if (payload?.kind === 'questions') {
    return payload.title || payload.questions[0]?.question || '偏好确认'
  }
  return props.part.title
})
</script>

<template>
  <ShSmoothSize v-if="resolvedPayload">
    <!-- 1. Active Awaiting-Input Interactive Card -->
    <div v-if="isInteractive" class="ap-prompt-card">
      <!-- Mode A: Quick Option Pills / Cards (`present_options`) -->
      <template v-if="resolvedPayload.kind === 'options'">
        <div class="prompt-head">
          <span class="prompt-icon is-accent">
            <Sparkles :size="13" />
          </span>
          <div class="prompt-head-text">
            <div class="prompt-title">{{ resolvedPayload.prompt }}</div>
            <div v-if="resolvedPayload.description" class="prompt-sub">
              {{ resolvedPayload.description }}
            </div>
          </div>
          <span v-if="resolvedPayload.selectionMode === 'multiple'" class="mode-tag">可多选</span>
        </div>

        <ShToggleGroup
          v-model="optionSelected"
          :options="resolvedPayload.options"
          :selection-mode="resolvedPayload.selectionMode"
          :layout="resolvedPayload.layout"
          @select-single="handleSingleOptionTap"
        />

        <div v-if="resolvedPayload.allowCustom && optionCustomOpen" class="custom-input-wrap">
          <ShInput
            v-model="optionCustomText"
            clearable
            :placeholder="resolvedPayload.placeholder || '输入你的其他想法…'"
            @keydown.enter.prevent="submitOptionsSelection"
          />
        </div>

        <div class="prompt-footer">
          <div class="footer-left">
            <ShButton variant="ghost" size="sm" @click="handleSkip">跳过</ShButton>
            <button
              v-if="resolvedPayload.allowCustom && !optionCustomOpen"
              type="button"
              class="custom-toggle-link"
              @click="optionCustomOpen = true"
            >
              其他想法…
            </button>
          </div>

          <ShButton
            v-if="resolvedPayload.selectionMode === 'multiple' || optionCustomOpen"
            variant="brand"
            size="sm"
            :disabled="!canSubmitOptions"
            @click="submitOptionsSelection"
          >
            确认选择
          </ShButton>
        </div>
      </template>

      <!-- Mode B: Multi-Question Structured Questionnaire (`ask_user_question`) -->
      <template v-else-if="resolvedPayload.kind === 'questions'">
        <div class="prompt-head">
          <span class="prompt-icon is-accent">
            <MessageSquareMore :size="13" />
          </span>
          <div class="prompt-head-text">
            <div class="prompt-title">
              {{
                resolvedPayload.title ||
                (resolvedPayload.questions.length > 1
                  ? '确认几个小偏好'
                  : resolvedPayload.questions[0]?.question)
              }}
            </div>
          </div>
          <span v-if="resolvedPayload.questions.length > 1" class="mode-tag">
            {{ currentQuestionIndex + 1 }} / {{ resolvedPayload.questions.length }}
          </span>
        </div>

        <!-- Multi-Question Tabs powered by reka-ui Tabs -->
        <ShTabs
          v-if="resolvedPayload.questions.length > 1"
          v-model="activeTabId"
          :items="questionTabs"
        >
          <template v-for="q in resolvedPayload.questions" :key="q.id" #[q.id]>
            <div class="q-panel">
              <div class="q-title-line">
                <span class="q-text">{{ q.question }}</span>
                <span v-if="q.multiSelect" class="q-hint">可多选</span>
              </div>

              <ShCheckboxGroup
                v-if="q.options.length > 0 && q.multiSelect"
                v-model="questionMultiValues[q.id]"
                :options="q.options"
              />
              <ShRadioGroup
                v-else-if="q.options.length > 0"
                v-model="questionRadioValues[q.id]"
                :options="radioOptionsFor(q)"
              />

              <div
                v-if="
                  q.options.length === 0 ||
                  (q.multiSelect && q.allowCustom) ||
                  (!q.multiSelect && questionRadioValues[q.id] === CUSTOM_RADIO_SENTINEL)
                "
                class="custom-input-wrap"
              >
                <ShInput
                  v-model="questionCustomTexts[q.id]"
                  clearable
                  :placeholder="
                    q.placeholder ||
                    (q.options.length === 0 ? '输入你的想法…' : '补充其他偏好（可选）…')
                  "
                  @keydown.enter.prevent="
                    hasNextQuestionTab ? goNextQuestionTab() : submitQuestionsForm()
                  "
                />
              </div>
            </div>
          </template>
        </ShTabs>

        <!-- Single-Question Flat Layout -->
        <div v-else-if="resolvedPayload.questions[0]" class="q-panel">
          <div v-if="resolvedPayload.title" class="q-title-line">
            <span class="q-text">{{ resolvedPayload.questions[0].question }}</span>
            <span v-if="resolvedPayload.questions[0].multiSelect" class="q-hint">可多选</span>
          </div>

          <ShCheckboxGroup
            v-if="
              resolvedPayload.questions[0].options.length > 0 &&
              resolvedPayload.questions[0].multiSelect
            "
            v-model="questionMultiValues[resolvedPayload.questions[0].id]"
            :options="resolvedPayload.questions[0].options"
          />
          <ShRadioGroup
            v-else-if="resolvedPayload.questions[0].options.length > 0"
            v-model="questionRadioValues[resolvedPayload.questions[0].id]"
            :options="radioOptionsFor(resolvedPayload.questions[0])"
          />

          <div
            v-if="
              resolvedPayload.questions[0].options.length === 0 ||
              (resolvedPayload.questions[0].multiSelect &&
                resolvedPayload.questions[0].allowCustom) ||
              (!resolvedPayload.questions[0].multiSelect &&
                questionRadioValues[resolvedPayload.questions[0].id] === CUSTOM_RADIO_SENTINEL)
            "
            class="custom-input-wrap"
          >
            <ShInput
              v-model="questionCustomTexts[resolvedPayload.questions[0].id]"
              clearable
              :placeholder="
                resolvedPayload.questions[0].placeholder ||
                (resolvedPayload.questions[0].options.length === 0
                  ? '输入你的回答…'
                  : '补充自定义内容…')
              "
              @keydown.enter.prevent="submitQuestionsForm"
            />
          </div>
        </div>

        <div class="prompt-footer">
          <ShButton variant="ghost" size="sm" @click="handleSkip">跳过，按默认来</ShButton>

          <div class="footer-right">
            <ShButton
              v-if="hasNextQuestionTab"
              variant="secondary"
              size="sm"
              @click="goNextQuestionTab"
            >
              <span>下一项</span>
              <ChevronRight :size="13" />
            </ShButton>
            <ShButton
              variant="brand"
              size="sm"
              :disabled="!canSubmitQuestions"
              @click="submitQuestionsForm"
            >
              确认提交
            </ShButton>
          </div>
        </div>
      </template>
    </div>

    <!-- 2. Answered / Skipped Compact Timeline Receipt -->
    <div
      v-else-if="part.status === 'completed' && receiptEntries.length > 0"
      class="ap-prompt-receipt"
    >
      <div class="receipt-top">
        <span class="receipt-check">
          <Check :size="11" :stroke-width="2.8" />
        </span>
        <span class="receipt-question">{{ receiptHeading }}</span>
      </div>
      <div class="receipt-tags">
        <span v-for="(entry, idx) in receiptEntries" :key="idx" class="receipt-chip">
          <strong v-if="entry.label" class="chip-k">{{ entry.label }}：</strong>
          <span>{{ entry.value }}</span>
        </span>
      </div>
    </div>
  </ShSmoothSize>
</template>

<style scoped lang="scss">
.ap-prompt-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  padding: 13px 14px;
  border-radius: 16px;
  border: 0.5px solid var(--ap-hairline);
  background: var(--ap-card);
  box-shadow: var(--ap-shadow-card);
  font-family: var(--ap-font);
}

.prompt-head {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}

.prompt-icon {
  width: 24px;
  height: 24px;
  border-radius: 7.5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  &.is-accent {
    background: var(--ap-accent-soft);
    color: var(--ap-accent);
  }
}

.prompt-head-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 2px;
}

.prompt-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ap-text);
  letter-spacing: -0.01em;
}

.prompt-sub {
  font-size: 11.5px;
  line-height: 1.42;
  color: var(--ap-text-2);
}

.mode-tag {
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--ap-fill);
  color: var(--ap-text-2);
  font-size: 10.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.q-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.q-title-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.q-text {
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ap-text);
}

.q-hint {
  font-size: 11px;
  color: var(--ap-text-2);
  flex-shrink: 0;
}

.custom-input-wrap {
  margin-top: 2px;
}

.prompt-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.footer-left,
.footer-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.custom-toggle-link {
  -webkit-app-region: no-drag;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 4px 6px;
  font-family: var(--ap-font);
  font-size: 11.5px;
  color: var(--ap-accent);
  cursor: pointer;
  border-radius: 6px;
  transition: opacity 0.15s ease;

  &:hover {
    opacity: 0.8;
  }
}

.ap-prompt-receipt {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 12px;
  border-radius: 13px;
  border: 0.5px solid var(--ap-hairline);
  background: var(--ap-card);
  box-shadow: var(--ap-shadow-card);
}

.receipt-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.receipt-check {
  width: 17px;
  height: 17px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ap-accent) 16%, transparent);
  color: var(--ap-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.receipt-question {
  font-size: 12px;
  font-weight: 500;
  color: var(--ap-text-2);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.receipt-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.receipt-chip {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--ap-accent-soft);
  color: var(--ap-accent);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;

  .chip-k {
    font-weight: 600;
    opacity: 0.88;
  }
}
</style>
