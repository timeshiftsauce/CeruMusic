<script setup lang="ts">
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'

withDefaults(
  defineProps<{
    content: string
    side?: 'top' | 'bottom' | 'left' | 'right'
  }>(),
  {
    side: 'bottom'
  }
)
</script>

<template>
  <TooltipProvider :delay-duration="240">
    <TooltipRoot>
      <TooltipTrigger as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent class="sh-tooltip-content" :side="side" :side-offset="6">
          {{ content }}
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>
