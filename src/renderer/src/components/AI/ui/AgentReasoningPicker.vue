<script setup lang="ts">
/**
 * 输入栏里的「思考强度」选择器。
 * 可选档位由主进程查询四大官方 `@ai-sdk/*` 的 `*ModelCapabilities(modelId)` 实时提供（`profile`），
 * 不会把模型不支持的档位（例如 Claude 5.5 / GPT-6.2 无法「不思考」，或 DeepSeek 没有 medium）摆出来。
 * 外观复用 composer 胶囊和 vibrancy 菜单（.sh-select-content / .sh-select-item），保持零违和感。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { gsap } from 'gsap'
import {
  DropdownMenuContent,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { Brain, Check, ChevronUp } from 'lucide-vue-next'
import {
  AGENT_REASONING_EFFORT_ORDER,
  type AgentReasoningEffort,
  type AgentReasoningLevel,
  type AgentReasoningProfile
} from '@common/agent/types'

const props = defineProps<{
  modelValue: AgentReasoningLevel
  profile: AgentReasoningProfile
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: AgentReasoningLevel): void
}>()

const LEVEL_META: Record<
  AgentReasoningLevel,
  { label: string; short: string; desc: string }
> = {
  auto: { label: '自动', short: '自动', desc: '跟随当前模型的官方默认策略' },
  off: { label: '不思考', short: '不思考', desc: '直接回答，最快，适合闲聊和简单操作' },
  minimal: { label: '极简', short: '极简', desc: '仅做最轻量的快速推演' },
  low: { label: '轻度', short: '轻度', desc: '想一下再答，速度和质量兼顾' },
  medium: { label: '适中', short: '适中', desc: '均衡推理，适合大多数多步任务' },
  high: { label: '深度', short: '深度', desc: '充分拆解复杂问题与工具编排' },
  xhigh: { label: '超深', short: '超深', desc: '长链条推演，适合高难度分析' },
  max: { label: '极限', short: '极限', desc: '模型最高推理强度，耗时和用量最高' }
}

const options = computed(() => {
  const list: Array<{ value: AgentReasoningLevel; label: string; short: string; desc: string }> = [
    { value: 'auto', ...LEVEL_META.auto }
  ]
  if (props.profile.canDisable) {
    list.push({ value: 'off', ...LEVEL_META.off })
  }
  for (const eff of props.profile.efforts) {
    const meta = LEVEL_META[eff]
    if (meta) list.push({ value: eff, ...meta })
  }
  return list
})

/** 跨模型切换时，把旧模型遗留档位平滑收敛到新模型实际支持的最近档位 */
const effectiveValue = computed<AgentReasoningLevel>(() => {
  const v = props.modelValue
  if (v === 'auto') return 'auto'
  if (v === 'off') {
    if (props.profile.canDisable) return 'off'
    return props.profile.efforts[0] ?? 'auto'
  }
  if (props.profile.efforts.includes(v)) return v
  if (!props.profile.efforts.length) return 'auto'
  const idx = AGENT_REASONING_EFFORT_ORDER.indexOf(v as AgentReasoningEffort)
  const candidates = [
    ...AGENT_REASONING_EFFORT_ORDER.slice(0, Math.max(idx, 0)).reverse(),
    ...AGENT_REASONING_EFFORT_ORDER.slice(idx + 1)
  ]
  return candidates.find((c) => props.profile.efforts.includes(c)) ?? 'auto'
})

const open = ref(false)
const triggerRef = ref<HTMLElement | null>(null)
const current = computed(
  () => options.value.find((o) => o.value === effectiveValue.value) ?? options.value[0]
)

// 文字长度变化时用 FLIP 让胶囊宽度平滑过渡，而不是「啪」地一跳
watch(
  () => current.value.short,
  async () => {
    const el = triggerRef.value
    if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const widthBefore = el.offsetWidth
    await nextTick()
    const widthAfter = el.offsetWidth
    if (!widthBefore || Math.abs(widthAfter - widthBefore) < 1) return
    gsap.killTweensOf(el)
    gsap.fromTo(
      el,
      { width: widthBefore },
      { width: widthAfter, duration: 0.28, ease: 'power3.out', clearProps: 'width' }
    )
  },
  { flush: 'pre' }
)

function onSelect(value: unknown): void {
  if (typeof value === 'string' && value !== props.modelValue) {
    emit('update:modelValue', value as AgentReasoningLevel)
  }
}
</script>

<template>
  <DropdownMenuRoot v-model:open="open">
    <DropdownMenuTrigger as-child>
      <button
        ref="triggerRef"
        type="button"
        class="ap-effort-trigger"
        :class="[`lv-${effectiveValue}`, { open }]"
        :aria-label="`思考强度：${current.label}`"
      >
        <Brain :size="13" class="brain" />
        <Transition name="ap-effort-label">
          <span :key="current.value" class="label">{{ current.short }}</span>
        </Transition>
        <ChevronUp :size="11" class="chev" />
      </button>
    </DropdownMenuTrigger>

    <DropdownMenuPortal>
      <DropdownMenuContent
        class="sh-select-content ap-effort-menu"
        side="top"
        align="start"
        :side-offset="8"
        :collision-padding="12"
      >
        <DropdownMenuLabel class="ap-effort-heading">思考强度 · 下一条消息生效</DropdownMenuLabel>
        <DropdownMenuRadioGroup :model-value="effectiveValue" @update:model-value="onSelect">
          <DropdownMenuRadioItem
            v-for="opt in options"
            :key="opt.value"
            :value="opt.value"
            class="sh-select-item ap-effort-item"
          >
            <span class="txt">
              <span class="name">{{ opt.label }}</span>
              <span class="desc">{{ opt.desc }}</span>
            </span>
            <DropdownMenuItemIndicator class="ind">
              <Check :size="13.5" />
            </DropdownMenuItemIndicator>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style scoped lang="scss">
.ap-effort-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  height: 30px;
  padding: 0 8px 0 9px;
  border-radius: 999px;
  border: 0;
  overflow: hidden;
  white-space: nowrap;
  background: transparent;
  color: var(--ap-text-2);
  font-family: var(--ap-font);
  font-size: 12px;
  cursor: pointer;
  outline: none;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.15s cubic-bezier(0.16, 1, 0.3, 1);

  &:hover,
  &.open {
    background: var(--ap-fill-soft);
    color: var(--ap-text);
  }

  &:active {
    transform: scale(0.95);
  }

  &:focus-visible {
    box-shadow: 0 0 0 2px var(--ap-ring);
  }

  .brain {
    flex-shrink: 0;
    transition:
      color 0.2s ease,
      opacity 0.2s ease;
  }

  .label {
    display: inline-block;
  }

  .chev {
    flex-shrink: 0;
    color: var(--ap-text-3);
    transition: transform 0.22s cubic-bezier(0.32, 0.72, 0, 1);
  }

  &.open .chev {
    transform: rotate(180deg);
  }

  // 档位越高，图标越「亮」：用强调色深浅暗示强度，不额外加徽章
  &.lv-off .brain {
    opacity: 0.45;
  }
  &.lv-minimal .brain,
  &.lv-low .brain {
    color: color-mix(in srgb, var(--ap-accent) 60%, var(--ap-text-2));
  }
  &.lv-medium .brain {
    color: color-mix(in srgb, var(--ap-accent) 82%, var(--ap-text-2));
  }
  &.lv-high .brain,
  &.lv-xhigh .brain,
  &.lv-max .brain {
    color: var(--ap-accent);
  }
  &.lv-xhigh,
  &.lv-max {
    color: var(--ap-accent);
  }
}

.ap-effort-label-enter-active,
.ap-effort-label-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.ap-effort-label-leave-active {
  position: absolute;
  left: 26px;
}
.ap-effort-label-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.ap-effort-label-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

:global(.sh-select-content.ap-effort-menu) {
  width: 252px;
  max-height: min(280px, var(--reka-dropdown-menu-content-available-height, 100vh));
  overflow-y: auto;
  overscroll-behavior-y: contain;
  transform-origin: var(--reka-dropdown-menu-content-transform-origin);
}

.ap-effort-heading {
  padding: 5px 11px 6px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ap-text-3);
  user-select: none;
}

.ap-effort-item {
  align-items: center;
  gap: 10px;
  padding: 7px 11px;

  .txt {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .name {
    font-size: 13px;
    line-height: 1.3;
  }

  .desc {
    font-size: 11px;
    line-height: 1.35;
    color: var(--ap-text-2);
    transition: color 0.12s ease;
  }

  .ind {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    color: var(--ap-accent);
  }

  &[data-highlighted] {
    .desc,
    .ind {
      color: rgba(255, 255, 255, 0.82);
    }
  }

  &[data-state='checked']:not([data-highlighted]) .name {
    color: var(--ap-accent);
    font-weight: 500;
  }
}
</style>
