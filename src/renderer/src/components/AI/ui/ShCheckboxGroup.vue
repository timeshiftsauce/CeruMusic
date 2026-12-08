<script setup lang="ts">
import { CheckboxGroupRoot, CheckboxIndicator, CheckboxRoot } from 'reka-ui'
import { Check } from 'lucide-vue-next'
import type { ShChoiceOption } from './ShRadioGroup.vue'

const props = withDefaults(
  defineProps<{
    modelValue?: string[]
    options: ShChoiceOption[]
    disabled?: boolean
  }>(),
  {
    modelValue: () => [],
    disabled: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string[]): void
}>()

function handleUpdate(values: unknown): void {
  if (Array.isArray(values)) {
    emit(
      'update:modelValue',
      values.map((v) => String(v))
    )
  }
}
</script>

<template>
  <CheckboxGroupRoot
    class="sh-checkbox-group"
    :model-value="props.modelValue"
    :disabled="props.disabled"
    @update:model-value="handleUpdate"
  >
    <label
      v-for="opt in props.options"
      :key="opt.value"
      class="sh-checkbox-card"
      :class="{
        'is-checked': props.modelValue.includes(opt.value),
        'is-disabled': props.disabled
      }"
    >
      <CheckboxRoot :value="opt.value" class="sh-checkbox-box">
        <CheckboxIndicator class="sh-checkbox-ind">
          <Check :size="11" :stroke-width="3" />
        </CheckboxIndicator>
      </CheckboxRoot>

      <span class="sh-checkbox-body">
        <span class="sh-checkbox-title-row">
          <span class="sh-checkbox-label">{{ opt.label }}</span>
          <span v-if="opt.recommended" class="sh-choice-badge is-rec">推荐</span>
          <span v-else-if="opt.badge" class="sh-choice-badge">{{ opt.badge }}</span>
        </span>
        <span v-if="opt.description" class="sh-checkbox-desc">{{ opt.description }}</span>
      </span>
    </label>
  </CheckboxGroupRoot>
</template>

<style scoped lang="scss">
.sh-checkbox-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.sh-checkbox-card {
  -webkit-app-region: no-drag;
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
  cursor: pointer;
  user-select: none;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    transform 0.14s cubic-bezier(0.16, 1, 0.3, 1);

  &:hover:not(.is-disabled) {
    background: var(--ap-fill);
  }

  &:active:not(.is-disabled) {
    transform: scale(0.99);
  }

  &.is-checked {
    border-color: color-mix(in srgb, var(--ap-accent) 52%, transparent);
    background: var(--ap-accent-soft);
  }

  &.is-disabled {
    opacity: 0.55;
    cursor: default;
  }
}

.sh-checkbox-box {
  appearance: none;
  margin-top: 2px;
  padding: 0;
  width: 16px;
  height: 16px;
  border-radius: 5px;
  border: 1.5px solid var(--ap-text-3);
  background: transparent;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: inherit;
  outline: none;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;

  &:focus-visible {
    box-shadow: 0 0 0 2.5px var(--ap-ring);
  }

  &[data-state='checked'] {
    border-color: var(--ap-accent);
    background: var(--ap-accent);
  }
}

.sh-checkbox-ind {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.sh-checkbox-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sh-checkbox-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.sh-checkbox-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ap-text);
}

.sh-checkbox-desc {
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
</style>
