<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronDown, Circle, ListTodo, Loader2, Minus, X } from 'lucide-vue-next'
import type { AgentTaskPlanPayload } from '@common/agent/types'
import ShExpand from './ui/ShExpand.vue'
import ShProgress from './ui/ShProgress.vue'

const props = withDefaults(
  defineProps<{
    plan: AgentTaskPlanPayload
    streaming?: boolean
  }>(),
  {
    streaming: false
  }
)

const emit = defineEmits<{
  (e: 'dismiss'): void
}>()

const expanded = ref(true)
let collapseTimer: number | null = null

const allDone = computed(
  () => props.plan.totalCount > 0 && props.plan.completedCount >= props.plan.totalCount
)

const activeStepTitle = computed(() => {
  if (allDone.value) return '全部步骤已完成'
  const active = props.plan.steps.find((s) => s.status === 'in_progress')
  if (active) return active.title
  const nextPending = props.plan.steps.find((s) => s.status === 'pending')
  return nextPending?.title || ''
})

watch(
  [allDone, () => props.streaming],
  ([done, isStreaming]) => {
    if (collapseTimer !== null) {
      window.clearTimeout(collapseTimer)
      collapseTimer = null
    }
    if (done && !isStreaming) {
      collapseTimer = window.setTimeout(() => {
        expanded.value = false
        collapseTimer = null
      }, 1200)
    } else if (isStreaming && !done) {
      expanded.value = true
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (collapseTimer !== null) {
    window.clearTimeout(collapseTimer)
  }
})
</script>

<template>
  <div class="ap-plan-dock" :class="{ 'is-done': allDone }">
    <div class="plan-top-bar" @click="expanded = !expanded">
      <span class="plan-icon" :class="{ 'is-done': allDone }">
        <Check v-if="allDone" :size="11.5" :stroke-width="2.8" />
        <Loader2 v-else-if="streaming" :size="12" class="spin" />
        <ListTodo v-else :size="12" />
      </span>

      <div class="plan-headline">
        <span class="plan-title">{{ plan.title }}</span>
        <span v-if="!expanded && activeStepTitle" class="plan-sub">· {{ activeStepTitle }}</span>
      </div>

      <span class="plan-count">{{ plan.completedCount }}/{{ plan.totalCount }}</span>

      <span class="plan-chev" :class="{ open: expanded }" aria-hidden="true">
        <ChevronDown :size="13" />
      </span>

      <button
        v-if="!streaming || allDone"
        type="button"
        class="plan-close"
        title="关闭进度卡片"
        aria-label="关闭进度卡片"
        @click.stop="emit('dismiss')"
      >
        <X :size="12" />
      </button>
    </div>

    <ShProgress
      class="plan-bar"
      :model-value="plan.completedCount"
      :max="Math.max(1, plan.totalCount)"
      :tone="allDone ? 'success' : 'accent'"
    />

    <ShExpand :open="expanded">
      <div class="plan-steps">
        <div
          v-for="(step, idx) in plan.steps"
          :key="`${idx}-${step.title}`"
          class="plan-step-row"
          :class="`is-${step.status}`"
        >
          <span class="step-dot" aria-hidden="true">
            <Check v-if="step.status === 'done'" :size="11" :stroke-width="2.8" />
            <Loader2 v-else-if="step.status === 'in_progress'" :size="11.5" class="spin" />
            <Minus v-else-if="step.status === 'skipped'" :size="11" />
            <Circle v-else :size="9" />
          </span>
          <span class="step-title">{{ step.title }}</span>
        </div>
      </div>
    </ShExpand>
  </div>
</template>

<style scoped lang="scss">
.ap-plan-dock {
  -webkit-app-region: no-drag;
  display: flex;
  flex-direction: column;
  width: 100%;
  margin-bottom: 7px;
  padding: 8px 11px 9px;
  border-radius: 14px;
  border: 0.5px solid var(--ap-hairline);
  background: var(--ap-card);
  backdrop-filter: saturate(180%) blur(20px);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  box-shadow: var(--ap-shadow-card);
  font-family: var(--ap-font);
}

.plan-top-bar {
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  user-select: none;
  margin-bottom: 6px;
}

.plan-icon {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: var(--ap-accent-soft);
  color: var(--ap-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  &.is-done {
    background: color-mix(in srgb, var(--ap-success) 16%, transparent);
    color: var(--ap-success);
  }
}

.plan-headline {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  overflow: hidden;
}

.plan-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ap-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plan-sub {
  font-size: 11.5px;
  color: var(--ap-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plan-count {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ap-text-2);
  flex-shrink: 0;
}

.plan-chev {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ap-text-3);
  transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  flex-shrink: 0;

  &.open {
    transform: rotate(180deg);
  }
}

.plan-close {
  appearance: none;
  border: 0;
  background: transparent;
  width: 19px;
  height: 19px;
  padding: 0;
  border-radius: 999px;
  color: var(--ap-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;

  &:hover {
    background: var(--ap-fill);
    color: var(--ap-text);
  }
}

.plan-bar {
  height: 3.5px;
}

.plan-steps {
  display: flex;
  flex-direction: column;
  gap: 4.5px;
  padding-top: 8px;
  max-height: 132px;
  overflow-y: auto;

  &::-webkit-scrollbar {
    width: 4px;
  }
  &::-webkit-scrollbar-thumb {
    border-radius: 2px;
    background: var(--ap-scrollbar-thumb);
  }
}

.plan-step-row {
  display: flex;
  align-items: center;
  gap: 6.5px;
  font-size: 11.5px;
  line-height: 1.35;
  color: var(--ap-text-2);

  &.is-done {
    color: var(--ap-text-2);

    .step-dot {
      color: var(--ap-success);
    }
  }

  &.is-in_progress {
    color: var(--ap-text);
    font-weight: 500;

    .step-dot {
      color: var(--ap-accent);
    }
  }

  &.is-skipped {
    opacity: 0.52;
    text-decoration: line-through;
  }

  &.is-pending .step-dot {
    color: var(--ap-text-3);
  }
}

.step-dot {
  width: 13px;
  height: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.step-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spin {
  animation: apPlanSpin 0.9s linear infinite;
}

@keyframes apPlanSpin {
  to {
    transform: rotate(360deg);
  }
}
</style>
