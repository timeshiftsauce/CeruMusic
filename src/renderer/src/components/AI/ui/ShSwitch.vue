<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'

defineProps<{
  modelValue: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()
</script>

<template>
  <SwitchRoot
    class="ap-switch"
    :model-value="modelValue"
    :disabled="disabled"
    @update:model-value="(v) => emit('update:modelValue', Boolean(v))"
  >
    <SwitchThumb class="ap-switch-thumb" />
  </SwitchRoot>
</template>

<style scoped lang="scss">
// Authentic iOS / macOS System Settings pill switch
.ap-switch {
  display: inline-flex;
  align-items: center;
  width: 40px;
  height: 23px;
  padding: 2px;
  border-radius: 999px;
  border: 0;
  background: var(--ap-fill);
  cursor: pointer;
  flex-shrink: 0;
  outline: none;
  transition: background-color 0.22s cubic-bezier(0.32, 0.72, 0, 1);

  &[data-state='checked'] {
    background: var(--ap-success);
  }

  &:focus-visible {
    box-shadow: 0 0 0 3px var(--ap-ring);
  }

  &:disabled {
    opacity: 0.4;
    pointer-events: none;
  }
}

.ap-switch-thumb {
  display: block;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow:
    0 2px 5px rgba(0, 0, 0, 0.18),
    0 0.5px 1px rgba(0, 0, 0, 0.1);
  transition: transform 0.22s cubic-bezier(0.32, 0.72, 0, 1);

  &[data-state='checked'] {
    transform: translateX(17px);
  }
}
</style>
