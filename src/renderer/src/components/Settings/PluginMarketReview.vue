<template>
  <div class="review">
    <div class="narrow-tabs" role="group" aria-label="插件详情">
      <button :aria-pressed="pane === 'readme'" @click="pane = 'readme'">插件说明</button>
      <button :aria-pressed="pane === 'permissions'" @click="pane = 'permissions'">
        环境与权限
      </button>
    </div>
    <div class="review-columns" :data-pane="pane">
      <PluginMarketReadme :entry="entry" :node-id="nodeId" />
      <section class="permission-pane" tabindex="0" aria-label="运行环境与申请权限">
        <div class="env-box" :class="{ incompatible: !compatibility.compatible }">
          <div class="env-heading">
            <h4><t-icon name="layers" />运行环境要求</h4>
            <span class="env-badge" :class="compatibility.compatible ? 'ok' : 'fail'">
              {{
                compatibility.compatible
                  ? '当前环境已满足'
                  : compatibility.shortReason || '环境不兼容'
              }}
            </span>
          </div>
          <ul class="env-list">
            <li>
              <span class="env-label">插件协议</span>
              <span class="env-value">Ceru Plugin V{{ entry.apiVersion }}</span>
            </li>
            <li v-for="item in compatibility.checks" :key="item.key">
              <span class="env-label">{{ item.label }}</span>
              <span class="env-value" :class="{ mismatch: !item.satisfied }">
                {{ item.required }}
                <small>（当前 {{ item.current }}）</small>
              </span>
            </li>
            <li v-if="!compatibility.checks.length">
              <span class="env-label">版本限制</span>
              <span class="env-value">无额外客户端版本限制（兼容当前澜音）</span>
            </li>
          </ul>
          <p v-if="!compatibility.compatible" class="env-alert" role="alert">
            {{ compatibility.reasons.join('；') }}
          </p>
        </div>

        <div class="permissions-heading">
          <h4><t-icon name="secured" />申请的权限</h4>
          <span v-if="review">{{ review.permissions.length }} 项</span>
        </div>
        <div v-if="changedPermissionCount > 0" class="permission-diff-notice" role="status">
          本次更新包含 {{ changedPermissionCount }} 项新增或范围变更权限，请核对后再安装。
        </div>
        <Transition name="market-content" mode="out-in">
          <div v-if="error" class="review-status" role="alert">
            <span>{{ error }}</span
            ><t-button size="small" variant="outline" @click="$emit('retry')">重新读取</t-button>
          </div>
          <PluginMarketSkeleton
            v-else-if="!review"
            kind="permissions"
            label="正在校验安装包并读取权限"
          />
          <div v-else-if="!review.permissions.length" class="review-status">
            这个插件没有声明权限。
          </div>
          <ul v-else class="requests">
            <li
              v-for="p in review.permissions"
              :key="p.key"
              :class="{ elevated: p.name === 'runtime.trusted', changed: Boolean(p.change) }"
            >
              <div class="request-heading">
                <strong>{{ p.title }}</strong
                ><span v-if="p.change" class="change">{{ p.change }}</span
                ><small>{{ p.optional ? '可选' : '必需' }}</small>
              </div>
              <p>{{ p.reason }}</p>
              <p v-if="p.name === 'runtime.trusted'" class="trust-note">
                允许后可运行原生代码并访问本机文件。
              </p>
              <details v-if="p.scope && Object.keys(p.scope).length">
                <summary>查看访问范围</summary>
                <dl>
                  <template v-for="(value, key) in p.scope" :key="key"
                    ><dt>{{ key }}</dt>
                    <dd>{{ scopeText(value) }}</dd></template
                  >
                </dl>
              </details>
              <code>{{ p.name }}</code>
            </li>
          </ul>
        </Transition>
        <p v-if="review?.componentViews" class="note">此插件包含在应用内运行的界面组件。</p>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { MarketEntry, MarketReview } from '@common/pluginMarket'
import {
  evaluatePluginCompatibility,
  type HostEnvironment
} from '@common/pluginCompatibility'
import PluginMarketSkeleton from './PluginMarketSkeleton.vue'
import PluginMarketReadme from './PluginMarketReadme.vue'
import './pluginPermissionDialog.css'

const props = defineProps<{
  entry: MarketEntry
  nodeId?: string | null
  host?: HostEnvironment
  review?: MarketReview
  error: string
}>()
defineEmits<{ retry: [] }>()

const pane = ref<'readme' | 'permissions'>('readme')

const compatibility = computed(() => {
  if (props.review?.compatibility) return props.review.compatibility
  return evaluatePluginCompatibility(
    props.review?.requires ?? props.entry.requires,
    props.entry.apiVersion,
    props.host
  )
})

const changedPermissionCount = computed(
  () => props.review?.permissions.filter((p) => Boolean(p.change)).length ?? 0
)

function scopeText(value: unknown): string {
  if (Array.isArray(value)) return value.map(scopeText).join('、')
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value)
}
</script>
<style scoped>
.review {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 0;
  padding: 0;
  color: var(--td-text-color-primary);
}
.review h3,
.review h4,
.review p,
.review ul {
  margin: 0;
}
.note {
  color: var(--td-text-color-secondary);
  line-height: 1.65;
  font-size: 12px;
}
.env-box {
  margin-bottom: 18px;
  padding: 13px 14px;
  border: 1px solid var(--td-component-border);
  border-radius: 11px;
  background: var(--td-bg-color-container);
}
.env-box.incompatible {
  border-color: color-mix(in srgb, var(--td-error-color) 45%, var(--td-component-border));
  background: color-mix(in srgb, var(--td-error-color) 6%, var(--td-bg-color-container));
}
.env-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.env-heading h4 {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
}
.env-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
}
.env-badge.ok {
  color: var(--td-success-color);
  background: color-mix(in srgb, var(--td-success-color) 14%, transparent);
}
.env-badge.fail {
  color: var(--td-error-color);
  background: color-mix(in srgb, var(--td-error-color) 14%, transparent);
}
.env-list {
  list-style: none;
  padding: 0;
  display: grid;
  gap: 6px;
  font-size: 12px;
}
.env-list li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}
.env-label {
  color: var(--td-text-color-secondary);
  flex-shrink: 0;
}
.env-value {
  font-variant-numeric: tabular-nums;
  text-align: right;
  font-weight: 500;
}
.env-value small {
  font-weight: 400;
  color: var(--td-text-color-secondary);
}
.env-value.mismatch {
  color: var(--td-error-color);
  font-weight: 600;
}
.env-alert {
  margin-top: 9px !important;
  padding-top: 8px;
  border-top: 1px dashed color-mix(in srgb, var(--td-error-color) 35%, var(--td-component-border));
  font-size: 12px;
  line-height: 1.55;
  color: var(--td-error-color);
}
.permission-diff-notice {
  margin-bottom: 10px;
  padding: 8px 11px;
  border-radius: 8px;
  font-size: 12px;
  color: var(--td-brand-color);
  background: var(--td-brand-color-light);
}
.permissions-heading,
.permissions-heading h4,
.request-heading {
  display: flex;
  align-items: center;
  gap: 7px;
}
.permissions-heading {
  justify-content: space-between;
}
.permissions-heading h4 {
  font-size: 15px;
}
.permissions-heading > span,
.request-heading small,
code {
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.requests {
  list-style: none;
  padding: 0;
  border: 1px solid var(--td-component-border);
  border-radius: 11px;
  overflow: hidden;
  background: var(--td-bg-color-container);
}
.requests li {
  padding: 11px 13px;
}
.requests li + li {
  border-top: 1px solid var(--td-component-border);
}
.requests li.changed {
  background: color-mix(in srgb, var(--td-brand-color) 5%, var(--td-bg-color-container));
}
.requests li p {
  margin: 3px 0 1px;
  font-size: 13px;
  color: var(--td-text-color-secondary);
}
.request-heading small {
  margin-left: auto;
}
.request-heading .change {
  font-size: 11px;
  color: var(--td-brand-color);
  background: var(--td-brand-color-light);
  padding: 1px 6px;
  border-radius: 4px;
  font-weight: 600;
}
.requests code {
  font-size: 11px;
  overflow-wrap: anywhere;
}
.elevated {
  background: var(--td-warning-color-light);
}
summary {
  cursor: pointer;
  width: fit-content;
  color: var(--td-brand-color);
  font-size: 12px;
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  padding: 8px 10px;
  margin: 5px 0;
  background: var(--td-bg-color-secondarycontainer);
  border-radius: 6px;
  font-size: 12px;
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.review-status {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 16px;
  border-radius: 9px;
  background: var(--td-bg-color-secondarycontainer);
}
.review-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.48fr) minmax(300px, 1fr);
  min-height: 0;
  flex: 1;
}
.permission-pane {
  min-height: 0;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--td-scrollbar-color) transparent;
  border-left: 1px solid var(--td-component-border);
  padding: 20px clamp(16px, 2vw, 24px);
  background: color-mix(
    in srgb,
    var(--td-bg-color-secondarycontainer) 38%,
    var(--td-bg-color-container)
  );
}
.permission-pane .permissions-heading {
  border: 0;
  padding: 0;
  margin: 0 0 12px;
}
.permission-pane .note {
  margin-top: 12px;
}
.narrow-tabs {
  display: none;
}
@media (max-width: 740px) {
  .review-columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .narrow-tabs {
    display: flex;
    gap: 5px;
    padding: 6px 14px;
    border-bottom: 1px solid var(--td-component-border);
  }
  .narrow-tabs button {
    border: 0;
    background: transparent;
    border-radius: 6px;
    padding: 5px 12px;
    color: var(--td-text-color-secondary);
    cursor: pointer;
  }
  .narrow-tabs button[aria-pressed='true'] {
    background: var(--td-brand-color-light);
    color: var(--td-brand-color);
  }
  .review-columns[data-pane='permissions'] :deep(.readme-pane),
  .review-columns[data-pane='readme'] .permission-pane {
    display: none;
  }
  .permission-pane {
    border: 0;
  }
}
</style>
