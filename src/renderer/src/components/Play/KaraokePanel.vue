<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { MicrophoneIcon, DownloadIcon, RefreshIcon, CloseIcon } from 'tdesign-icons-vue-next'
import {
  karaokePacks,
  modelPhaseLabel,
  packBytes,
  type ModelPhase,
  type PackId
} from '@common/karaoke'
import { desktopBridge } from '@renderer/services/desktopBridge'
import {
  currentDownload,
  karaokeBalance,
  karaokeEnabled,
  karaokeGains,
  karaokeMessage,
  karaokePlaybackError,
  karaokePitch,
  modelDownloads,
  observeKaraokeModel,
  percent,
  retryKaraokePlayback,
  selectedPack,
  selectPack,
  setKaraokeEnabled
} from '@renderer/services/karaoke'

const props = defineProps<{
  show: boolean
  fullScreen: boolean
  rate: number
  anchor?: HTMLElement | null
  casting: boolean
}>()
const emit = defineEmits<{ close: []; downloads: []; rate: [number] }>()
const tab = ref<'mix' | 'models'>('mix')
const confirmRemove = ref<PackId | null>(null)
const removingPack = ref<PackId | null>(null)
const body = ref<HTMLElement>()
let resizeMotion: Animation | undefined
const panel = ref<HTMLElement>(),
  position = ref<Record<string, string>>({ left: '12px', bottom: '86px' })
const notice = ref('')
const installed = computed(() => currentDownload.value.phase === 'ready')
const busy = (phase: string) => ['probing', 'downloading', 'verifying'].includes(phase)
const downloadAction = (phase: ModelPhase) =>
  phase === 'paused' ? '继续下载' : phase === 'failed' ? '重试下载' : '下载'
const api = desktopBridge.api.karaoke
const stop = observeKaraokeModel()
function place() {
  if (!props.show || !panel.value) return
  const rect = props.anchor?.isConnected ? props.anchor.getBoundingClientRect() : null
  const gap = 12
  const topInset = props.fullScreen ? 76 : gap
  const anchored = rect && rect.width > 0 && rect.top > 100 && rect.bottom <= window.innerHeight
  const left = Math.max(
    gap,
    Math.min(window.innerWidth - panel.value.offsetWidth - gap, anchored ? rect.left : 20)
  )
  const bottom = anchored
    ? window.innerHeight - rect.top + 10
    : Math.min(86, window.innerHeight / 4)
  position.value = {
    left: `${left}px`,
    bottom: `${bottom}px`,
    maxHeight: `${window.innerHeight - bottom - topInset}px`
  }
}
function outside(e: PointerEvent) {
  if (
    props.show &&
    e.target instanceof Node &&
    !panel.value?.contains(e.target) &&
    !props.anchor?.contains(e.target)
  )
    emit('close')
}
async function action(fn: () => Promise<void>) {
  try {
    notice.value = ''
    await fn()
  } catch (e) {
    notice.value = String(e)
  }
}
function reset() {
  karaokeBalance.value = 0
  karaokePitch.value = 0
  karaokeGains.value = {}
  emit('rate', 1)
}
function setStemGain(name: string, event: Event) {
  karaokeGains.value[name] = (event.target as HTMLInputElement).valueAsNumber
  setKaraokeEnabled(true)
}
async function removePack(id: PackId) {
  if (removingPack.value) return
  confirmRemove.value = null
  removingPack.value = id
  try {
    await action(() => api.remove(id))
  } finally {
    removingPack.value = null
  }
}
function close() {
  emit('close')
  props.anchor?.focus({ preventScroll: true })
}
function holdTabHeight() {
  const el = body.value
  if (!el || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  const height = el.getBoundingClientRect().height
  resizeMotion?.cancel()
  el.style.height = height + 'px'
}
function fitTabHeight() {
  const el = body.value
  if (!el) return
  const start = parseFloat(el.style.height)
  el.style.removeProperty('height')
  el.scrollTop = 0
  if (!Number.isFinite(start)) return
  const end = el.getBoundingClientRect().height
  if (Math.abs(start - end) > 1) {
    resizeMotion = el.animate([{ height: start + 'px' }, { height: end + 'px' }], {
      duration: 180,
      easing: 'ease-out'
    })
  }
}
watch(
  () => props.show,
  async (open) => {
    if (!open) return
    tab.value = installed.value ? 'mix' : 'models'
    confirmRemove.value = null
    notice.value = ''
    await nextTick()
    place()
    panel.value?.focus({ preventScroll: true })
  }
)
onMounted(() => {
  window.addEventListener('resize', place)
  document.addEventListener('pointerdown', outside, true)
})
onUnmounted(() => {
  resizeMotion?.cancel()
  stop()
  window.removeEventListener('resize', place)
  document.removeEventListener('pointerdown', outside, true)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="karaoke-float">
      <section
        v-if="show"
        ref="panel"
        class="karaoke-panel"
        :class="{ glass: fullScreen }"
        :style="position"
        tabindex="-1"
        role="dialog"
        aria-label="伴唱"
        @keydown.esc.stop="close"
      >
        <header>
          <span class="mic-tile" aria-hidden="true"><MicrophoneIcon size="22" /></span>
          <div class="heading">
            <h2>伴唱 <small>Beta</small></h2>
            <p>
              <span :key="installed ? selectedPack.id : 'absent'" class="model-name">{{
                installed ? selectedPack.name : '选择分轨模型'
              }}</span>
            </p>
          </div>
          <button
            class="switch"
            role="switch"
            aria-label="启用伴唱"
            :aria-checked="karaokeEnabled"
            :disabled="!installed || casting"
            @click="setKaraokeEnabled(!karaokeEnabled)"
          >
            <i />
          </button>
          <button class="icon" aria-label="关闭伴唱面板" @click="close"><CloseIcon /></button>
        </header>

        <nav aria-label="伴唱面板" :class="{ 'models-tab': tab === 'models' }">
          <button :aria-pressed="tab === 'mix'" @click="tab = 'mix'">调音台</button>
          <button :aria-pressed="tab === 'models'" @click="tab = 'models'">
            模型库 <span>{{ karaokePacks.length }}</span>
          </button>
        </nav>
        <div ref="body" class="body" :class="{ 'models-tab': tab === 'models' }">
          <Transition
            name="karaoke-tab"
            mode="out-in"
            @before-leave="holdTabHeight"
            @enter="fitTabHeight"
          >
            <div :key="tab">
              <template v-if="tab === 'models'">
                <div class="section-heading">
                  <h3>分轨模型</h3>
                  <button class="link" @click="emit('downloads')"><DownloadIcon /> 下载记录</button>
                </div>
                <ul class="models">
                  <li
                    v-for="(pack, i) in karaokePacks"
                    :key="pack.id"
                    class="model"
                    :class="{ selected: installed && selectedPack.id === pack.id }"
                  >
                    <div class="model-info">
                      <h4>
                        {{ pack.name }}
                        <span v-if="pack.id === 'spleeter-two'" class="recommended"
                          >低配置首选</span
                        >
                      </h4>
                      <p>{{ pack.description }}</p>
                      <small
                        >{{ pack.stems.length }} 轨 <i>·</i>
                        {{ (packBytes(pack) / 1e6).toFixed(1) }} MB</small
                      >
                    </div>
                    <div class="actions">
                      <template v-if="modelDownloads[i].phase === 'ready'">
                        <span v-if="selectedPack.id === pack.id" class="in-use">已选用</span>
                        <button
                          v-else
                          class="action"
                          :aria-label="'使用 ' + pack.name"
                          @click="selectPack(pack.id)"
                        >
                          使用
                        </button>
                        <button
                          class="link"
                          :disabled="!!removingPack"
                          @click="
                            confirmRemove === pack.id
                              ? removePack(pack.id)
                              : (confirmRemove = pack.id)
                          "
                        >
                          {{
                            removingPack === pack.id
                              ? '卸载中'
                              : confirmRemove === pack.id
                                ? '确认卸载'
                                : '卸载'
                          }}
                        </button>
                        <button
                          v-if="confirmRemove === pack.id"
                          class="link"
                          @click="confirmRemove = null"
                        >
                          取消
                        </button>
                      </template>
                      <button
                        v-else-if="busy(modelDownloads[i].phase)"
                        class="action"
                        :aria-label="'暂停下载 ' + pack.name"
                        @click="action(() => api.pause(pack.id))"
                      >
                        暂停
                      </button>
                      <button
                        v-else
                        class="action"
                        :aria-label="downloadAction(modelDownloads[i].phase) + ' ' + pack.name"
                        @click="action(() => api.download(pack.id))"
                      >
                        {{ downloadAction(modelDownloads[i].phase) }}
                      </button>
                    </div>
                    <div
                      v-if="busy(modelDownloads[i].phase) || modelDownloads[i].phase === 'paused'"
                      class="progress"
                    >
                      <progress
                        :value="percent(modelDownloads[i])"
                        max="100"
                        :aria-label="pack.name + ' 下载进度'"
                      />
                      <small
                        >{{ modelPhaseLabel[modelDownloads[i].phase] }} ·
                        {{ percent(modelDownloads[i]) }}%</small
                      >
                    </div>
                    <p v-else-if="modelDownloads[i].phase === 'failed'" class="error">
                      {{ modelDownloads[i].message || '下载失败' }}
                    </p>
                  </li>
                </ul>
              </template>
              <template v-else>
                <div class="section-heading">
                  <h3>播放调节</h3>
                  <button class="link" @click="reset"><RefreshIcon /> 重置</button>
                </div>
                <div class="mix-fields">
                  <label class="field balance"
                    ><b
                      >声伴比例
                      <output>{{
                        karaokeBalance === 0
                          ? '原声'
                          : (karaokeBalance > 0 ? '伴奏 ' : '人声 ') +
                            Math.abs(karaokeBalance) +
                            '%'
                      }}</output></b
                    >
                    <input
                      v-model.number="karaokeBalance"
                      type="range"
                      min="-100"
                      max="100"
                      :disabled="!installed || casting"
                      @input="setKaraokeEnabled(true)"
                    />
                    <small><span>人声</span><span>原声</span><span>伴奏</span></small>
                  </label>
                  <label class="field"
                    ><b
                      >变速 <output>{{ rate }}×</output></b
                    >
                    <input
                      type="range"
                      min="0.5"
                      max="2"
                      step="0.05"
                      :value="rate"
                      @input="emit('rate', Number(($event.target as HTMLInputElement).value))"
                    />
                    <small><span>0.5×</span><span>2×</span></small>
                  </label>
                  <label class="field"
                    ><b
                      >变调
                      <output>{{ karaokePitch > 0 ? '+' : '' }}{{ karaokePitch }} 半音</output></b
                    >
                    <input
                      v-model.number="karaokePitch"
                      type="range"
                      min="-12"
                      max="12"
                      :disabled="!installed || casting"
                      @input="setKaraokeEnabled(true)"
                    />
                    <small><span>−12</span><span>+12</span></small>
                  </label>
                </div>
                <template v-if="installed">
                  <div class="section-heading">
                    <h3>分轨音量</h3>
                    <small>{{ selectedPack.name }}</small>
                  </div>
                  <label v-for="name in selectedPack.stems" :key="name" class="stem"
                    ><span>{{ name }}</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      :aria-label="name + '音量'"
                      :value="karaokeGains[name] ?? 100"
                      :disabled="casting"
                      @input="setStemGain(name, $event)"
                    /><output>{{ karaokeGains[name] ?? 100 }}%</output>
                  </label>
                </template>
                <button v-else class="choose-model" @click="tab = 'models'">
                  选择并下载分轨模型
                </button>
              </template>
            </div>
          </Transition>
        </div>
        <footer v-if="notice || casting || karaokePlaybackError || karaokeMessage" role="status">
          <span>{{
            notice ||
            (casting
              ? '伴唱仅用于本机播放'
              : karaokePlaybackError
                ? '暂播原声 · ' + karaokePlaybackError
                : karaokeMessage)
          }}</span>
          <button
            v-if="karaokePlaybackError && !casting && !notice"
            class="link"
            @click="retryKaraokePlayback"
          >
            重试
          </button>
        </footer>
      </section>
    </Transition>
  </Teleport>
</template>

<style scoped>
.karaoke-panel {
  --accent: color-mix(in srgb, var(--td-brand-color, #28937d) 56%, #163b31);
  --muted: var(--td-text-color-secondary, #65706f);
  --line: var(--td-component-stroke, #dde4e1);
  --soft: var(--td-bg-color-secondarycontainer, #f2f5f3);
  position: fixed;
  z-index: 10002;
  display: flex;
  flex-direction: column;
  width: min(410px, calc(100vw - 24px));
  padding: 18px;
  box-sizing: border-box;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--td-bg-color-container, white);
  box-shadow:
    0 12px 44px #111a1a26,
    0 2px 8px #111a1a12;
  color: var(--td-text-color-primary, #19211e);
  outline: none;
  font-size: 13px;
}
:global(html[data-theme='dark'] .karaoke-panel:not(.glass)) {
  --accent: color-mix(in srgb, var(--td-brand-color, #68bdac) 72%, #fff);
  color-scheme: dark;
}
.karaoke-panel.glass {
  color-scheme: dark;
  --accent: #a6e6dd;
  --muted: #ffffffb5;
  --line: #ffffff25;
  --soft: #ffffff0e;
  color: #fff;
  background: #151a1cd9;
  backdrop-filter: blur(22px);
}
header,
nav,
.section-heading,
.field b,
.field small,
footer,
.link {
  display: flex;
  align-items: center;
}
header {
  gap: 10px;
  flex: none;
}
.mic-tile {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 13px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.heading {
  flex: 1;
  min-width: 0;
}
h2,
h3,
h4,
p,
ul {
  margin: 0;
}
h2 {
  font-size: 19px;
  line-height: 1.25;
}
h2,
h3,
h4,
.field b {
  font-weight: 600;
}
.heading small {
  font-size: 10px;
  color: var(--muted);
  font-weight: 500;
  vertical-align: middle;
}
.heading p,
.model-info p {
  margin-top: 3px;
  color: var(--muted);
  font-size: 12px;
}
button {
  border: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  border-radius: 8px;
  cursor: pointer;
}
button:not(.switch, [aria-pressed='true']):hover:not(:disabled) {
  background-color: var(--soft);
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
button:disabled,
input:disabled {
  opacity: 0.48;
  cursor: default;
}
.icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 30px;
}
.switch {
  width: 34px;
  height: 20px;
  padding: 3px;
  background: var(--line);
  border-radius: 12px;
}
.switch i {
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 3px #0003;
}
.switch[aria-checked='true'] {
  background: var(--accent);
}
.switch[aria-checked='true'] i {
  transform: translateX(14px);
}
nav {
  position: relative;
  isolation: isolate;
  gap: 4px;
  margin: 16px 0 4px;
  padding: 3px;
  background: var(--soft);
  border-radius: 10px;
}
nav::before {
  content: '';
  position: absolute;
  inset: 3px auto 3px 3px;
  z-index: -1;
  width: calc((100% - 10px) / 2);
  border-radius: 8px;
  background: var(--td-bg-color-container, white);
  box-shadow: 0 1px 4px #0001;
}
nav.models-tab::before {
  transform: translateX(calc(100% + 4px));
}
nav button {
  flex: 1;
  padding: 6px;
  color: var(--muted);
  font-weight: 600;
}
nav button[aria-pressed='true'] {
  color: var(--accent);
}
.glass nav::before {
  background: #ffffff12;
}
nav span {
  font-size: 11px;
}
.body {
  --slide: -7px;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--line) transparent;
}
.body.models-tab {
  --slide: 7px;
}
.section-heading {
  justify-content: space-between;
  padding: 14px 1px 10px;
  min-height: 22px;
}
h3,
.field b,
.stem {
  font-size: 13px;
}
.link {
  gap: 4px;
  padding: 3px 5px;
  font-size: 12px;
  color: var(--muted);
}
.models {
  list-style: none;
  padding: 0;
  display: grid;
  gap: 7px;
}
.model {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px 10px;
  padding: 11px 13px;
  border-radius: 12px;
  border: 1px solid var(--line);
}
.model.selected {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--line));
  background: color-mix(in srgb, var(--accent) 5%, transparent);
}
h4 {
  font-size: 14px;
}
.recommended {
  display: inline-block;
  margin-inline-start: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  font-size: 10px;
  font-weight: 500;
  vertical-align: middle;
}
small,
.model-info small {
  font-size: 11px;
  color: var(--muted);
}
.model-info small {
  display: block;
  margin-top: 5px;
}
.model-info i {
  padding: 0 2px;
  font-style: normal;
}
.actions {
  display: grid;
  justify-items: center;
  gap: 3px;
}
.action,
.choose-model {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  padding: 6px 12px;
  font-weight: 600;
}
.in-use {
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
.progress,
.error {
  grid-column: 1 / -1;
}
.progress {
  display: flex;
  align-items: center;
  gap: 8px;
}
.progress progress {
  flex: 1;
  width: 0;
  height: 4px;
  accent-color: var(--accent);
}
.error {
  color: var(--td-error-color, #c35b54);
  font-size: 12px;
}
.mix-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.field {
  display: block;
  min-width: 0;
  background: var(--soft);
  border-radius: 11px;
  padding: 12px;
}
.balance {
  grid-column: 1 / -1;
}
.field b,
.field small {
  justify-content: space-between;
}
output {
  font-variant-numeric: tabular-nums;
  color: var(--accent);
  font-size: 12px;
}
input[type='range'] {
  width: 100%;
  min-width: 0;
  margin: 8px 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.stem {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) 38px;
  align-items: center;
  gap: 12px;
  padding: 3px 2px;
}
.stem output {
  text-align: right;
}
.choose-model {
  width: 100%;
  margin-top: 12px;
}
footer {
  gap: 6px;
  margin-top: 10px;
  border-top: 1px solid var(--line);
  padding-top: 9px;
  color: var(--muted);
  font-size: 12px;
}
footer span {
  flex: 1;
}
@media (prefers-reduced-motion: no-preference) {
  nav::before {
    transition: transform 200ms cubic-bezier(0.2, 0.75, 0.25, 1);
  }
  nav button,
  .switch,
  .model {
    transition:
      color 150ms,
      background-color 150ms,
      border-color 150ms;
  }
  .karaoke-tab-leave-active {
    transition:
      opacity 85ms ease-in,
      transform 85ms ease-in;
    pointer-events: none;
  }
  .karaoke-tab-enter-active {
    transition:
      opacity 160ms ease-out,
      transform 160ms ease-out;
  }
  .karaoke-tab-enter-from {
    opacity: 0;
    transform: translateX(var(--slide));
  }
  .karaoke-tab-leave-to {
    opacity: 0;
    transform: translateX(calc(-1 * var(--slide)));
  }
  .in-use,
  .model-name {
    animation: karaoke-selection-in 160ms ease-out;
  }
  @keyframes karaoke-selection-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  .switch i,
  .karaoke-float-enter-active,
  .karaoke-float-leave-active {
    transition:
      transform 0.16s ease,
      opacity 0.16s ease;
  }
  .karaoke-float-enter-from,
  .karaoke-float-leave-to {
    opacity: 0;
    transform: translateY(4px);
  }
}
</style>
