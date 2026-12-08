<script setup lang="ts">
import { computed } from 'vue'
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'
import { Check } from 'lucide-vue-next'
import type { ShChoiceOption } from './ShRadioGroup.vue'

const props = withDefaults(
  defineProps<{
    modelValue?: string[]
    options: ShChoiceOption[]
    selectionMode?: 'single' | 'multiple'
    layout?: 'pills' | 'cards'
    disabled?: boolean
  }>(),
  {
    modelValue: () => [],
    selectionMode: 'single',
    layout: 'pills',
    disabled: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string[]): void
  (e: 'selectSingle', value: string): void
}>()

const rootValue = computed(() => {
  if (props.selectionMode === 'multiple') {
    return props.modelValue
  }
  return props.modelValue[0] ?? ''
})

function handleRootUpdate(val: unknown): void {
  if (props.selectionMode === 'multiple') {
    const next = Array.isArray(val) ? val.map((v) => String(v)) : []
    emit('update:modelValue', next)
    return
  }
  if (typeof val === 'string' && val) {
    emit('update:modelValue', [val])
    emit('selectSingle', val)
  } else if (!val && props.modelValue[0]) {
    // Keep selection or re-trigger single tap seamlessly
    emit('selectSingle', props.modelValue[0])
  }
}
</script>

<template>
  <ToggleGroupRoot
    :type="props.selectionMode"
    :model-value="rootValue"
    :disabled="props.disabled"
    class="sh-toggle-group"
    :class="[`is-${props.layout}`, `is-${props.selectionMode}`]"
    @update:model-value="handleRootUpdate"
  >
    <ToggleGroupItem
      v-for="opt in props.options"
      :key="opt.value"
      :value="opt.value"
      class="sh-toggle-item"
    >
      <span class="sh-toggle-head">
        <span class="sh-toggle-label">{{ opt.label }}</span>
        <span v-if="opt.recommended" class="sh-toggle-tag is-rec">推荐</span>
        <span v-else-if="opt.badge" class="sh-toggle-tag">{{ opt.badge }}</span>
        <span
          v-if="props.modelValue.includes(opt.value)"
          class="sh-toggle-check"
          aria-hidden="true"
        >
          <Check :size="11" :stroke-width="2.8" />
        </span>
      </span>
      <span v-if="opt.description && props.layout === 'cards'" class="sh-toggle-desc">
        {{ opt.description }}
      </span>
    </ToggleGroupItem>
  </ToggleGroupRoot>
</template>

<style scoped lang="scss">
.sh-toggle-group {
  width: 100%;

  &.is-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  &.is-cards {
    display: grid;
    grid-template-columns: 1fr;
    gap: 6px;
  }
}

.sh-toggle-item {
  -webkit-app-region: no-drag;
  appearance: none;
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
    color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.14s cubic-bezier(0.16, 1, 0.3, 1);

  .is-pills & {
    display: inline-flex;
    align-items: center;
    padding: 6.5px 12px;
    border-radius: 999px;
  }

  .is-cards & {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 100%;
    padding: 9px 12px;
    border-radius: 11px;
  }

  &:hover:not([data-disabled]) {
    background: var(--ap-fill);
    border-color: color-mix(in srgb, var(--ap-accent) 28%, var(--ap-hairline));
  }

  &:active:not([data-disabled]) {
    transform: scale(0.98);
  }

  &:focus-visible {
    box-shadow: 0 0 0 2.5px var(--ap-ring);
  }

  &[data-state='on'] {
    border-color: color-mix(in srgb, var(--ap-accent) 56%, transparent);
    background: var(--ap-accent-soft);
    color: var(--ap-accent);

    .sh-toggle-label {
      color: var(--ap-accent);
      font-weight: 600;
    }
  }

  &[data-disabled] {
    opacity: 0.58;
    cursor: default;
  }
}

.sh-toggle-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.sh-toggle-label {
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ap-text);
}

.sh-toggle-desc {
  font-size: 11.5px;
  line-height: 1.42;
  color: var(--ap-text-2);
}

.sh-toggle-tag {
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 5.5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: var(--ap-fill);
  color: var(--ap-text-2);
  flex-shrink: 0;

  &.is-rec {
    background: color-mix(in srgb, var(--ap-accent) 16%, transparent);
    color: var(--ap-accent);
  }
}

.sh-toggle-check {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ap-accent);
  flex-shrink: 0;
}
</style>
