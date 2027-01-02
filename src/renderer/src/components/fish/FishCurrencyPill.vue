<script setup lang="ts">
import FishIcon, { type FishIconVariant } from './FishIcon.vue'

withDefaults(
  defineProps<{
    amountText: string
    unitLabel?: string
    variant?: FishIconVariant
    compact?: boolean
    clickable?: boolean
  }>(),
  {
    unitLabel: '小鱼干',
    variant: 'coin-face',
    compact: false,
    clickable: false
  }
)

const emit = defineEmits<{
  (e: 'click'): void
}>()
</script>

<template>
  <component
    :is="clickable ? 'button' : 'div'"
    :type="clickable ? 'button' : undefined"
    class="fish-pill"
    :class="{ compact, clickable }"
    @click="clickable ? emit('click') : undefined"
  >
    <FishIcon :size="compact ? 17 : 20" :variant="variant" />
    <span class="fish-pill-amount">{{ amountText }}</span>
    <span v-if="unitLabel" class="fish-pill-unit">{{ unitLabel }}</span>
  </component>
</template>

<style scoped lang="scss">
.fish-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 11px 4px 5px;
  border-radius: 999px;
  background: #fff3dc;
  border: 1px solid rgba(246, 185, 142, 0.62);
  color: #5d2d18;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  transition:
    transform 0.14s cubic-bezier(0.22, 1, 0.36, 1),
    background-color 0.16s ease,
    border-color 0.16s ease;

  &.compact {
    gap: 5px;
    padding: 3px 9px 3px 4px;
  }

  &.clickable {
    cursor: pointer;

    &:hover {
      background: #ffebd0;
      border-color: rgba(242, 132, 92, 0.72);
    }

    &:active {
      transform: scale(0.95);
    }
  }
}

.fish-pill-amount {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.01em;

  .compact & {
    font-size: 12px;
  }
}

.fish-pill-unit {
  font-size: 11px;
  font-weight: 500;
  color: #9a5032;

  .compact & {
    font-size: 10.5px;
  }
}
</style>

<style lang="scss">
:root[theme-mode='dark'] .fish-pill,
.dark .fish-pill {
  background: rgba(250, 142, 115, 0.16);
  border-color: rgba(250, 142, 115, 0.36);
  color: #ffecd1;

  &.clickable:hover {
    background: rgba(250, 142, 115, 0.24);
  }

  .fish-pill-unit {
    color: rgba(255, 220, 168, 0.86);
  }
}
</style>
