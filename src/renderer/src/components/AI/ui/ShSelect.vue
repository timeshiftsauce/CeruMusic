<script setup lang="ts">
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport
} from 'reka-ui'
import { Check, ChevronsUpDown } from 'lucide-vue-next'

defineProps<{
  modelValue: string
  options: Array<{ value: string; label: string }>
  placeholder?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()
</script>

<template>
  <SelectRoot
    :model-value="modelValue"
    @update:model-value="(v) => v && emit('update:modelValue', String(v))"
  >
    <SelectTrigger class="ap-select-trigger" aria-label="选择服务">
      <SelectValue :placeholder="placeholder || '请选择'" />
      <ChevronsUpDown :size="13.5" class="ap-select-chevron" />
    </SelectTrigger>

    <SelectPortal>
      <SelectContent class="sh-select-content" position="popper" :side-offset="6">
        <SelectViewport class="sh-select-viewport">
          <SelectItem
            v-for="opt in options"
            :key="opt.value"
            :value="opt.value"
            class="sh-select-item"
          >
            <SelectItemText>{{ opt.label }}</SelectItemText>
            <SelectItemIndicator>
              <Check :size="13.5" />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>

<style scoped lang="scss">
.ap-select-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  border: 0;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
  color: var(--ap-text);
  font-family: var(--ap-font);
  font-size: 13px;
  cursor: pointer;
  outline: none;
  transition:
    background-color 0.16s ease,
    box-shadow 0.16s ease;

  &:hover {
    background: var(--ap-fill);
  }

  &:focus-visible,
  &[data-state='open'] {
    box-shadow:
      inset 0 0 0 1px var(--ap-accent),
      0 0 0 3px var(--ap-ring);
  }

  .ap-select-chevron {
    color: var(--ap-text-2);
    flex-shrink: 0;
  }
}
</style>
