<template>
  <div class="market-skeleton" :class="kind" role="status" :aria-label="label">
    <div v-for="n in kind === 'permissions' ? 4 : 3" :key="n" class="shape" aria-hidden="true">
      <i /><i /><i />
    </div>
  </div>
</template>
<script setup lang="ts">
defineProps<{ kind: 'readme' | 'permissions' | 'catalog'; label: string }>()
</script>
<style scoped>
.market-skeleton {
  display: grid;
  gap: 22px;
  padding: 3px 0;
  pointer-events: none;
  overflow: hidden;
  position: relative;
  isolation: isolate;
}
.shape {
  display: grid;
  gap: 9px;
}
.shape i {
  display: block;
  height: 9px;
  border-radius: 4px;
  background: var(--td-bg-color-secondarycontainer-active, var(--td-component-border));
  opacity: 0.6;
}
.shape i:first-child {
  width: 40%;
  height: 13px;
  margin-bottom: 3px;
}
.shape i:nth-child(2) {
  width: 96%;
}
.shape i:last-child {
  width: 72%;
}
.shape:nth-child(2) i:first-child {
  width: 53%;
}
.shape:nth-child(3) i:last-child {
  width: 87%;
}
.permissions {
  gap: 0;
  border: 1px solid var(--td-component-border);
  border-radius: 13px;
  padding: 0;
}
.permissions .shape {
  padding: 15px 13px;
  background: var(--td-bg-color-container);
}
.permissions .shape + .shape {
  border-top: 1px solid var(--td-component-border);
}
.catalog {
  grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr));
  gap: 12px;
}
.catalog .shape {
  border-radius: 12px;
  padding: 20px;
  border: 1px solid var(--td-component-border);
}
@media (prefers-reduced-motion: no-preference) {
  .market-skeleton {
    animation: skeleton-in 180ms ease-out both;
  }
  .market-skeleton::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      100deg,
      transparent 26%,
      color-mix(in srgb, var(--td-bg-color-container) 52%, transparent) 50%,
      transparent 74%
    );
    animation: skeleton-sweep 1.8s ease-in-out infinite;
  }
}
@keyframes skeleton-sweep {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(100%);
  }
}
@keyframes skeleton-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
</style>
