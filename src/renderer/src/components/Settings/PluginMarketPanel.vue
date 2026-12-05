<template>
  <section class="market">
    <div class="catalog-scroll">
      <div class="masthead">
        <div class="cover-art" aria-hidden="true"><i /><i /><i /></div>
        <div class="masthead-copy">
          <h2>社区插件库</h2>
          <p>CeruMusic 社区维护 · {{ state?.entries.length ?? '…' }} 个插件版本</p>
        </div>
        <button class="route-link" @click="openNodes" :disabled="!state">
          <span class="indicator" :class="{ online: hasRoute }" /><span
            ><strong>网络节点</strong><small>{{ connection }}</small></span
          ><t-icon name="chevron-right" />
        </button>
      </div>
      <div class="market-tools">
        <div
          class="filters"
          :style="{ '--filter-index': filters.indexOf(filter) }"
          role="group"
          aria-label="插件协议版本"
        >
          <button v-for="f in filters" :key="f" :aria-pressed="filter === f" @click="filter = f">
            {{ f }}
          </button>
        </div>
        <t-input
          v-model="query"
          clearable
          placeholder="搜索插件、作者"
          aria-label="搜索插件、作者"
          class="search"
        >
          <template #prefix-icon><t-icon name="search" /></template>
        </t-input>
        <t-button
          variant="outline"
          theme="default"
          shape="square"
          :loading="refreshing"
          @click="refresh"
          aria-label="刷新插件市场"
          title="刷新插件市场"
          ><template #icon><t-icon name="refresh" /></template
        ></t-button>
      </div>
      <p v-if="problem" class="notice" role="alert">
        {{ problem }} <button @click="refresh">重试</button>
      </p>
      <p v-else-if="state?.checkedAt && !hasRoute" class="notice" role="status">
        当前线路未能读取有效目录，正在展示保存的插件列表。<button @click="openNodes">
          检查节点
        </button>
      </p>
      <Transition name="catalog-results" mode="out-in">
        <div v-if="visible.length" :key="filter" class="catalog-grid">
          <article
            v-for="(entry, i) in visible"
            :key="entry.apiVersion + '/' + entry.id"
            :style="{ '--delay': Math.min(i, 5) * 18 + 'ms' }"
            class="catalog-card"
          >
            <div class="card-head">
              <PluginMarketIcon :icon="entry.icon" :node-id="state?.active" />
              <div class="title">
                <h3>
                  <button
                    class="entry-name"
                    :disabled="!!working || !inventoryReady"
                    @click="selectEntry(entry)"
                  >
                    {{ entry.name }}
                  </button>
                </h3>
                <span>{{ entry.author }}</span>
              </div>
              <span class="protocol">V{{ entry.apiVersion }}</span>
            </div>
            <p class="summary" :title="entry.description">{{ entry.description }}</p>
            <footer>
              <span class="version">{{ entry.version }}</span>
              <button
                class="entry-action"
                :class="{ ready: available(entry) }"
                :disabled="!available(entry) || !!working || !inventoryReady"
                @click="selectEntry(entry)"
              >
                <t-icon v-if="working === entry.id" name="loading" class="spin" />
                <t-icon
                  v-else-if="available(entry)"
                  :name="installed[entry.id] ? 'arrow-up' : 'download'"
                />
                {{ working === entry.id ? '处理中' : label(entry) }}
              </button>
            </footer>
          </article>
        </div>
        <PluginMarketSkeleton
          v-else-if="!state && !problem"
          kind="catalog"
          label="正在读取市场目录"
        />
        <div v-else class="empty" role="status">
          <t-icon :name="!state ? 'loading' : 'search'" />
          <strong>{{
            !state ? '正在读取插件目录' : state.entries.length ? '没有匹配的插件' : '仓库暂无插件'
          }}</strong>
          <button v-if="query || filter !== '全部'" @click="clearFilters">清除筛选</button>
        </div>
      </Transition>
    </div>

    <t-dialog
      v-model:visible="nodesOpen"
      header="网络节点"
      width="min(480px, 92vw)"
      attach="body"
      :confirm-btn="{ content: '保存并测速', loading: saving }"
      cancel-btn="取消"
      @confirm="saveNodes"
    >
      <div class="node-dialog">
        <p>自动模式按完整目录的响应时间选择线路，下载失败时尝试下一条。</p>
        <div class="routes" role="radiogroup" aria-label="市场下载线路">
          <label
            v-for="node in draftNodes"
            :key="node.id"
            class="route-row"
            :class="{ chosen: draftRoute === node.id }"
          >
            <input type="radio" v-model="draftRoute" :value="node.id" name="market-route" />
            <span>{{ node.name }}</span>
            <small v-if="node.id === 'auto'">推荐</small>
            <small v-else>{{ latency(node.id) }}</small>
            <button
              v-if="draftMirrors.includes(node.id)"
              type="button"
              class="remove"
              :aria-label="'移除 ' + node.name"
              @click.prevent="removeNode(node.id)"
            >
              <t-icon name="close" />
            </button>
          </label>
        </div>
        <label class="field-label" for="market-mirror">添加 GitHub 代理前缀</label>
        <div class="add-node">
          <input
            id="market-mirror"
            v-model.trim="newMirror"
            placeholder="https://proxy.example.com"
            @keydown.enter.prevent="addNode"
          /><button @click="addNode" :disabled="!newMirror">添加</button>
        </div>
        <p v-if="nodeError" class="field-error" role="alert">{{ nodeError }}</p>
      </div>
    </t-dialog>
    <t-dialog
      v-model:visible="detailOpen"
      dialog-class-name="ceru-permission-dialog market-review-dialog"
      placement="center"
      width="min(1120px, calc(100vw - 40px))"
      attach="body"
      :prevent-scroll-through="true"
    >
      <template #header>
        <div v-if="selected" class="market-product">
          <PluginMarketIcon :icon="selected.icon" :node-id="state?.active" />
          <div class="product-info">
            <h2>{{ selected.name }}</h2>
            <p>
              {{ selected.author }} · {{ selected.license }} <span>V{{ selected.apiVersion }}</span
              ><span
                >{{
                  previous && previous.split('/')[1] !== selected.version
                    ? previous.split('/')[1] + ' → '
                    : ''
                }}{{ selected.version }}</span
              >
              <span v-if="review" class="signature" :data-status="review.signature">
                <t-icon
                  size="13px"
                  :name="review.signature === 'unsigned' ? 'info-circle' : 'secured'"
                />
                {{ signatureLabels[review.signature] }}
              </span>
            </p>
          </div>
        </div>
      </template>
      <template #footer>
        <div class="review-footer">
          <span role="status"
            ><t-icon v-if="review" name="check-circle" />{{
              review ? 'SHA-256 已校验' : reviewError ? '安装包校验未完成' : '正在读取安装包…'
            }}</span
          >
          <t-button theme="default" variant="outline" @click="detailOpen = false">{{
            selected && available(selected) ? '取消' : '关闭'
          }}</t-button>
          <t-button
            v-if="selected && available(selected)"
            theme="primary"
            :disabled="!review"
            @click="install"
            >{{ label(selected) }}</t-button
          >
        </div>
      </template>
      <PluginMarketReview
        v-if="selected"
        :entry="selected"
        :node-id="state?.active"
        :review="review"
        :error="reviewError"
        @retry="selectEntry(selected)"
      />
    </t-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, watch, onActivated, onDeactivated, onMounted, onBeforeUnmount, ref } from 'vue'
import PluginMarketSkeleton from './PluginMarketSkeleton.vue'
import PluginMarketReview from './PluginMarketReview.vue'
import PluginMarketIcon from './PluginMarketIcon.vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { pluginInstallErrorMessage } from '@renderer/services/pluginInstallError'
import { refreshPluginContributions } from '@renderer/services/pluginState'
import {
  canInstallFromMarket,
  marketAction,
  type MarketEntry,
  type MarketInstalled,
  type MarketReview,
  type MarketState
} from '@common/pluginMarket'

const api = desktopBridge.api.plugins
const signatureLabels: Record<MarketReview['signature'], string> = {
  'verified-trusted': '签名有效 · 可信发布者',
  'verified-untrusted': '签名有效 · 发布者未认证',
  unsigned: '未签名'
}
const state = ref<MarketState>()
const installed = ref<Record<string, MarketInstalled>>({})
const inventoryReady = ref(false)
const query = ref('')
const filters = ['全部', 'V3', 'V2'] as const
const filter = ref<(typeof filters)[number]>('全部')
const refreshing = ref(false),
  working = ref(''),
  problem = ref('')
const selected = ref<MarketEntry>(),
  detailOpen = ref(false),
  previous = ref<string | null>(null)
const nodesOpen = ref(false),
  saving = ref(false),
  draftRoute = ref('auto'),
  draftMirrors = ref<string[]>([])
const nodeError = ref(''),
  newMirror = ref('')
const active = computed(() => state.value?.routes.find((r) => r.id === state.value?.active))
const hasRoute = computed(() => active.value?.ms != null)
const connection = computed(() =>
  refreshing.value
    ? '正在测速…'
    : active.value
      ? active.value.name + (hasRoute.value ? ' · ' + active.value.ms + ' ms' : ' · 未连通')
      : '自动选择'
)
const visible = computed(() => {
  const search = query.value.trim().toLowerCase()
  return (state.value?.entries ?? [])
    .filter(
      (e) =>
        (filter.value === '全部' || filter.value === 'V' + e.apiVersion) &&
        [e.id, e.name, e.author, e.description].some((s) => s.toLowerCase().includes(search))
    )
    .sort((a, b) => b.apiVersion - a.apiVersion || a.name.localeCompare(b.name, 'zh-CN'))
})
const draftNodes = computed(() => [
  { id: 'auto', name: '自动选择最快节点' },
  ...(state.value?.routes.filter((r) => ['direct', 'api', 'cdn'].includes(r.id)) ?? []),
  ...draftMirrors.value.map((id) => ({ id, name: id.replace(/^https:\/\//, '') }))
])
const label = (e: MarketEntry) => marketAction(e, installed.value[e.id])
const available = (e: MarketEntry) => canInstallFromMarket(label(e))
let revision = 0,
  inventoryRead = 0
let stop: (() => void) | undefined
async function inventory() {
  const request = ++inventoryRead
  try {
    const rows = await api.loadAllPlugins()
    if (request !== inventoryRead) return
    if (!Array.isArray(rows)) throw Error(rows?.error || '读取本机插件失败')
    installed.value = Object.fromEntries(
      rows
        .filter((row) => row.pluginInfo?.id && !row.shadowBy)
        .map((row) => [
          row.pluginInfo.id,
          { version: row.pluginInfo.version, runtime: row.runtime, development: row.development }
        ])
    )
    inventoryReady.value = true
  } catch (err) {
    if (request === inventoryRead) {
      inventoryReady.value = false
      problem.value = pluginInstallErrorMessage(err)
    }
  }
}
async function refresh() {
  const request = ++revision
  refreshing.value = true
  problem.value = ''
  try {
    if (!state.value) state.value = await api.marketState()
    const result = await api.marketState(true)
    if (request === revision) state.value = result
  } catch (err) {
    if (request === revision) problem.value = pluginInstallErrorMessage(err)
  } finally {
    if (request === revision) refreshing.value = false
  }
  await inventory()
}
const review = ref<MarketReview>()
const reviewError = ref('')
let reviewTicket = ''
function dismissReview() {
  if (reviewTicket) void api.marketDismiss(reviewTicket).catch(console.warn)
  reviewTicket = ''
}
watch(
  detailOpen,
  (open) => {
    if (!open) dismissReview()
  },
  { flush: 'sync' }
)
async function selectEntry(entry: MarketEntry) {
  dismissReview()
  const key = (reviewTicket = crypto.randomUUID())
  selected.value = entry
  review.value = undefined
  reviewError.value = ''
  const old = installed.value[entry.id]
  previous.value = old ? old.runtime + '/' + old.version : null
  detailOpen.value = true
  try {
    const result = await api.marketPreview(key, {
      id: entry.id,
      apiVersion: entry.apiVersion,
      sha256: entry.sha256,
      previous: previous.value
    })
    if (key === reviewTicket) review.value = result
  } catch (err) {
    if (key === reviewTicket) reviewError.value = pluginInstallErrorMessage(err)
  }
}
async function install() {
  const e = selected.value,
    key = reviewTicket
  if (!e || working.value || !review.value || !key) return
  working.value = e.id
  reviewTicket = ''
  detailOpen.value = false
  try {
    await api.marketInstall(key)
    MessagePlugin.success(e.name + ' 已' + (previous.value ? '更新' : '安装'))
    void refreshPluginContributions(true).catch(console.warn)
  } catch (err) {
    MessagePlugin.error(pluginInstallErrorMessage(err))
  } finally {
    await inventory()
    working.value = ''
  }
}
function clearFilters() {
  query.value = ''
  filter.value = '全部'
}
function latency(id: string) {
  const node = state.value?.routes.find((r) => r.id === id)
  return refreshing.value
    ? '测速中'
    : !state.value?.checkedAt || !node
      ? '待测速'
      : node.ms === null
        ? '不可用'
        : node.ms + ' ms'
}
function openNodes() {
  if (!state.value) return
  draftRoute.value = state.value.preferences.route
  draftMirrors.value = [...state.value.preferences.mirrors]
  nodeError.value = newMirror.value = ''
  nodesOpen.value = true
}
function addNode() {
  try {
    const url = new URL(newMirror.value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.href.length > 512
    )
      throw Error()
    const id = url.href.replace(/\/+$/, '')
    if (!draftMirrors.value.includes(id)) {
      if (draftMirrors.value.length >= 6) {
        nodeError.value = '最多可设置 6 个代理节点'
        return false
      }
      draftMirrors.value.push(id)
    }
    nodeError.value = newMirror.value = ''
    return true
  } catch {
    nodeError.value = '请输入 HTTPS 代理前缀，例如 https://proxy.example.com'
    return false
  }
}
function removeNode(id: string) {
  draftMirrors.value = draftMirrors.value.filter((n) => n !== id)
  if (draftRoute.value === id) draftRoute.value = 'auto'
}
async function saveNodes() {
  if (saving.value || (newMirror.value && !addNode())) return
  saving.value = true
  try {
    ++revision
    state.value = await api.marketPreferences({
      route: draftRoute.value,
      mirrors: [...draftMirrors.value]
    })
    nodesOpen.value = false
    await refresh()
  } catch (err) {
    nodeError.value = pluginInstallErrorMessage(err)
  } finally {
    saving.value = false
  }
}
onMounted(() => {
  void refresh()
  stop = api.onChanged((change) => {
    if (change?.type !== 'views-updated') void inventory()
  })
})
onActivated(() => {
  void inventory()
})
onDeactivated(() => {
  nodesOpen.value = detailOpen.value = false
})
onBeforeUnmount(() => {
  dismissReview()
  stop?.()
  revision++
  inventoryRead++
})
</script>

<style scoped>
.market {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--td-text-color-primary);
  container-type: inline-size;
}
.market-tools,
.card-head,
.route-link,
.add-node,
.catalog-card footer {
  display: flex;
  align-items: center;
}
.market-tools,
.catalog-card footer {
  justify-content: space-between;
  gap: 12px;
}
.catalog-scroll {
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--td-component-stroke) transparent;
  padding: 2px 6px 20px 2px;
}
.masthead {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  min-height: 134px;
  box-sizing: border-box;
  padding: 22px 156px 22px 24px;
  border-radius: 16px;
  color: #fff;
  background:
    radial-gradient(ellipse at 77% 110%, #477c7d 0%, transparent 62%),
    linear-gradient(112deg, #172b38, #254859 72%, #324c5b);
}
.masthead-copy h2,
.catalog-card h3,
.masthead p,
.node-dialog p {
  margin: 0;
}
.masthead-copy h2 {
  font-size: clamp(24px, 3.4cqi, 32px);
  letter-spacing: -0.035em;
  line-height: 1.28;
  font-weight: 650;
}
.masthead-copy p {
  margin-top: 7px;
  font-size: 13px;
  color: #d2e3e6;
}
.title span,
.version,
.route-row small {
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.cover-art {
  position: absolute;
  right: 21px;
  top: 50%;
  width: 114px;
  height: 102px;
  transform: translateY(-50%) rotate(-9deg);
  pointer-events: none;
}
.cover-art i {
  position: absolute;
  display: block;
}
.cover-art i:first-child {
  width: 89px;
  height: 89px;
  top: -2px;
  right: -4px;
  border-radius: 50%;
  border: 1px solid #95a4a672;
  background: repeating-radial-gradient(circle, #182b34 0 2px, #354750 3px, #17252b 4px);
  box-shadow: 0 7px 12px #0c192966;
}
.cover-art i:first-child::after {
  content: '';
  position: absolute;
  inset: 34%;
  border-radius: 50%;
  background: radial-gradient(circle, #253236 9%, #f6ce87 12% 60%, #e9b475 75%);
}
.cover-art i:nth-child(2) {
  width: 69px;
  height: 73px;
  bottom: 3px;
  left: 10px;
  border-radius: 5px;
  background: #ded4ac;
  transform: rotate(7deg);
}
.cover-art i:last-child {
  width: 69px;
  height: 73px;
  bottom: 4px;
  left: 0;
  border-radius: 5px;
  overflow: hidden;
  background: linear-gradient(140deg, #c5e6d9, #77ae9e);
  box-shadow: 0 4px 9px #11202245;
}
.cover-art i:last-child::after {
  content: '';
  position: absolute;
  inset: -48% 12% -32% -64%;
  border-radius: 50%;
  border: 10px solid #2c635d;
  box-shadow:
    0 0 0 6px #b6d9b0,
    0 0 0 13px #477c69,
    0 0 0 20px #e1c680;
  transform: rotate(26deg);
}
.route-link {
  margin-left: auto;
  gap: 9px;
  max-width: 100%;
  border: 1px solid var(--td-component-border);
  border-radius: 10px;
  padding: 7px 10px;
  background: var(--td-bg-color-container);
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.route-link strong,
.route-link small {
  display: block;
  line-height: 1.5;
}
.route-link strong {
  font-size: 12px;
  font-weight: 600;
}
.route-link small {
  max-width: 165px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--td-text-color-secondary);
}
.indicator {
  width: 7px;
  height: 7px;
  background: var(--td-text-color-placeholder);
  border-radius: 50%;
}
.indicator.online {
  background: var(--td-success-color);
}
.market-tools {
  margin: 18px 0 14px;
  flex-wrap: wrap;
}
.filters {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  padding: 3px;
  border-radius: 9px;
  background: var(--td-bg-color-secondarycontainer);
}
.filters::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 3px auto 3px 3px;
  width: calc((100% - 6px) / 3);
  border-radius: 6px;
  background: var(--td-bg-color-container);
  box-shadow: 0 1px 4px #0002;
  transform: translateX(calc(var(--filter-index) * 100%));
  transition: transform 240ms cubic-bezier(0.22, 0.85, 0.25, 1.08);
}
.filters button,
.entry-action,
.notice button,
.empty button,
.remove,
.add-node button {
  border: 0;
  cursor: pointer;
  background: transparent;
  font: inherit;
  color: inherit;
}
.filters button {
  border-radius: 6px;
  padding: 4px 13px;
  min-height: 28px;
  font-size: 13px;
  color: var(--td-text-color-secondary);
}
.filters button[aria-pressed='true'] {
  color: var(--td-text-color-primary);
  font-weight: 600;
}
.search {
  width: clamp(150px, 34%, 290px);
  margin-left: auto;
}
.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 268px), 1fr));
  gap: 12px;
}
.catalog-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 17px 17px 14px;
  background: var(--td-bg-color-container);
  border: 1px solid var(--td-component-border);
  border-radius: 13px;
}
.card-head {
  gap: 11px;
  min-width: 0;
}
.identity {
  display: grid;
  place-items: center;
  flex: 0 0 42px;
  height: 42px;
  border-radius: 12px;
  color: color-mix(in srgb, hsl(var(--hue) 66% 48%) 73%, var(--td-text-color-primary));
  background: color-mix(in srgb, hsl(var(--hue) 76% 57%) 14%, var(--td-bg-color-container));
  font-size: 22px;
}
.title {
  min-width: 0;
}
.title h3 {
  font-size: 15px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  font-weight: 650;
}
.title span {
  display: block;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.protocol,
.version,
.route-row small {
  font-variant-numeric: tabular-nums;
}
.protocol {
  align-self: flex-start;
  margin-left: auto;
  font-size: 10px;
  line-height: 17px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-secondary);
}
.summary {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  line-height: 1.65;
  min-height: 3.3em;
  margin: 13px 0 15px;
  font-size: 13px;
  color: var(--td-text-color-secondary);
  overflow-wrap: anywhere;
}
.catalog-card footer {
  margin-top: auto;
  padding-top: 11px;
  border-top: 1px solid var(--td-component-border);
}
.entry-action {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  padding: 5px 11px;
  min-height: 28px;
  border-radius: 7px;
  color: var(--td-text-color-secondary);
  cursor: default;
}
.entry-action.ready {
  color: var(--td-brand-color);
  background: var(--td-brand-color-light);
  font-weight: 600;
  cursor: pointer;
}
@media (hover: hover) {
  .entry-action.ready:not(:disabled):hover {
    background: var(--td-brand-color);
    color: var(--td-text-color-anti);
  }
  .route-link:hover {
    border-color: var(--td-brand-color);
  }
}
.market button:focus-visible,
.node-dialog :focus-visible {
  outline: 2px solid var(--td-brand-color);
  outline-offset: 2px;
}
.notice,
.empty {
  border: 1px solid var(--td-component-border);
  border-radius: 12px;
  padding: 14px;
  color: var(--td-text-color-secondary);
}
.notice button,
.empty button,
.add-node button {
  color: var(--td-brand-color);
}
.empty {
  min-height: 160px;
  display: grid;
  gap: 8px;
  place-content: center;
  justify-items: center;
}
.empty > .t-icon {
  font-size: 30px;
}
.empty strong {
  font-weight: 550;
}
.node-dialog,
.detail {
  display: grid;
  gap: 14px;
  color: var(--td-text-color-primary);
  font-size: 14px;
  line-height: 1.65;
}
.node-dialog > p,
.detail .install-note {
  color: var(--td-text-color-secondary);
  font-size: 13px;
}
.routes {
  display: grid;
  gap: 4px;
  max-height: 33vh;
  overflow: auto;
  scrollbar-width: thin;
}
.route-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 10px;
  min-height: 34px;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;
}
.route-row.chosen {
  background: var(--td-brand-color-light);
  border-color: color-mix(in srgb, var(--td-brand-color) 32%, transparent);
}
.route-row input {
  accent-color: var(--td-brand-color);
  margin: 0;
}
.route-row > span {
  flex: 1;
  overflow-wrap: anywhere;
}
.route-row small {
  flex: none;
}
.remove {
  padding: 3px;
  color: var(--td-text-color-secondary);
  display: grid;
  place-items: center;
}
.field-label {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: -8px;
}
.add-node {
  gap: 8px;
}
.add-node input {
  min-width: 0;
  flex: 1;
  padding: 7px 10px;
  border: 1px solid var(--td-component-border);
  border-radius: 7px;
  background: var(--td-bg-color-container);
  color: inherit;
}
.node-dialog .field-error {
  color: var(--td-error-color);
}
.detail dl {
  display: flex;
  justify-content: space-between;
  margin: 0;
  padding: 10px 0;
  border-block: 1px solid var(--td-component-border);
}
.detail dd {
  margin: 0;
}
.spin {
  animation: rotate 1s linear infinite;
}
@keyframes rotate {
  to {
    transform: rotate(360deg);
  }
}
@container (max-width:475px) {
  .masthead {
    padding: 16px;
    gap: 10px;
  }
  .cover-art {
    display: none;
  }
  .route-link small {
    max-width: 105px;
  }
  .market-tools {
    gap: 8px;
  }
  .search {
    flex: 1;
  }
  .catalog-grid {
    grid-template-columns: 1fr;
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .catalog-results-enter-active {
    transition: opacity 170ms ease-out;
  }
  .catalog-results-leave-active {
    transition: opacity 95ms ease-in;
    pointer-events: none;
  }
  .catalog-results-enter-from,
  .catalog-results-leave-to {
    opacity: 0;
  }
  .catalog-card {
    animation: card-appear 280ms cubic-bezier(0.2, 0.8, 0.2, 1) var(--delay, 0ms) backwards;
    transition:
      border-color 0.18s,
      box-shadow 0.18s,
      transform 0.18s;
  }
  .cover-art i,
  .route-link,
  .entry-action,
  .route-row {
    transition:
      transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1),
      background-color 0.18s,
      border-color 0.18s,
      color 0.18s;
  }
  .route-link:active,
  .entry-action.ready:active {
    transform: scale(0.96);
  }
  .masthead:focus-within .cover-art i:first-child {
    transform: translate(3px, -2px) rotate(12deg);
  }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .catalog-card:hover {
    transform: translateY(-2px);
    border-color: color-mix(in srgb, var(--td-brand-color) 36%, var(--td-component-border));
    box-shadow: 0 4px 14px #1018280c;
  }
  .masthead:hover .cover-art i:first-child {
    transform: translate(4px, -3px) rotate(15deg);
  }
}
@keyframes card-appear {
  from {
    opacity: 0;
    transform: translateY(7px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .filters::before {
    transition: none;
  }
}
.entry-name {
  all: unset;
  cursor: pointer;
  border-radius: 3px;
}
.entry-name:hover {
  color: var(--td-brand-color);
}
.masthead .route-link {
  padding: 6px 9px;
  background: #ffffff12;
  color: white;
  border-color: #ffffff38;
  border-radius: 9px;
}
.masthead .route-link small {
  color: #d9e9e7;
}
.masthead .indicator.online {
  background: #80deb5;
}
@container (max-width:680px) {
  .masthead {
    display: block;
    padding: 20px 140px 18px 20px;
  }
  .masthead .route-link {
    margin: 12px 0 0;
    display: inline-flex;
  }
  .masthead .route-link > span:nth-child(2) {
    display: flex;
    gap: 7px;
    align-items: center;
  }
  .masthead .route-link small {
    max-width: 150px;
  }
}
@container (max-width:475px) {
  .masthead {
    padding-right: 16px;
  }
}
.market-product {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.product-info {
  min-width: 0;
}
.product-info h2 {
  margin: 0;
  font-size: 22px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.product-info p {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 5px 0 0;
  font-size: 12px;
  color: var(--td-text-color-secondary);
  font-weight: 400;
}
.product-info p span {
  padding: 0 6px;
  border-radius: 4px;
  background: var(--td-bg-color-secondarycontainer);
  font-variant-numeric: tabular-nums;
}
.review-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.review-footer > span {
  margin-right: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
.review-footer > span .t-icon {
  color: var(--td-success-color);
}
.market-product :deep(.market-icon) {
  width: 56px;
  height: 56px;
  font-size: 29px;
  border-radius: 16px;
  box-shadow:
    0 4px 12px #07181e24,
    inset 0 1px 1px #ffffff55;
}
.product-info p .signature {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 5px;
  background: var(--td-brand-color-light);
  color: var(--td-brand-color);
  padding: 1px 7px;
}
.product-info p .signature[data-status='unsigned'] {
  background: var(--td-warning-color-light);
  color: var(--td-warning-color-7, var(--td-text-color-secondary));
}
.product-info p .signature[data-status='verified-trusted'] {
  background: var(--td-success-color-light);
  color: var(--td-success-color-7, var(--td-text-color-primary));
}
.market-product .signature {
  line-height: 18px;
  white-space: nowrap;
}
.market-product .signature :deep(.t-icon) {
  width: 13px;
  height: 13px;
  font-size: 13px;
  margin: 0;
  flex: 0 0 13px;
}
</style>
