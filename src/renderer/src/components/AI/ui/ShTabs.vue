<script setup lang="ts">
import { TabsContent, TabsIndicator, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { Check } from 'lucide-vue-next'

export interface ShTabItem {
  value: string
  label: string
  answered?: boolean
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    items: ShTabItem[]
  }>(),
  {}
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

function handleUpdate(val: string | number): void {
  emit('update:modelValue', String(val))
}
</script>

<template>
  <TabsRoot
    class="sh-tabs-root"
    :model-value="props.modelValue"
    :unmount-on-hide="false"
    @update:model-value="handleUpdate"
  >
    <TabsList class="sh-tabs-list">
      <TabsIndicator class="sh-tabs-indicator">
        <span class="sh-tabs-indicator-pill" />
      </TabsIndicator>

      <TabsTrigger
        v-for="(item, idx) in props.items"
        :key="item.value"
        :value="item.value"
        class="sh-tabs-trigger"
      >
        <span v-if="item.answered" class="sh-tab-done" aria-hidden="true">
          <Check :size="10" :stroke-width="3" />
        </span>
        <span v-else class="sh-tab-index">{{ idx + 1 }}</span>
        <span class="sh-tab-label">{{ item.label }}</span>
      </TabsTrigger>
    </TabsList>

    <TabsContent
      v-for="item in props.items"
      :key="item.value"
      :value="item.value"
      class="sh-tabs-content"
    >
      <slot :name="item.value" :item="item" />
    </TabsContent>
  </TabsRoot>
</template>

<style scoped lang="scss">
.sh-tabs-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
}

.sh-tabs-list {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--ap-fill);
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.sh-tabs-indicator {
  position: absolute;
  left: 0;
  top: 3px;
  bottom: 3px;
  width: var(--reka-tabs-indicator-size);
  transform: translateX(var(--reka-tabs-indicator-position));
  transition:
    width 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  pointer-events: none;
}

.sh-tabs-indicator-pill {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 7.5px;
  background: var(--ap-segment-active);
  box-shadow: var(--ap-segment-shadow);
}

.sh-tabs-trigger {
  -webkit-app-region: no-drag;
  position: relative;
  z-index: 1;
  flex: 1;
  min-width: 0;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 5px 9px;
  border-radius: 7.5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-family: var(--ap-font);
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ap-text-2);
  cursor: pointer;
  white-space: nowrap;
  outline: none;
  transition: color 0.16s ease;

  &[data-state='active'] {
    color: var(--ap-text);
    font-weight: 600;
  }

  &:focus-visible {
    box-shadow: 0 0 0 2px var(--ap-ring);
  }
}

.sh-tab-index {
  width: 15px;
  height: 15px;
  border-radius: 999px;
  background: var(--ap-fill);
  color: var(--ap-text-2);
  font-size: 10px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sh-tab-done {
  width: 15px;
  height: 15px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ap-accent) 18%, transparent);
  color: var(--ap-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sh-tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.sh-tabs-content {
  outline: none;

  &[hidden] {
    display: none;
  }
}
</style>
