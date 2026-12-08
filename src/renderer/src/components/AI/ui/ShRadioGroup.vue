<script setup lang="ts">
import { RadioGroupIndicator, RadioGroupItem, RadioGroupRoot } from 'reka-ui'

export interface ShChoiceOption {
  value: string
  label: string
  description?: string
  badge?: string
  recommended?: boolean
}

const props = withDefaults(
  defineProps<{
    modelValue?: string
    options: ShChoiceOption[]
    disabled?: boolean
    compact?: boolean
  }>(),
  {
    modelValue: '',
    disabled: false,
    compact: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

function handleUpdate(val: unknown): void {
  if (typeof val === 'string') {
    emit('update:modelValue', val)
  }
}
</script>

<template>
  <RadioGroupRoot
    class="sh-radio-group"
    :class="{ 'is-compact': compact }"
    :model-value="props.modelValue"
    :disabled="props.disabled"
    @update:model-value="handleUpdate"
  >
    <RadioGroupItem
      v-for="opt in props.options"
      :key="opt.value"
      :value="opt.value"
      class="sh-radio-card"
    >
      <span class="sh-radio-control" aria-hidden="true">
        <RadioGroupIndicator class="sh-radio-dot" />
      </span>

      <span class="sh-radio-body">
        <span class="sh-radio-title-row">
          <span class="sh-radio-label">{{ opt.label }}</span>
          <span v-if="opt.recommended" class="sh-choice-badge is-rec">推荐</span>
          <span v-else-if="opt.badge" class="sh-choice-badge">{{ opt.badge }}</span>
        </span>
        <span v-if="opt.description" class="sh-radio-desc">{{ opt.description }}</span>
      </span>
    </RadioGroupItem>
  </RadioGroupRoot>
</template>

<style scoped lang="scss">
.sh-radio-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  max-height: 256px;
  overflow-y: auto;
  padding-right: 2px;

  &::-webkit-scrollbar {
    width: 5px;
  }
  &::-webkit-scrollbar-track {
    background: transparent;
  }
  &::-webkit-scrollbar-thumb {
    border-radius: 3px;
    background: var(--ap-scrollbar-thumb);
  }
  &::-webkit-scrollbar-thumb:hover {
    background: var(--ap-scrollbar-thumb-hover);
  }

  &.is-compact {
    gap: 5px;
  }
}

.sh-radio-card {
  -webkit-app-region: no-drag;
  appearance: none;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border-radius: 11px;
  border: 0.5px solid var(--ap-hairline);
  background: var(--ap-fill-soft);
  color: var(--ap-text);
  font-family: var(--ap-font);
  text-align: left;
  cursor: pointer;
  outline: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.14s cubic-bezier(0.16, 1, 0.3, 1);

  &:hover:not([data-disabled]) {
    background: var(--ap-fill);
  }

  &:active:not([data-disabled]) {
    transform: scale(0.99);
  }

  &:focus-visible {
    box-shadow: 0 0 0 2.5px var(--ap-ring);
  }

  &[data-state='checked'] {
    border-color: color-mix(in srgb, var(--ap-accent) 52%, transparent);
    background: var(--ap-accent-soft);

    .sh-radio-control {
      border-color: var(--ap-accent);
      background: var(--ap-accent);
    }
  }

  &[data-disabled] {
    opacity: 0.55;
    cursor: default;
  }
}

.sh-radio-control {
  margin-top: 2px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  border: 1.5px solid var(--ap-text-3);
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.sh-radio-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #ffffff;
  animation: shDotPop 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

.sh-radio-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sh-radio-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.sh-radio-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ap-text);
}

.sh-radio-desc {
  font-size: 11.5px;
  line-height: 1.42;
  color: var(--ap-text-2);
}

.sh-choice-badge {
  display: inline-flex;
  align-items: center;
  height: 17px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--ap-fill);
  color: var(--ap-text-2);

  &.is-rec {
    background: color-mix(in srgb, var(--ap-accent) 16%, transparent);
    color: var(--ap-accent);
  }
}

@keyframes shDotPop {
  from {
    transform: scale(0.35);
    opacity: 0;
  }
  to {
    transform: scale(1);
    opacity: 1;
  }
}
</style>
