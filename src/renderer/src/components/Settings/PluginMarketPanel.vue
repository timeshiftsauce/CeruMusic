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
          :style="{
            '--filter-index': filters.indexOf(filter),
            '--filter-count': filters.length
          }"
          role="group"
          aria-label="插件协议版本与状态"
        >
          <button v-for="f in filters" :key="f" :aria-pressed="filter === f" @click="filter = f">
            {{ f }}
            <span v-if="f === '可更新' && updatableInCatalogCount > 0" class="filter-count">{{
              updatableInCatalogCount
            }}</span>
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
            <div v-if="cardBadges(entry).length" class="req-pills" aria-label="版本与内核要求">
              <span
                v-for="badge in cardBadges(entry)"
                :key="badge.kind"
                class="req-pill"
                :class="{ mismatch: !badge.ok }"
                :title="
                  !badge.ok ? entryCompat(entry).reasons.join('；') : '当前澜音环境已满足此要求'
                "
              >
                {{ badge.label }}
              </span>
            </div>
            <footer>
              <span class="version">
                {{
                  installed[entry.id] &&
                  installed[entry.id].runtime === entry.apiVersion &&
                  installed[entry.id].version !== entry.version &&
                  label(entry) === '更新'
                    ? installed[entry.id].version + ' → ' + entry.version
                    : entry.version
                }}
              </span>
              <button
                class="entry-action"
                :class="{
                  ready: available(entry),
                  incompatible: !entryCompat(entry).compatible
                }"
                :title="!entryCompat(entry).compatible ? entryCompat(entry).reasons.join('；') : ''"
                :disabled="!available(entry) || isEntryBusy(entry) || !inventoryReady"
                @click="handleCardAction(entry)"
              >
                <t-icon v-if="isEntryBusy(entry)" name="loading" class="spin" />
                <t-icon
                  v-else-if="available(entry)"
                  :name="installed[entry.id] ? 'arrow-up' : 'download'"
                />
                {{ isEntryBusy(entry) ? '处理中' : label(entry) }}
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

    <DialogRoot v-model:open="nodesOpen">
      <DialogPortal>
        <Transition name="apple-overlay">
          <DialogOverlay v-if="nodesOpen" class="au-overlay" />
        </Transition>

        <Transition name="apple-sheet">
          <DialogContent
            v-if="nodesOpen"
            class="pm-node-sheet"
            @escape-key-down="nodesOpen = false"
          >
            <header class="pm-node-header">
              <div class="pm-node-hero">
                <div class="pm-node-squircle" :class="{ 'is-probing': refreshing }">
                  <Globe :size="20" />
                </div>
                <div class="pm-node-titles">
                  <DialogTitle class="pm-node-title">网络节点与测速</DialogTitle>
                  <DialogDescription class="pm-node-desc">
                    自动模式按完整目录响应时间优选最快线路，异常时自动回退
                  </DialogDescription>
                </div>
              </div>

              <div class="pm-node-head-actions">
                <button
                  type="button"
                  class="pm-retest-pill"
                  :disabled="refreshing || saving"
                  @click="probeNodesNow"
                >
                  <RefreshCw :size="12.5" :class="{ 'is-spin': refreshing }" />
                  <span>{{ refreshing ? '正在测速…' : '立即测速' }}</span>
                </button>
                <DialogClose as-child>
                  <button type="button" class="pm-close-circle" aria-label="关闭">
                    <X :size="15" />
                  </button>
                </DialogClose>
              </div>
            </header>

            <div ref="nodeBodyShellRef" class="pm-node-body-shell">
              <div ref="nodeBodyInnerRef" class="pm-node-body">
                <RadioGroupRoot
                  v-model="draftRoute"
                  class="pm-route-list"
                  aria-label="市场下载线路"
                >
                  <TransitionGroup name="pm-route-flip">
                    <RadioGroupItem
                      v-for="node in draftNodes"
                      :key="node.id"
                      :value="node.id"
                      class="pm-route-card"
                    >
                      <span class="au-radio-ring">
                        <RadioGroupIndicator class="au-radio-dot" />
                      </span>

                      <div class="pm-route-icon" :class="{ 'is-auto': node.id === 'auto' }">
                        <Sparkles v-if="node.id === 'auto'" :size="15" />
                        <Server v-else :size="15" />
                      </div>

                      <div class="pm-route-copy">
                        <div class="pm-route-name-row">
                          <span class="pm-route-name">{{ node.name }}</span>
                          <span v-if="node.id === 'auto'" class="pm-rec-badge">智能推荐</span>
                          <span
                            v-else-if="state?.active === node.id && hasRoute"
                            class="pm-cur-badge"
                          >
                            当前连通
                          </span>
                        </div>
                        <div class="pm-route-sub">
                          <template v-if="node.id === 'auto'">
                            {{
                              refreshing
                                ? '正在检测所有节点响应延迟…'
                                : active && hasRoute
                                  ? `当前优选：${active.name}（${active.ms} ms）`
                                  : '每次同步自动并发比对全部可用线路'
                            }}
                          </template>
                          <template v-else-if="draftMirrors.includes(node.id)">
                            自定义 HTTPS 镜像加速节点
                          </template>
                          <template v-else>
                            {{ nodeRouteHint(node.id) }}
                          </template>
                        </div>
                      </div>

                      <div class="pm-route-right">
                        <Transition name="au-fade-slide" mode="out-in">
                          <span
                            v-if="node.id !== 'auto'"
                            :key="`${refreshing}-${latency(node.id)}`"
                            class="pm-latency-pill"
                            :class="`tier-${nodeLatencyTier(node.id)}`"
                          >
                            <span v-if="refreshing" class="au-radar-dot"></span>
                            <WifiOff v-else-if="nodeLatencyTier(node.id) === 'down'" :size="11.5" />
                            <Wifi v-else :size="11.5" />
                            <span>{{ latency(node.id) }}</span>
                          </span>
                        </Transition>

                        <button
                          v-if="draftMirrors.includes(node.id)"
                          type="button"
                          class="pm-remove-btn"
                          :aria-label="'移除 ' + node.name"
                          title="移除此自定义节点"
                          @click.stop.prevent="removeNode(node.id)"
                        >
                          <Trash2 :size="13.5" />
                        </button>
                      </div>
                    </RadioGroupItem>
                  </TransitionGroup>
                </RadioGroupRoot>

                <div class="pm-custom-section">
                  <label class="pm-field-label" for="market-mirror">添加自定义 GitHub 代理前缀</label>
                  <div class="pm-add-capsule">
                    <input
                      id="market-mirror"
                      v-model.trim="newMirror"
                      placeholder="https://proxy.example.com"
                      @keydown.enter.prevent="addNode"
                    />
                    <button
                      type="button"
                      class="pm-add-btn"
                      :disabled="!newMirror"
                      @click="addNode"
                    >
                      <Plus :size="13.5" />
                      <span>添加</span>
                    </button>
                  </div>
                  <Transition name="au-fade-slide">
                    <p v-if="nodeError" class="pm-field-error" role="alert">{{ nodeError }}</p>
                  </Transition>
                </div>
              </div>
            </div>

            <footer class="pm-node-footer">
              <button
                type="button"
                class="au-btn is-secondary"
                @click="nodesOpen = false"
              >
                取消
              </button>
              <button
                type="button"
                class="au-btn is-primary"
                :disabled="saving"
                @click="saveNodes"
              >
                <RefreshCw v-if="saving" :size="13.5" class="is-spin" />
                <span>{{ saving ? '保存并测速中…' : '保存并测速' }}</span>
              </button>
            </footer>
          </DialogContent>
        </Transition>
      </DialogPortal>
    </DialogRoot>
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
            :disabled="!review || review.compatibility?.compatible === false"
            @click="install"
            >{{ label(selected) }}</t-button
          >
          <t-button
            v-else-if="selected && !entryCompat(selected).compatible"
            theme="default"
            disabled
            :title="entryCompat(selected).reasons.join('；')"
          >
            {{ entryCompat(selected).shortReason || '环境不兼容' }}
          </t-button>
        </div>
      </template>
      <PluginMarketReview
        v-if="selected"
        :entry="selected"
        :node-id="state?.active"
        :host="hostEnv"
        :review="review"
        :error="reviewError"
        @retry="selectEntry(selected)"
      />
    </t-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, watch, onActivated, onDeactivated, onMounted, onBeforeUnmount, ref } from 'vue'
import { runStaggerReveal, useFluidShellHeight } from '@renderer/composables/useAppleFluidMotion'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  RadioGroupIndicator,
  RadioGroupItem,
  RadioGroupRoot
} from 'reka-ui'
import {
  Globe,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  X
} from 'lucide-vue-next'
import PluginMarketSkeleton from './PluginMarketSkeleton.vue'
import PluginMarketReview from './PluginMarketReview.vue'
import PluginMarketIcon from './PluginMarketIcon.vue'
import { MessagePlugin } from '@renderer/plugin/notifications'
import { desktopBridge } from '@renderer/services/desktopBridge'
import { pluginInstallErrorMessage } from '@renderer/services/pluginInstallError'
import { refreshPluginContributions } from '@renderer/services/pluginState'
import {
  canInstallFromMarket,
  marketAction,
  type MarketEntry,
  type MarketReview
} from '@common/pluginMarket'
import { evaluatePluginCompatibility } from '@common/pluginCompatibility'
import {
  hostEnvironment,
  installedMarketMap,
  marketCatalogState,
  marketInventoryReady,
  quickUpdatePlugin,
  syncInstalledMarketInventory,
  syncMarketCatalog,
  updatingPluginIds
} from '@renderer/services/pluginMarketUpdates'

const api = desktopBridge.api.plugins
const signatureLabels: Record<MarketReview['signature'], string> = {
  'verified-trusted': '签名有效 · 可信发布者',
  'verified-untrusted': '签名有效 · 发布者未认证',
  unsigned: '未签名'
}
const state = marketCatalogState
const installed = installedMarketMap
const inventoryReady = marketInventoryReady
const hostEnv = hostEnvironment
const query = ref('')
const filters = ['全部', 'V3', 'V2', '可更新'] as const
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
const nodeBodyShellRef = ref<HTMLElement | null>(null)
const nodeBodyInnerRef = ref<HTMLElement | null>(null)
let nodeGsapCtx: ReturnType<typeof runStaggerReveal> = null
useFluidShellHeight(nodeBodyShellRef, nodeBodyInnerRef, nodesOpen, {
  reservePx: 165
})
watch(nodesOpen, async (open) => {
  if (open) {
    await nextTick()
    nodeGsapCtx?.revert()
    nodeGsapCtx = runStaggerReveal(nodeBodyInnerRef.value, '.pm-route-card, .pm-custom-section', {
      y: 10,
      stagger: 0.038,
      duration: 0.36
    })
  } else {
    nodeGsapCtx?.revert()
    nodeGsapCtx = null
  }
})
onBeforeUnmount(() => {
  nodeGsapCtx?.revert()
})
const active = computed(() => state.value?.routes.find((r) => r.id === state.value?.active))
const hasRoute = computed(() => active.value?.ms != null)
const connection = computed(() =>
  refreshing.value
    ? '正在测速…'
    : active.value
      ? active.value.name + (hasRoute.value ? ' · ' + active.value.ms + ' ms' : ' · 未连通')
      : '自动选择'
)
const entryCompat = (e: MarketEntry) =>
  evaluatePluginCompatibility(e.requires, e.apiVersion, hostEnv.value)
const cardBadges = (e: MarketEntry) => entryCompat(e).badges
const label = (e: MarketEntry) => marketAction(e, installed.value[e.id], hostEnv.value)
const available = (e: MarketEntry) => canInstallFromMarket(label(e))
const isEntryBusy = (e: MarketEntry) =>
  working.value === e.id || updatingPluginIds.value.has(e.id)
const updatableInCatalogCount = computed(() =>
  !inventoryReady.value
    ? 0
    : (state.value?.entries ?? []).filter((e) => label(e) === '更新').length
)
const visible = computed(() => {
  const search = query.value.trim().toLowerCase()
  return (state.value?.entries ?? [])
    .filter((e) => {
      const matchFilter =
        filter.value === '全部'
          ? true
          : filter.value === '可更新'
            ? label(e) === '更新' || label(e) === '升级至 V3'
            : filter.value === 'V' + e.apiVersion
      return (
        matchFilter &&
        [e.id, e.name, e.author, e.description].some((s) => s.toLowerCase().includes(search))
      )
    })
    .sort((a, b) => b.apiVersion - a.apiVersion || a.name.localeCompare(b.name, 'zh-CN'))
})
const draftNodes = computed(() => [
  { id: 'auto', name: '自动选择最快节点' },
  ...(state.value?.routes.filter((r) => ['direct', 'api', 'cdn'].includes(r.id)) ?? []),
  ...draftMirrors.value.map((id) => ({ id, name: id.replace(/^https:\/\//, '') }))
])
let revision = 0
let stop: (() => void) | undefined
async function inventory() {
  try {
    await syncInstalledMarketInventory()
  } catch (err) {
    problem.value = pluginInstallErrorMessage(err)
  }
}
async function refresh() {
  const request = ++revision
  refreshing.value = true
  problem.value = ''
  try {
    await syncMarketCatalog(false)
    await syncMarketCatalog(true)
  } catch (err) {
    if (request === revision) problem.value = pluginInstallErrorMessage(err)
  } finally {
    if (request === revision) refreshing.value = false
  }
  await inventory()
}
async function handleCardAction(entry: MarketEntry) {
  if (label(entry) === '更新') {
    await quickUpdatePlugin(entry)
    return
  }
  await selectEntry(entry)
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
function nodeLatencyTier(id: string): 'probing' | 'fast' | 'good' | 'slow' | 'down' | 'idle' {
  if (refreshing.value) return 'probing'
  const node = state.value?.routes.find((r) => r.id === id)
  if (!state.value?.checkedAt || !node) return 'idle'
  if (node.ms === null) return 'down'
  if (node.ms < 260) return 'fast'
  if (node.ms < 750) return 'good'
  return 'slow'
}
function nodeRouteHint(id: string): string {
  if (id === 'direct') return 'GitHub 官方源站直连通道'
  if (id === 'api') return '澜音官方市场镜像接口'
  if (id === 'cdn') return '全球边缘分发 CDN 加速通道'
  return id
}
async function probeNodesNow() {
  if (refreshing.value || saving.value) return
  if (newMirror.value && !addNode()) return
  try {
    ++revision
    state.value = await api.marketPreferences({
      route: draftRoute.value,
      mirrors: [...draftMirrors.value]
    })
    await refresh()
  } catch (err) {
    nodeError.value = pluginInstallErrorMessage(err)
  }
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
  grid-template-columns: repeat(var(--filter-count, 4), 1fr);
  padding: 3px;
  border-radius: 9px;
  background: var(--td-bg-color-secondarycontainer);
}
.filters::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 3px auto 3px 3px;
  width: calc((100% - 6px) / var(--filter-count, 4));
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 6px;
  padding: 4px 12px;
  min-height: 28px;
  font-size: 13px;
  white-space: nowrap;
  color: var(--td-text-color-secondary);
}
.filter-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: var(--td-brand-color);
  color: var(--td-text-color-anti, #fff);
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
  margin: 13px 0 10px;
  font-size: 13px;
  color: var(--td-text-color-secondary);
  overflow-wrap: anywhere;
}
.req-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 11px;
}
.req-pill {
  font-size: 11px;
  line-height: 18px;
  padding: 0 6px;
  border-radius: 5px;
  font-variant-numeric: tabular-nums;
  color: var(--td-text-color-secondary);
  background: var(--td-bg-color-secondarycontainer);
}
.req-pill.mismatch {
  color: var(--td-error-color);
  background: color-mix(in srgb, var(--td-error-color) 12%, transparent);
  font-weight: 600;
}
.entry-action.incompatible {
  color: var(--td-error-color);
  background: color-mix(in srgb, var(--td-error-color) 10%, transparent);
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

<style lang="scss">
.pm-node-sheet {
  --au-surface: color-mix(in srgb, var(--td-bg-color-container, #ffffff) 94%, transparent);
  --au-surface-subtle: var(--td-bg-color-secondarycontainer, rgba(120, 128, 142, 0.08));
  --au-border: color-mix(in srgb, var(--td-component-border, rgba(0, 0, 0, 0.1)) 75%, transparent);
  --au-text-1: var(--td-text-color-primary, #1d1d1f);
  --au-text-2: var(--td-text-color-secondary, #6e6e73);
  --au-text-3: var(--td-text-color-placeholder, #86868b);
  --au-accent: var(--td-brand-color, #007aff);
  --au-accent-soft: color-mix(in srgb, var(--au-accent) 12%, transparent);

  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 2601;
  width: min(530px, calc(100vw - 36px));
  max-height: min(84vh, 690px);
  display: flex;
  flex-direction: column;
  background: var(--au-surface);
  backdrop-filter: blur(28px) saturate(180%);
  -webkit-backdrop-filter: blur(28px) saturate(180%);
  border-radius: 22px;
  border: 1px solid var(--au-border);
  box-shadow:
    0 32px 80px -12px rgba(0, 0, 0, 0.34),
    0 8px 24px -4px rgba(0, 0, 0, 0.14),
    0 1px 0 rgba(255, 255, 255, 0.12) inset;
  color: var(--au-text-1);
  overflow: hidden;
  outline: none;
  -webkit-app-region: no-drag;
}

.pm-node-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 22px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--au-border) 65%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--au-accent) 5%, transparent) 0%,
    transparent 100%
  );
  flex-shrink: 0;
}

.pm-node-hero {
  display: flex;
  align-items: center;
  gap: 13px;
  min-width: 0;
  flex: 1;
}

.pm-node-squircle {
  position: relative;
  width: 44px;
  height: 44px;
  border-radius: 13px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--au-accent);
  background: var(--au-accent-soft);
  border: 1px solid color-mix(in srgb, var(--au-accent) 22%, transparent);
  transition: transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);

  &.is-probing::after {
    content: '';
    position: absolute;
    inset: -5px;
    border-radius: 16px;
    border: 1.5px solid var(--au-accent);
    animation: auRadarRipple 1.4s cubic-bezier(0.16, 1, 0.3, 1) infinite;
    pointer-events: none;
  }
}

.pm-node-titles {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pm-node-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--au-text-1);
}

.pm-node-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--au-text-2);
}

.pm-node-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.pm-retest-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--au-border);
  background: var(--au-surface-subtle);
  color: var(--au-text-1);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover:not(:disabled) {
    border-color: var(--au-accent);
    color: var(--au-accent);
  }

  &:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .is-spin {
    animation: auSpin 0.9s linear infinite;
  }
}

.pm-close-circle {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: none;
  background: var(--au-surface-subtle);
  color: var(--au-text-2);
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    background: color-mix(in srgb, var(--au-text-1) 12%, transparent);
    color: var(--au-text-1);
  }
}

.pm-node-body-shell {
  overflow: hidden;
  will-change: height;
}

.pm-node-body {
  padding: 16px 22px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pm-route-list {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-height: min(290px, calc(100dvh - 350px));
  overflow-y: auto;
  padding-right: 3px;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--au-text-3) 38%, transparent) transparent;

  &::-webkit-scrollbar {
    width: 5px;
    background: transparent;
  }
  &::-webkit-scrollbar-track {
    background: transparent !important;
  }
  &::-webkit-scrollbar-thumb {
    background: color-mix(in srgb, var(--au-text-3) 38%, transparent);
    border-radius: 999px;
  }
}

.pm-route-card {
  appearance: none;
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 13px;
  border-radius: 14px;
  background: var(--au-surface-subtle);
  border: 1.5px solid var(--au-border);
  color: var(--au-text-1);
  cursor: pointer;
  transition:
    border-color 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    background-color 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.22s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 0.2s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--au-accent) 42%, var(--au-border));
    transform: translateY(-1px);
  }

  &:active {
    transform: scale(0.984);
  }

  &[data-state='checked'] {
    border-color: var(--au-accent);
    background: color-mix(in srgb, var(--au-accent) 9%, var(--au-surface-subtle));
    box-shadow: 0 5px 15px color-mix(in srgb, var(--au-accent) 14%, transparent);
  }
}

/* 自定义节点增删 FLIP 丝滑列表过渡 */
.pm-route-flip-move {
  transition: transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);
}
.pm-route-flip-enter-active {
  transition:
    opacity 0.26s cubic-bezier(0.16, 1, 0.3, 1),
    transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.pm-route-flip-leave-active {
  position: absolute;
  left: 0;
  right: 2px;
  transition:
    opacity 0.18s ease-in,
    transform 0.2s ease-in;
}
.pm-route-flip-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.96);
}
.pm-route-flip-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

.pm-route-icon {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--au-text-2);
  background: color-mix(in srgb, var(--au-text-1) 6%, transparent);

  &.is-auto {
    color: var(--au-accent);
    background: var(--au-accent-soft);
  }
}

.pm-route-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pm-route-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.pm-route-name {
  font-size: 13.2px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.pm-rec-badge,
.pm-cur-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 1.5px 7px;
  border-radius: 999px;
}

.pm-rec-badge {
  background: var(--au-accent);
  color: #fff;
}

.pm-cur-badge {
  color: #16a34a;
  background: rgba(34, 197, 94, 0.13);
}

:root[data-theme='dark'] .pm-cur-badge {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.16);
}

.pm-route-sub {
  font-size: 11.5px;
  color: var(--au-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pm-route-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}

.pm-latency-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2.5px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;

  &.tier-fast {
    color: #16a34a;
    background: rgba(34, 197, 94, 0.13);
  }
  &.tier-good {
    color: #d97706;
    background: rgba(245, 158, 11, 0.14);
  }
  &.tier-slow {
    color: #ea580c;
    background: rgba(234, 88, 12, 0.14);
  }
  &.tier-probing {
    color: var(--au-accent);
    background: var(--au-accent-soft);
  }
  &.tier-down,
  &.tier-idle {
    color: var(--au-text-3);
    background: color-mix(in srgb, var(--au-text-1) 6%, transparent);
    font-weight: 500;
  }
}

:root[data-theme='dark'] .pm-latency-pill {
  &.tier-fast {
    color: #4ade80;
  }
  &.tier-good {
    color: #fbbf24;
  }
  &.tier-slow {
    color: #fb923c;
  }
}

.pm-remove-btn {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--au-text-3);
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: all 0.15s ease;

  &:hover {
    color: #ef4444;
    background: rgba(239, 68, 68, 0.12);
  }
}

.pm-custom-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 2px;
}

.pm-field-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--au-text-2);
}

.pm-add-capsule {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 5px 4px 13px;
  border-radius: 13px;
  background: var(--au-surface-subtle);
  border: 1px solid var(--au-border);
  transition: border-color 0.15s ease;

  &:focus-within {
    border-color: var(--au-accent);
  }

  input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--au-text-1);
    font-size: 12.8px;
    font-family: inherit;

    &::placeholder {
      color: var(--au-text-3);
    }
  }
}

.pm-add-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border-radius: 9px;
  border: none;
  background: var(--au-accent);
  color: var(--td-text-color-anti, #fff);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
  transition: opacity 0.15s ease, filter 0.15s ease;

  &:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.pm-field-error {
  margin: 0;
  font-size: 12px;
  color: #ef4444;
}

.pm-node-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 22px 18px;
  border-top: 1px solid color-mix(in srgb, var(--au-border) 65%, transparent);
  background: color-mix(in srgb, var(--au-surface-subtle) 45%, transparent);
  flex-shrink: 0;

  .is-spin {
    animation: auSpin 0.9s linear infinite;
  }
}
</style>
