<script setup lang="ts">
import { computed, ref } from 'vue'
import { Eye, EyeOff, X } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    modelValue?: string
    type?: 'text' | 'password'
    placeholder?: string
    clearable?: boolean
    disabled?: boolean
  }>(),
  {
    modelValue: '',
    type: 'text',
    placeholder: '',
    clearable: false,
    disabled: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

const revealed = ref(false)
const actualType = computed(() =>
  props.type === 'password' ? (revealed.value ? 'text' : 'password') : props.type
)

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="ap-input-wrap" :class="{ 'is-disabled': disabled }">
    <input
      class="ap-input"
      :type="actualType"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      autocomplete="off"
      spellcheck="false"
      @input="onInput"
    />
    <div v-if="(clearable && modelValue) || type === 'password'" class="ap-input-actions">
      <button
        v-if="clearable && modelValue && !disabled"
        type="button"
        class="ap-icon-btn"
        tabindex="-1"
        aria-label="清空"
        @click="emit('update:modelValue', '')"
      >
        <X :size="13" />
      </button>
      <button
        v-if="type === 'password'"
        type="button"
        class="ap-icon-btn"
        tabindex="-1"
        :aria-label="revealed ? '隐藏' : '显示'"
        @click="revealed = !revealed"
      >
        <EyeOff v-if="revealed" :size="14" />
        <Eye v-else :size="14" />
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.ap-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  height: 38px;
  border-radius: 11px;
  background: var(--ap-fill-soft);
  box-shadow: inset 0 0 0 0.5px var(--ap-hairline);
  transition:
    background-color 0.18s ease,
    box-shadow 0.18s ease;

  &:focus-within {
    background: var(--ap-card-hover);
    box-shadow:
      inset 0 0 0 1px var(--ap-accent),
      0 0 0 3px var(--ap-ring);
  }

  &.is-disabled {
    opacity: 0.45;
    pointer-events: none;
  }
}

.ap-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 13px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ap-text);
  font-family: var(--ap-font);
  font-size: 13px;

  &::placeholder {
    color: var(--ap-text-3);
  }
}

.ap-input-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding-right: 7px;
}

.ap-icon-btn {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ap-text-3);
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;

  &:hover {
    background: var(--ap-fill);
    color: var(--ap-text-2);
  }
}
</style>
