<script setup lang="ts">
import { computed } from 'vue'
import { ProgressIndicator, ProgressRoot } from 'reka-ui'

const props = withDefaults(
  defineProps<{
    modelValue?: number
    max?: number
    tone?: 'accent' | 'success'
  }>(),
  {
    modelValue: 0,
    max: 100,
    tone: 'accent'
  }
)

const percentage = computed(() => {
  const safeMax = props.max > 0 ? props.max : 100
  const clamped = Math.min(safeMax, Math.max(0, Number(props.modelValue) || 0))
  return Math.round((clamped / safeMax) * 100)
})
</script>

<template>
  <ProgressRoot
    class="sh-progress-root"
    :model-value="props.modelValue"
    :max="props.max"
  >
    <ProgressIndicator
      class="sh-progress-indicator"
      :class="`is-${props.tone}`"
      :style="{ transform: `translateX(-${100 - percentage}%)` }"
    />
  </ProgressRoot>
</template>

<style scoped lang="scss">
.sh-progress-root {
  position: relative;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--ap-fill);
  overflow: hidden;
}

.sh-progress-indicator {
  width: 100%;
  height: 100%;
  border-radius: 999px;
  background: var(--ap-accent);
  transition: transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);

  &.is-success {
    background: var(--ap-success);
  }
}
</style>
