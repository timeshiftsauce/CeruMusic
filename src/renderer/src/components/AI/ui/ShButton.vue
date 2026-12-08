<script setup lang="ts">
import { computed } from 'vue'
import { Primitive } from 'reka-ui'
import { cva } from 'class-variance-authority'
import clsx from 'clsx'
import { Loader2 } from 'lucide-vue-next'

const buttonVariants = cva('ap-btn', {
  variants: {
    variant: {
      default: 'v-default',
      brand: 'v-brand',
      secondary: 'v-secondary',
      outline: 'v-outline',
      ghost: 'v-ghost',
      destructive: 'v-destructive'
    },
    size: {
      default: 's-default',
      sm: 's-sm',
      lg: 's-lg',
      icon: 's-icon',
      'icon-sm': 's-icon-sm'
    }
  },
  defaultVariants: {
    variant: 'default',
    size: 'default'
  }
})

const props = withDefaults(
  defineProps<{
    variant?: 'default' | 'brand' | 'secondary' | 'outline' | 'ghost' | 'destructive'
    size?: 'default' | 'sm' | 'lg' | 'icon' | 'icon-sm'
    as?: string
    type?: 'button' | 'submit' | 'reset'
    disabled?: boolean
    loading?: boolean
    block?: boolean
    pill?: boolean
  }>(),
  {
    variant: 'default',
    size: 'default',
    as: 'button',
    type: 'button',
    disabled: false,
    loading: false,
    block: false,
    pill: false
  }
)

const classes = computed(() =>
  clsx(
    buttonVariants({ variant: props.variant, size: props.size }),
    props.block && 'is-block',
    props.pill && 'is-pill'
  )
)
</script>

<template>
  <Primitive
    :as="as"
    :type="as === 'button' ? type : undefined"
    :disabled="disabled || loading"
    :class="classes"
  >
    <Loader2 v-if="loading" :size="14" class="ap-spin" />
    <slot />
  </Primitive>
</template>

<style scoped lang="scss">
.ap-btn {
  -webkit-app-region: no-drag;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  white-space: nowrap;
  border-radius: 999px;
  font-family: var(--ap-font);
  font-size: 13px;
  font-weight: 500;
  letter-spacing: -0.01em;
  line-height: 1;
  border: 0;
  cursor: pointer;
  user-select: none;
  outline: none;
  flex-shrink: 0;
  transition:
    background-color 0.18s ease,
    color 0.18s ease,
    transform 0.16s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.18s ease,
    filter 0.18s ease;

  &:focus-visible {
    box-shadow: 0 0 0 3px var(--ap-ring);
  }

  &:active:not(:disabled) {
    transform: scale(0.965);
  }

  &:disabled {
    opacity: 0.36;
    pointer-events: none;
  }

  &.is-block {
    width: 100%;
  }

  &.v-default,
  &.v-brand {
    background: var(--ap-accent);
    color: #ffffff;
    &:hover:not(:disabled) {
      filter: brightness(1.04);
    }
  }

  &.v-secondary {
    background: var(--ap-fill);
    color: var(--ap-text);
    &:hover:not(:disabled) {
      background: var(--ap-fill-hover);
    }
  }

  &.v-outline {
    background: var(--ap-fill-soft);
    color: var(--ap-text);
    box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
    &:hover:not(:disabled) {
      background: var(--ap-fill);
    }
  }

  &.v-ghost {
    background: transparent;
    color: var(--ap-text-2);
    &:hover:not(:disabled) {
      background: var(--ap-fill);
      color: var(--ap-text);
    }
  }

  &.v-destructive {
    background: color-mix(in srgb, var(--ap-danger) 14%, transparent);
    color: var(--ap-danger);
    &:hover:not(:disabled) {
      background: var(--ap-danger);
      color: #ffffff;
    }
  }

  &.s-default {
    height: 34px;
    padding: 0 15px;
  }

  &.s-sm {
    height: 28px;
    padding: 0 12px;
    font-size: 12px;
  }

  &.s-lg {
    height: 40px;
    padding: 0 20px;
    font-size: 14px;
    font-weight: 500;
  }

  &.s-icon {
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 50%;
  }

  &.s-icon-sm {
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
  }
}

.ap-spin {
  animation: apSpin 0.8s linear infinite;
}

@keyframes apSpin {
  to {
    transform: rotate(360deg);
  }
}
</style>
