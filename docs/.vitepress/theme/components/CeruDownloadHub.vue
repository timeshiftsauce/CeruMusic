<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { gsap } from 'gsap'
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Globe,
  HardDriveDownload,
  QrCode,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
  Zap
} from 'lucide-vue-next'
import { data as buildRelease, type ReleaseAssetItem } from '../data/release.data'

type PlatformKey = 'windows' | 'macos' | 'linux' | 'android' | 'ios'
type MobilePlatformKey = 'android' | 'ios'
type ArchKey = 'x64' | 'arm64' | 'ia32'

interface PlatformMeta {
  key: PlatformKey
  label: string
  desc: string
  mobile?: boolean
}

interface PackageOption {
  id: string
  label: string
  shortHint: string
  ext: string
  arch: ArchKey
  primary?: boolean
  isExternalPage?: boolean
  asset: ReleaseAssetItem
}

interface MobileReleasePayload {
  id: string
  platform: MobilePlatformKey
  versionName: string
  versionCode: number
  minSupportedVersionCode: number | null
  releaseNotes: string
  isForce: boolean
  isExternal: boolean
  externalUrl: string | null
  internalUrl: string | null
  publishedAt: string | null
  updatedAt: string
}

interface MirrorNode {
  url: string
  ms: number | null
  status: 'idle' | 'probing' | 'ok' | 'timeout'
}

interface ReleaseNoteBlock {
  type: 'heading' | 'bullet' | 'paragraph'
  text: string
}

const PLATFORMS: PlatformMeta[] = [
  { key: 'windows', label: 'Windows', desc: 'Windows 10 / 11' },
  { key: 'macos', label: 'macOS', desc: 'Apple 芯片 / Intel' },
  { key: 'linux', label: 'Linux', desc: 'AppImage / Ubuntu' },
  { key: 'android', label: 'Android', desc: 'Android 手机 / 平板', mobile: true },
  { key: 'ios', label: 'iOS', desc: 'iPhone / iPad', mobile: true }
]

const CERU_API_BASE = 'https://api.ceru.shiqianjiang.cn/api'
const RELEASE_CACHE_KEY = 'ceru_docs_latest_release_v1'
const RELEASE_CACHE_TTL = 15 * 60 * 1000
const MOBILE_RELEASE_CACHE_PREFIX = 'ceru_docs_mobile_release_v2_'
const MOBILE_RELEASE_CACHE_TTL = 30 * 60 * 1000
const MIRROR_PROBE_CONCURRENCY = 8
const MIRROR_PROBE_TIMEOUT_MS = 6000

const pageRef = ref<HTMLElement | null>(null)
const appIconRef = ref<HTMLElement | null>(null)
const primaryBtnRef = ref<HTMLElement | null>(null)
const stageInnerRef = ref<HTMLElement | null>(null)
const platformsGridRef = ref<HTMLElement | null>(null)
const gliderRef = ref<HTMLElement | null>(null)
const modalDialogRef = ref<HTMLElement | null>(null)
const qrDialogRef = ref<HTMLElement | null>(null)

const releaseState = reactive({
  repo: buildRelease.repo || 'timeshiftsauce/CeruMusic',
  tag: buildRelease.tag || 'v2.8.0',
  version: buildRelease.version || '2.8.0',
  publishedAt: buildRelease.publishedAt || '',
  assets: [...(buildRelease.assets || [])] as ReleaseAssetItem[]
})

const mobileReleases = reactive<{
  android: MobileReleasePayload | null
  ios: MobileReleasePayload | null
  checkingAndroid: boolean
  checkingIos: boolean
}>({
  android: null,
  ios: null,
  checkingAndroid: true,
  checkingIos: true
})

const detectedOS = ref<PlatformKey>('windows')
const detectedArch = ref<ArchKey>('x64')
const hasDetectedDevice = ref(false)

const selectedPlatform = ref<PlatformKey>('windows')
const selectedPackageId = ref<string>('')

const mirrors = ref<MirrorNode[]>([])
const selectedMirrorUrl = ref<string>('')
const isProbing = ref(false)
const showMirrorModal = ref(false)
const showQrModal = ref(false)
const qrDataUrl = ref('')
const showFaq = ref(false)
const showMobileNotes = ref(false)

const copiedCmd = ref(false)
const downloadToast = ref('')

let probeRunId = 0
let toastTimer: ReturnType<typeof setTimeout> | null = null
let copyCmdTimer: ReturnType<typeof setTimeout> | null = null
let gsapMm: gsap.MatchMedia | null = null
let modalGsapCtx: gsap.Context | null = null
let qrGsapCtx: gsap.Context | null = null
let gridResizeObserver: ResizeObserver | null = null
let reduceMotionActive = false
const activeProbeCleanups = new Set<() => void>()

// QuickTo controllers for magnetic / 3D hover interactions
let iconQuickX: gsap.QuickToFunc | null = null
let iconQuickY: gsap.QuickToFunc | null = null
let iconQuickRotX: gsap.QuickToFunc | null = null
let iconQuickRotY: gsap.QuickToFunc | null = null
let btnQuickX: gsap.QuickToFunc | null = null
let btnQuickY: gsap.QuickToFunc | null = null

const currentPlatformMeta = computed(
  () => PLATFORMS.find((p) => p.key === selectedPlatform.value) || PLATFORMS[0]
)

function isSelfDocsUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    const currentHost = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : ''
    if (host === 'ceru.docs.shiqianjiang.cn' || (currentHost && host === currentHost)) {
      const p = parsed.pathname.replace(/\/+$/, '')
      if (p === '' || p === '/download' || p === '/download.html' || p === '/index.html') {
        return true
      }
    }
  } catch {
    // Ignore
  }
  return false
}

function isGithubDownloadUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return host === 'github.com' || host.endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

function buildMobilePackageOptions(platform: MobilePlatformKey): PackageOption[] {
  const info = mobileReleases[platform]
  if (!info) return []

  const internalValid =
    info.internalUrl && !isSelfDocsUrl(info.internalUrl) ? info.internalUrl : null
  const externalValid =
    info.externalUrl && !isSelfDocsUrl(info.externalUrl) ? info.externalUrl : null
  if (!internalValid && !externalValid) return []

  const options: PackageOption[] = []
  const verTag = `v${info.versionName.replace(/^v/i, '')}`
  const defaultExt = platform === 'android' ? '.apk' : '.ipa'
  const platformTitle = platform === 'android' ? 'Android' : 'iOS'

  const pushInternal = (isPrimary: boolean) => {
    if (!internalValid) return
    options.push({
      id: `${platform}-internal`,
      label: `立即下载 ${platformTitle} 版`,
      shortHint: '安装包直链',
      ext: defaultExt,
      arch: 'arm64',
      primary: isPrimary,
      isExternalPage: false,
      asset: {
        name: `ceru-music-${info.versionName}-${platform}${defaultExt}`,
        size: 0,
        browser_download_url: internalValid
      }
    })
  }

  const pushExternal = (isPrimary: boolean) => {
    if (!externalValid) return
    const isDirectPkg = /\.(apk|ipa|apks)(\?.*)?$/i.test(externalValid)
    options.push({
      id: `${platform}-external`,
      label: `立即下载 ${platformTitle} 版`,
      shortHint: '备用下载通道',
      ext: isDirectPkg ? defaultExt : '',
      arch: 'arm64',
      primary: isPrimary,
      isExternalPage: !isDirectPkg,
      asset: {
        name: `${platform}-${verTag}`,
        size: 0,
        browser_download_url: externalValid
      }
    })
  }

  if (info.isExternal && externalValid) {
    pushExternal(true)
    pushInternal(false)
  } else {
    pushInternal(true)
    pushExternal(!internalValid)
  }

  return options
}

function isPlatformPending(key: PlatformKey): boolean {
  if (key === 'android') return buildMobilePackageOptions('android').length === 0
  if (key === 'ios') return buildMobilePackageOptions('ios').length === 0
  return false
}

function getMobileVersionBadge(key: PlatformKey): string {
  if (key !== 'android' && key !== 'ios') return ''
  if (isPlatformPending(key)) return ''
  const info = mobileReleases[key]
  return info ? `v${info.versionName.replace(/^v/i, '')}` : ''
}

const activeMobileRelease = computed<MobileReleasePayload | null>(() => {
  if (selectedPlatform.value === 'android') return mobileReleases.android
  if (selectedPlatform.value === 'ios') return mobileReleases.ios
  return null
})

const isCurrentMobileChecking = computed(() => {
  if (selectedPlatform.value === 'android') return mobileReleases.checkingAndroid
  if (selectedPlatform.value === 'ios') return mobileReleases.checkingIos
  return false
})

const activeVersionTag = computed(() => {
  if (selectedPlatform.value === 'android' || selectedPlatform.value === 'ios') {
    const mob = activeMobileRelease.value
    if (mob && !isPlatformPending(selectedPlatform.value)) {
      return `v${mob.versionName.replace(/^v/i, '')}`
    }
  }
  return releaseState.tag
})

const activeReleaseDateText = computed(() => {
  let raw = releaseState.publishedAt
  if (selectedPlatform.value === 'android' || selectedPlatform.value === 'ios') {
    const mob = activeMobileRelease.value
    if (mob && !isPlatformPending(selectedPlatform.value)) {
      raw = mob.publishedAt || mob.updatedAt || ''
    }
  }
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
})

/**
 * 解析移动端 Markdown 更新日志：
 * - 自动剔除空列表项（如模板留下的 `- `）；
 * - 自动剔除下方没有任何正文内容的空标题（如空的 `### ✨ 新增特性`）；
 * - 纯结构化渲染，无 v-html XSS 风险。
 */
const parsedMobileNoteBlocks = computed<ReleaseNoteBlock[]>(() => {
  const raw = activeMobileRelease.value?.releaseNotes?.trim()
  if (!raw) return []

  const draft: ReleaseNoteBlock[] = []
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    if (/^#{1,6}\s*/.test(line)) {
      const text = line.replace(/^#{1,6}\s*/, '').trim()
      if (text) draft.push({ type: 'heading', text })
      continue
    }

    if (/^[-*•]\s*/.test(line)) {
      const text = line.replace(/^[-*•]\s*/, '').trim()
      if (text) draft.push({ type: 'bullet', text })
      continue
    }

    draft.push({ type: 'paragraph', text: line })
  }

  // 移除后面紧跟另一个标题或结尾的空标题
  return draft.filter((blk, idx) => {
    if (blk.type !== 'heading') return true
    const next = draft[idx + 1]
    return Boolean(next && next.type !== 'heading')
  })
})

const packageOptions = computed<PackageOption[]>(() => {
  const platform = selectedPlatform.value
  if (platform === 'android' || platform === 'ios') {
    return buildMobilePackageOptions(platform)
  }

  const assets = releaseState.assets.filter((a) => {
    const lower = a.name.toLowerCase()
    return (
      !lower.endsWith('.yml') &&
      !lower.endsWith('.yaml') &&
      !lower.endsWith('.blockmap') &&
      !lower.endsWith('.txt') &&
      !lower.endsWith('.json')
    )
  })

  const list: PackageOption[] = []

  if (platform === 'windows') {
    const winX64Exe =
      assets.find((a) => /-win-x64-setup\.exe$/i.test(a.name)) ||
      assets.find((a) => /setup\.exe$/i.test(a.name) && !/ia32|arm64/i.test(a.name))
    if (winX64Exe) {
      list.push({
        id: 'win-x64-exe',
        label: '立即下载 Windows 版',
        shortHint: '64 位安装程序 (.exe)',
        ext: '.exe',
        arch: 'x64',
        primary: true,
        asset: winX64Exe
      })
    }

    const winArm64Exe = assets.find((a) => /-win-arm64-setup\.exe$/i.test(a.name))
    if (winArm64Exe) {
      list.push({
        id: 'win-arm64-exe',
        label: '立即下载 Windows 版 (ARM64)',
        shortHint: 'ARM64 安装版 (.exe)',
        ext: '.exe',
        arch: 'arm64',
        primary: true,
        asset: winArm64Exe
      })
    }

    const winIa32Exe = assets.find((a) => /-win-ia32-setup\.exe$/i.test(a.name))
    if (winIa32Exe) {
      list.push({
        id: 'win-ia32-exe',
        label: '立即下载 Windows 版 (32 位)',
        shortHint: '32 位兼容版 (.exe)',
        ext: '.exe',
        arch: 'ia32',
        primary: true,
        asset: winIa32Exe
      })
    }

    const winZip = assets.find(
      (a) => /win.*\.zip$/i.test(a.name) && !/mac|darwin|linux/i.test(a.name)
    )
    if (winZip) {
      list.push({
        id: 'win-x64-zip',
        label: '下载 Windows 免安装版',
        shortHint: '绿色免安装压缩包 (.zip)',
        ext: '.zip',
        arch: 'x64',
        asset: winZip
      })
    }
  } else if (platform === 'macos') {
    const macArmDmg = assets.find((a) => /-arm64\.dmg$/i.test(a.name))
    if (macArmDmg) {
      list.push({
        id: 'mac-arm64-dmg',
        label: '立即下载 macOS 版（Apple 芯片）',
        shortHint: 'Apple 芯片版 (M1–M4 · .dmg)',
        ext: '.dmg',
        arch: 'arm64',
        primary: true,
        asset: macArmDmg
      })
    }

    const macX64Dmg = assets.find(
      (a) => /-x64\.dmg$/i.test(a.name) || (/\.dmg$/i.test(a.name) && !/arm64/i.test(a.name))
    )
    if (macX64Dmg) {
      list.push({
        id: 'mac-x64-dmg',
        label: '立即下载 macOS 版（Intel）',
        shortHint: 'Intel 芯片版 (.dmg)',
        ext: '.dmg',
        arch: 'x64',
        primary: true,
        asset: macX64Dmg
      })
    }
  } else if (platform === 'linux') {
    const appImage = assets.find((a) => /\.AppImage$/i.test(a.name))
    if (appImage) {
      list.push({
        id: 'linux-x64-appimage',
        label: '立即下载 Linux 版（AppImage）',
        shortHint: 'AppImage 通用版',
        ext: '.AppImage',
        arch: 'x64',
        primary: true,
        asset: appImage
      })
    }

    const debPkg = assets.find((a) => /\.deb$/i.test(a.name))
    if (debPkg) {
      list.push({
        id: 'linux-x64-deb',
        label: '立即下载 Linux 版（.deb）',
        shortHint: 'Ubuntu / Debian (.deb)',
        ext: '.deb',
        arch: 'x64',
        asset: debPkg
      })
    }

    const snapPkg = assets.find((a) => /\.snap$/i.test(a.name))
    if (snapPkg) {
      list.push({
        id: 'linux-x64-snap',
        label: '立即下载 Linux 版（.snap）',
        shortHint: 'Snap 软件包 (.snap)',
        ext: '.snap',
        arch: 'x64',
        asset: snapPkg
      })
    }
  }

  return list
})

function pickRecommendedPackage(options: PackageOption[]): string {
  if (!options.length) return ''
  const targetArch =
    selectedPlatform.value === detectedOS.value
      ? detectedArch.value
      : selectedPlatform.value === 'macos'
        ? 'arm64'
        : 'x64'
  const exactPrimary = options.find((opt) => opt.primary && opt.arch === targetArch)
  if (exactPrimary) return exactPrimary.id
  const exactAny = options.find((opt) => opt.arch === targetArch)
  if (exactAny) return exactAny.id
  const firstPrimary = options.find((opt) => opt.primary)
  return (firstPrimary || options[0]).id
}

watch(
  packageOptions,
  (opts) => {
    if (!opts.length) {
      selectedPackageId.value = ''
      return
    }
    if (!opts.some((o) => o.id === selectedPackageId.value)) {
      selectedPackageId.value = pickRecommendedPackage(opts)
    }
  },
  { immediate: true }
)

const selectedPackage = computed<PackageOption | null>(() => {
  return (
    packageOptions.value.find((o) => o.id === selectedPackageId.value) ||
    packageOptions.value[0] ||
    null
  )
})

const alternatePackages = computed<PackageOption[]>(() => {
  if (!selectedPackage.value) return []
  return packageOptions.value.filter((o) => o.id !== selectedPackage.value!.id)
})

const selectedPackageUsesGithubMirror = computed(() => {
  const pkg = selectedPackage.value
  if (!pkg) return true
  return isGithubDownloadUrl(pkg.asset.browser_download_url)
})

const finalDownloadUrl = computed(() => {
  const pkg = selectedPackage.value
  if (!pkg) return ''
  const rawUrl = pkg.asset.browser_download_url
  return isGithubDownloadUrl(rawUrl) ? buildMirrorUrl(selectedMirrorUrl.value, rawUrl) : rawUrl
})

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ''
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
}

function normalizeMirrorPrefix(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return ''
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

function buildMirrorUrl(mirror: string, originalUrl: string): string {
  if (!mirror) return originalUrl
  const base = mirror.endsWith('/') ? mirror : `${mirror}/`
  return base + originalUrl
}

const sortedMirrors = computed<MirrorNode[]>(() => {
  const list = mirrors.value
  if (!list.length) return []
  const direct = list.find((m) => m.url === '')
  const others = list.filter((m) => m.url !== '')
  const ok = others.filter((m) => m.ms != null).sort((a, b) => (a.ms as number) - (b.ms as number))
  const pendingOrTimeout = others.filter((m) => m.ms == null)
  return direct ? [direct, ...ok, ...pendingOrTimeout] : [...ok, ...pendingOrTimeout]
})

const fastestMirrorUrl = computed<string | null>(() => {
  let bestUrl: string | null = null
  let bestMs = Number.POSITIVE_INFINITY
  for (const item of mirrors.value) {
    if (item.ms != null && item.ms >= 0 && item.ms < bestMs) {
      bestMs = item.ms
      bestUrl = item.url
    }
  }
  return bestUrl
})

const availableMirrorCount = computed(() => mirrors.value.filter((m) => m.ms != null).length)

const activeMirrorNode = computed<MirrorNode | null>(() => {
  return mirrors.value.find((m) => m.url === selectedMirrorUrl.value) || mirrors.value[0] || null
})

function formatMirrorTitle(url: string): string {
  if (!url) return 'GitHub 官方源'
  try {
    return new URL(url).host
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  }
}

function latencyTier(node: MirrorNode): 'fast' | 'good' | 'slow' | 'probing' | 'timeout' {
  if (node.status === 'probing' || node.status === 'idle') return 'probing'
  if (node.ms == null) return 'timeout'
  if (node.ms < 260) return 'fast'
  if (node.ms < 750) return 'good'
  return 'slow'
}

function latencyLabel(node: MirrorNode): string {
  if (node.status === 'probing' || node.status === 'idle') return '测速中'
  if (node.ms == null) return '不可用'
  return `${node.ms} ms`
}

/* ---------------- QR Code Modal for Mobile Releases ---------------- */

async function openMobileQrModal() {
  const url = finalDownloadUrl.value
  if (!url) return
  try {
    const mod = await import('qrcode')
    const QRCode = mod.default ?? mod
    qrDataUrl.value = await QRCode.toDataURL(url, {
      width: 240,
      margin: 1.5,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    })
    showQrModal.value = true
  } catch {
    showToast('二维码生成失败，请直接点击下载按钮')
  }
}

/* ---------------- GSAP Motion Choreography ---------------- */

function syncPlatformGlider(immediate = false) {
  const grid = platformsGridRef.value
  const glider = gliderRef.value
  if (!grid || !glider) return

  const activeBtn = grid.querySelector<HTMLElement>(`[data-plat-key="${selectedPlatform.value}"]`)
  if (!activeBtn) return

  const targetX = activeBtn.offsetLeft
  const targetY = activeBtn.offsetTop
  const targetW = activeBtn.offsetWidth
  const targetH = activeBtn.offsetHeight

  if (immediate || reduceMotionActive) {
    gsap.set(glider, {
      x: targetX,
      y: targetY,
      width: targetW,
      height: targetH,
      autoAlpha: 1
    })
    return
  }

  gsap.to(glider, {
    x: targetX,
    y: targetY,
    width: targetW,
    height: targetH,
    autoAlpha: 1,
    duration: 0.44,
    ease: 'expo.out',
    overwrite: 'auto'
  })
}

function bindButtonMagnetic() {
  const btn = primaryBtnRef.value
  if (!btn || reduceMotionActive) return
  btnQuickX = gsap.quickTo(btn, 'x', { duration: 0.35, ease: 'power3.out' })
  btnQuickY = gsap.quickTo(btn, 'y', { duration: 0.35, ease: 'power3.out' })
}

function onIconMove(e: MouseEvent) {
  if (reduceMotionActive || !appIconRef.value || !iconQuickX || !iconQuickY) return
  const rect = appIconRef.value.getBoundingClientRect()
  const relX = (e.clientX - rect.left) / rect.width - 0.5
  const relY = (e.clientY - rect.top) / rect.height - 0.5
  iconQuickX(relX * 10)
  iconQuickY(relY * 10)
  iconQuickRotY?.(relX * 18)
  iconQuickRotX?.(-relY * 18)
}

function onIconLeave() {
  if (reduceMotionActive || !appIconRef.value) return
  gsap.to(appIconRef.value, {
    x: 0,
    y: 0,
    rotationX: 0,
    rotationY: 0,
    duration: 0.7,
    ease: 'elastic.out(1, 0.5)',
    overwrite: 'auto'
  })
}

function onPrimaryBtnMove(e: MouseEvent) {
  if (reduceMotionActive || !primaryBtnRef.value || !btnQuickX || !btnQuickY) return
  const rect = primaryBtnRef.value.getBoundingClientRect()
  const relX = (e.clientX - rect.left) / rect.width - 0.5
  const relY = (e.clientY - rect.top) / rect.height - 0.5
  btnQuickX(relX * 12)
  btnQuickY(relY * 7)
}

function onPrimaryBtnLeave() {
  if (reduceMotionActive || !primaryBtnRef.value) return
  gsap.to(primaryBtnRef.value, {
    x: 0,
    y: 0,
    duration: 0.65,
    ease: 'elastic.out(1, 0.45)',
    overwrite: 'auto'
  })
}

function setupGsapAnimations() {
  if (!pageRef.value) return

  gsapMm = gsap.matchMedia()
  gsapMm.add(
    {
      motionOk: '(prefers-reduced-motion: no-preference)',
      reduceMotion: '(prefers-reduced-motion: reduce)'
    },
    (context) => {
      const { reduceMotion } = context.conditions as {
        motionOk: boolean
        reduceMotion: boolean
      }
      reduceMotionActive = Boolean(reduceMotion)

      syncPlatformGlider(true)

      if (reduceMotion) return

      // Ambient drifting aurora orbs
      gsap.to('.cdl-orb-a', {
        x: 42,
        y: -26,
        scale: 1.1,
        duration: 6.5,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut'
      })
      gsap.to('.cdl-orb-b', {
        x: -36,
        y: 28,
        scale: 0.92,
        duration: 7.5,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut'
      })

      // Gentle concentric sound-wave pulse behind app icon
      gsap.fromTo(
        '.cdl-wave-ring',
        { scale: 0.88, autoAlpha: 0.52 },
        {
          scale: 1.72,
          autoAlpha: 0,
          duration: 3.2,
          stagger: 1.6,
          repeat: -1,
          ease: 'power1.out'
        }
      )

      // Choreographed page entrance timeline
      const tl = gsap.timeline({ defaults: { ease: 'expo.out' } })
      tl.from('.cdl-icon-wrap', {
        scale: 0.72,
        y: 20,
        autoAlpha: 0,
        duration: 0.75,
        ease: 'back.out(1.65)'
      })
        .from(
          ['.cdl-headline', '.cdl-tagline'],
          {
            y: 20,
            autoAlpha: 0,
            duration: 0.65,
            stagger: 0.08
          },
          '-=0.52'
        )
        .from(
          '.cdl-stage-inner',
          {
            y: 18,
            scale: 0.97,
            autoAlpha: 0,
            duration: 0.62
          },
          '-=0.45'
        )
        .from(
          '.cdl-plat-card',
          {
            y: 22,
            scale: 0.96,
            autoAlpha: 0,
            duration: 0.55,
            stagger: 0.055,
            clearProps: 'transform'
          },
          '-=0.4'
        )
        .from(
          '.cdl-footer',
          {
            y: 12,
            autoAlpha: 0,
            duration: 0.5
          },
          '-=0.32'
        )

      if (appIconRef.value) {
        gsap.set(appIconRef.value, { transformPerspective: 600 })
        iconQuickX = gsap.quickTo(appIconRef.value, 'x', { duration: 0.35, ease: 'power3.out' })
        iconQuickY = gsap.quickTo(appIconRef.value, 'y', { duration: 0.35, ease: 'power3.out' })
        iconQuickRotX = gsap.quickTo(appIconRef.value, 'rotationX', {
          duration: 0.35,
          ease: 'power3.out'
        })
        iconQuickRotY = gsap.quickTo(appIconRef.value, 'rotationY', {
          duration: 0.35,
          ease: 'power3.out'
        })
      }

      bindButtonMagnetic()
    },
    pageRef.value
  )
}

watch(selectedPlatform, async (nextKey) => {
  showMobileNotes.value = false
  selectedPackageId.value = pickRecommendedPackage(packageOptions.value)
  await nextTick()
  syncPlatformGlider(false)
  bindButtonMagnetic()

  if (reduceMotionActive) return

  if (stageInnerRef.value) {
    gsap.fromTo(
      stageInnerRef.value,
      { autoAlpha: 0, y: 12, scale: 0.985 },
      {
        autoAlpha: 1,
        y: 0,
        scale: 1,
        duration: 0.38,
        ease: 'expo.out',
        overwrite: 'auto'
      }
    )
  }

  const activeIcon = platformsGridRef.value?.querySelector<HTMLElement>(
    `[data-plat-key="${nextKey}"] .cdl-plat-icon`
  )
  if (activeIcon) {
    gsap.fromTo(
      activeIcon,
      { scale: 0.78, y: 3 },
      { scale: 1, y: 0, duration: 0.44, ease: 'back.out(2.1)', overwrite: 'auto' }
    )
  }
})

watch(showMirrorModal, async (open) => {
  modalGsapCtx?.revert()
  modalGsapCtx = null
  if (!open || reduceMotionActive) return
  await nextTick()
  if (!modalDialogRef.value) return

  modalGsapCtx = gsap.context(() => {
    gsap.fromTo(
      modalDialogRef.value,
      { scale: 0.93, y: 16, autoAlpha: 0 },
      { scale: 1, y: 0, autoAlpha: 1, duration: 0.36, ease: 'expo.out' }
    )
    gsap.fromTo(
      '.cdl-mirror-row',
      { y: 10, autoAlpha: 0 },
      {
        y: 0,
        autoAlpha: 1,
        duration: 0.32,
        stagger: 0.022,
        ease: 'power3.out',
        clearProps: 'transform'
      }
    )
  }, modalDialogRef.value)
})

watch(showQrModal, async (open) => {
  qrGsapCtx?.revert()
  qrGsapCtx = null
  if (!open || reduceMotionActive) return
  await nextTick()
  if (!qrDialogRef.value) return

  qrGsapCtx = gsap.context(() => {
    gsap.fromTo(
      qrDialogRef.value,
      { scale: 0.92, y: 14, autoAlpha: 0 },
      { scale: 1, y: 0, autoAlpha: 1, duration: 0.34, ease: 'back.out(1.6)' }
    )
  }, qrDialogRef.value)
})

/* ---------------- Platform & Mirror Detection ---------------- */

function detectAppleSiliconByWebGL(): ArchKey | null {
  try {
    const canvas = document.createElement('canvas')
    const gl =
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null)
    if (!gl) return null
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
    if (!debugInfo) return null
    const renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '').toLowerCase()
    if (/apple m\d|apple gpu/i.test(renderer)) return 'arm64'
    if (/intel|amd|radeon|nvidia/i.test(renderer)) return 'x64'
  } catch {
    // Ignore
  }
  return null
}

async function detectClientPlatform() {
  if (typeof navigator === 'undefined') return
  const ua = navigator.userAgent || ''
  const platform = navigator.platform || ''

  let os: PlatformKey = 'windows'
  if (/iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    os = 'ios'
  } else if (/android/i.test(ua)) {
    os = 'android'
  } else if (/macintosh|mac os x|macppc|macintel/i.test(ua) || /mac/i.test(platform)) {
    os = 'macos'
  } else if (/linux|ubuntu|debian|fedora|arch|x11/i.test(ua)) {
    os = 'linux'
  } else if (/win/i.test(ua) || /win/i.test(platform)) {
    os = 'windows'
  }

  let arch: ArchKey = 'x64'
  const uaData = (
    navigator as Navigator & {
      userAgentData?: {
        getHighEntropyValues?: (hints: string[]) => Promise<{
          architecture?: string
          bitness?: string
        }>
      }
    }
  ).userAgentData

  let resolvedFromUaData = false
  if (uaData?.getHighEntropyValues) {
    try {
      const entropy = await uaData.getHighEntropyValues(['architecture', 'bitness'])
      const rawArch = (entropy.architecture || '').toLowerCase()
      const bitness = entropy.bitness || '64'
      if (rawArch.includes('arm')) {
        arch = 'arm64'
        resolvedFromUaData = true
      } else if (rawArch.includes('x86')) {
        arch = bitness === '32' ? 'ia32' : 'x64'
        resolvedFromUaData = true
      }
    } catch {
      // Fallback
    }
  }

  if (!resolvedFromUaData) {
    if (os === 'macos') {
      arch = /arm64|aarch64/i.test(ua) ? 'arm64' : (detectAppleSiliconByWebGL() ?? 'arm64')
    } else if (os === 'windows') {
      if (/arm64|aarch64/i.test(ua)) arch = 'arm64'
      else if (/win64|x64|wow64|amd64/i.test(ua)) arch = 'x64'
      else arch = 'ia32'
    } else if (os === 'linux') {
      arch = /arm64|aarch64/i.test(ua) ? 'arm64' : 'x64'
    } else {
      arch = 'arm64'
    }
  }

  detectedOS.value = os
  detectedArch.value = arch
  hasDetectedDevice.value = true
  selectedPlatform.value = os
  selectedPackageId.value = pickRecommendedPackage(packageOptions.value)
  await nextTick()
  syncPlatformGlider(true)
}

/**
 * Stale-While-Revalidate 获取移动端最新版本：
 * 1. 先从本地缓存即时回填非空版本（绝不缓存 null，避免刚上线的版本被旧空缓存挡住）；
 * 2. 每次进入下载页后台静默请求最新 `/api/app-release/latest`（服务端 Redis 仅 ~6ms），
 *    管理端上下线或更新链接后刷新页面即可实时同步。
 */
async function fetchMobileRelease(platform: MobilePlatformKey) {
  const checkingKey = platform === 'android' ? 'checkingAndroid' : 'checkingIos'
  const cacheKey = `${MOBILE_RELEASE_CACHE_PREFIX}${platform}`

  try {
    // 清理旧版可能残留的 null 缓存键
    localStorage.removeItem(`ceru_docs_mobile_release_v1_${platform}`)
    const raw = localStorage.getItem(cacheKey)
    if (raw) {
      const cached = JSON.parse(raw) as { savedAt: number; latest: MobileReleasePayload | null }
      if (cached?.latest && Date.now() - cached.savedAt < MOBILE_RELEASE_CACHE_TTL) {
        mobileReleases[platform] = cached.latest
      }
    }
  } catch {
    // Ignore
  }

  mobileReleases[checkingKey] = true
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 6000)
  try {
    const res = await fetch(`${CERU_API_BASE}/app-release/latest?platform=${platform}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: ctrl.signal
    })
    if (!res.ok) return
    const envelope = (await res.json()) as {
      data?: { latest?: MobileReleasePayload | null }
    }
    const latest = envelope?.data?.latest ?? null
    mobileReleases[platform] = latest
    try {
      if (latest) {
        localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), latest }))
      } else {
        localStorage.removeItem(cacheKey)
      }
    } catch {
      // Ignore
    }
    if (selectedPlatform.value === platform) {
      await nextTick()
      bindButtonMagnetic()
    }
  } catch {
    // Offline fallback uses preloaded cache if available
  } finally {
    clearTimeout(timer)
    mobileReleases[checkingKey] = false
  }
}

function probeSingleMirror(mirrorUrl: string, nonce: string): Promise<number | null> {
  return new Promise((resolve) => {
    const probeTarget = `https://raw.githubusercontent.com/${releaseState.repo}/refs/heads/main/resources/icons/16x16.png`
    const fullUrl = `${buildMirrorUrl(mirrorUrl, probeTarget)}?_ceru_probe=${nonce}`
    const started = performance.now()
    const img = new Image()
    let settled = false

    const finish = (ms: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      activeProbeCleanups.delete(cleanup)
      img.onload = null
      img.onerror = null
      resolve(ms)
    }

    const cleanup = () => {
      img.src = ''
      finish(null)
    }

    const timer = setTimeout(() => {
      img.src = ''
      finish(null)
    }, MIRROR_PROBE_TIMEOUT_MS)

    activeProbeCleanups.add(cleanup)
    img.onload = () => finish(Math.max(1, Math.round(performance.now() - started)))
    img.onerror = () => finish(null)
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.src = fullUrl
  })
}

async function runMirrorProbe() {
  const runId = ++probeRunId
  for (const abortFn of activeProbeCleanups) abortFn()
  activeProbeCleanups.clear()

  const poolSet = new Set<string>()
  for (const raw of buildRelease.mirrors || []) {
    const norm = normalizeMirrorPrefix(raw)
    if (norm) poolSet.add(norm)
  }

  const initialNodes: MirrorNode[] = [
    { url: '', ms: null, status: 'probing' },
    ...[...poolSet].map((url) => ({ url, ms: null, status: 'probing' as const }))
  ]

  mirrors.value = initialNodes
  isProbing.value = true

  let cursor = 0
  const workers = new Array(Math.min(MIRROR_PROBE_CONCURRENCY, initialNodes.length))
    .fill(0)
    .map(async () => {
      while (true) {
        const idx = cursor++
        if (idx >= initialNodes.length || runId !== probeRunId) return
        const target = initialNodes[idx]
        const ms = await probeSingleMirror(target.url, `${runId}_${idx}_${Date.now()}`)
        if (runId !== probeRunId) return

        const liveNode = mirrors.value.find((m) => m.url === target.url)
        if (liveNode) {
          liveNode.ms = ms
          liveNode.status = ms != null ? 'ok' : 'timeout'
        }

        if (fastestMirrorUrl.value != null) {
          selectedMirrorUrl.value = fastestMirrorUrl.value
        }
      }
    })

  await Promise.all(workers)
  if (runId !== probeRunId) return

  isProbing.value = false
  selectedMirrorUrl.value = fastestMirrorUrl.value ?? ''
}

function chooseMirrorFromModal(url: string) {
  selectedMirrorUrl.value = url
  showMirrorModal.value = false
}

async function refreshLatestReleaseFromGitHub() {
  try {
    const cachedRaw = sessionStorage.getItem(RELEASE_CACHE_KEY)
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw) as {
        savedAt: number
        tag: string
        publishedAt: string
        assets: ReleaseAssetItem[]
      }
      if (
        cached &&
        Date.now() - cached.savedAt < RELEASE_CACHE_TTL &&
        Array.isArray(cached.assets) &&
        cached.assets.length > 0
      ) {
        releaseState.tag = cached.tag
        releaseState.version = cached.tag.replace(/^v/i, '')
        if (cached.publishedAt) releaseState.publishedAt = cached.publishedAt
        releaseState.assets = cached.assets
        return
      }
    }
  } catch {
    // Ignore
  }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 5500)
  try {
    const res = await fetch(`https://api.github.com/repos/${releaseState.repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: ctrl.signal
    })
    if (!res.ok) return
    const data = (await res.json()) as {
      tag_name?: string
      published_at?: string
      draft?: boolean
      assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>
    }
    if (!data?.tag_name || data.draft) return
    const parsedAssets: ReleaseAssetItem[] = (data.assets || [])
      .filter(
        (a): a is { name: string; size?: number; browser_download_url: string } =>
          typeof a?.name === 'string' && typeof a?.browser_download_url === 'string'
      )
      .map((a) => ({
        name: a.name,
        size: typeof a.size === 'number' ? a.size : 0,
        browser_download_url: a.browser_download_url
      }))

    if (!parsedAssets.length) return
    releaseState.tag = data.tag_name
    releaseState.version = data.tag_name.replace(/^v/i, '')
    if (data.published_at) releaseState.publishedAt = data.published_at
    releaseState.assets = parsedAssets
    try {
      sessionStorage.setItem(
        RELEASE_CACHE_KEY,
        JSON.stringify({
          savedAt: Date.now(),
          tag: data.tag_name,
          publishedAt: data.published_at || '',
          assets: parsedAssets
        })
      )
    } catch {
      // Ignore
    }
  } catch {
    // Fallback to build-time release snapshot silently
  } finally {
    clearTimeout(timer)
  }
}

function showToast(msg: string) {
  downloadToast.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    downloadToast.value = ''
  }, 2800)
}

function triggerDownload(pkgOverride?: PackageOption) {
  const pkg = pkgOverride || selectedPackage.value
  if (!pkg) return

  if (!reduceMotionActive && primaryBtnRef.value) {
    const iconSvg = primaryBtnRef.value.querySelector('svg')
    if (iconSvg) {
      gsap.fromTo(
        iconSvg,
        { y: -4 },
        { y: 0, duration: 0.45, ease: 'bounce.out', overwrite: 'auto' }
      )
    }
  }

  const rawUrl = pkg.asset.browser_download_url
  const url = isGithubDownloadUrl(rawUrl) ? buildMirrorUrl(selectedMirrorUrl.value, rawUrl) : rawUrl
  showToast(pkg.isExternalPage ? '正在打开下载页面…' : '已开始下载，请留意浏览器下载列表')
  window.open(url, '_blank', 'noopener,noreferrer')
}

async function copyMacFixCommand() {
  try {
    await navigator.clipboard.writeText(
      'sudo xattr -r -d com.apple.quarantine /Applications/澜音.app'
    )
    copiedCmd.value = true
    if (copyCmdTimer) clearTimeout(copyCmdTimer)
    copyCmdTimer = setTimeout(() => {
      copiedCmd.value = false
    }, 2000)
  } catch {
    // Ignore
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (showMirrorModal.value) showMirrorModal.value = false
    if (showQrModal.value) showQrModal.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  setupGsapAnimations()

  if (platformsGridRef.value && typeof ResizeObserver !== 'undefined') {
    gridResizeObserver = new ResizeObserver(() => {
      syncPlatformGlider(true)
    })
    gridResizeObserver.observe(platformsGridRef.value)
  }

  void detectClientPlatform()
  void refreshLatestReleaseFromGitHub()
  void fetchMobileRelease('android')
  void fetchMobileRelease('ios')
  void runMirrorProbe()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  gridResizeObserver?.disconnect()
  modalGsapCtx?.revert()
  qrGsapCtx?.revert()
  gsapMm?.revert()
  probeRunId++
  for (const abortFn of activeProbeCleanups) abortFn()
  activeProbeCleanups.clear()
  if (toastTimer) clearTimeout(toastTimer)
  if (copyCmdTimer) clearTimeout(copyCmdTimer)
})
</script>

<template>
  <section ref="pageRef" class="cdl-page vp-raw" aria-label="下载澜音 Ceru Music">
    <!-- 背景呼吸极光光晕 -->
    <div class="cdl-ambient" aria-hidden="true">
      <div class="cdl-orb cdl-orb-a" />
      <div class="cdl-orb cdl-orb-b" />
    </div>

    <div class="cdl-container">
      <!-- 1. 核心视觉焦点：声波光环图标 + 标题 + 一键下载 -->
      <div class="cdl-hero">
        <div class="cdl-icon-wrap" @mousemove="onIconMove" @mouseleave="onIconLeave">
          <span class="cdl-wave-ring" aria-hidden="true" />
          <span class="cdl-wave-ring" aria-hidden="true" />
          <div ref="appIconRef" class="cdl-app-icon">
            <img src="/logo.svg" alt="澜音 Ceru Music" draggable="false" />
          </div>
        </div>

        <h1 class="cdl-headline">下载澜音</h1>
        <p class="cdl-tagline">播放本地曲库，连接自建音乐服务，享受纯粹好音乐</p>

        <div ref="stageInnerRef" class="cdl-stage-inner">
          <!-- 可下载状态（桌面端 + 已上线发布的 Android / iOS） -->
          <div v-if="!isPlatformPending(selectedPlatform) && selectedPackage" class="cdl-cta-stage">
            <div class="cdl-btn-group">
              <button
                ref="primaryBtnRef"
                type="button"
                class="cdl-primary-btn"
                @mousemove="onPrimaryBtnMove"
                @mouseleave="onPrimaryBtnLeave"
                @click="triggerDownload()"
              >
                <span class="cdl-btn-sheen" aria-hidden="true" />
                <ExternalLink v-if="selectedPackage.isExternalPage" :size="19" />
                <Download v-else :size="20" />
                <span>{{ selectedPackage.label }}</span>
              </button>

              <!-- 移动端支持电脑端一键弹出二维码，手机相机扫码即装 -->
              <button
                v-if="currentPlatformMeta.mobile"
                type="button"
                class="cdl-qr-btn"
                title="手机扫码下载"
                @click="openMobileQrModal"
              >
                <QrCode :size="18" />
                <span>扫码下载</span>
              </button>
            </div>

            <!-- 版本、更新日期、包体积与备用格式切换 -->
            <div class="cdl-meta-line">
              <span class="cdl-ver-text">{{ activeVersionTag }}</span>
              <template v-if="selectedPackage.asset.size > 0">
                <span class="cdl-dot">·</span>
                <span>{{ formatBytes(selectedPackage.asset.size) }}</span>
              </template>
              <template v-else-if="activeReleaseDateText">
                <span class="cdl-dot">·</span>
                <span>{{ activeReleaseDateText }} 更新</span>
              </template>
              <span class="cdl-dot">·</span>
              <span>{{ currentPlatformMeta.desc }}</span>

              <template v-for="alt in alternatePackages" :key="alt.id">
                <span class="cdl-dot">·</span>
                <button type="button" class="cdl-inline-link" @click="selectedPackageId = alt.id">
                  切换{{ alt.shortHint }}
                </button>
              </template>

              <template v-if="currentPlatformMeta.mobile && parsedMobileNoteBlocks.length">
                <span class="cdl-dot">·</span>
                <button
                  type="button"
                  class="cdl-inline-link"
                  @click="showMobileNotes = !showMobileNotes"
                >
                  {{ showMobileNotes ? '收起更新内容' : '更新内容' }}
                </button>
              </template>
            </div>

            <!-- 智能加速胶囊（当下载地址位于 GitHub 时展示） -->
            <div v-if="selectedPackageUsesGithubMirror" class="cdl-speed-bar">
              <button type="button" class="cdl-speed-pill" @click="showMirrorModal = true">
                <span
                  class="cdl-status-dot"
                  :class="isProbing && availableMirrorCount === 0 ? 'is-probing' : 'is-ready'"
                />
                <span v-if="isProbing && availableMirrorCount === 0">
                  正在智能匹配最快下载线路…
                </span>
                <span v-else>
                  已加速：{{ formatMirrorTitle(selectedMirrorUrl) }}
                  <template v-if="activeMirrorNode?.ms != null">
                    （{{ activeMirrorNode.ms }} ms）
                  </template>
                </span>
                <span class="cdl-speed-switch">切换线路</span>
              </button>
            </div>

            <!-- 移动端结构化更新内容卡片（已过滤空列表与空标题） -->
            <Transition name="cdl-fade">
              <div
                v-if="
                  currentPlatformMeta.mobile && showMobileNotes && parsedMobileNoteBlocks.length
                "
                class="cdl-mobile-notes"
              >
                <template v-for="(blk, idx) in parsedMobileNoteBlocks" :key="idx">
                  <div v-if="blk.type === 'heading'" class="cdl-note-title">{{ blk.text }}</div>
                  <div v-else-if="blk.type === 'bullet'" class="cdl-note-bullet">
                    <span class="cdl-note-dot" aria-hidden="true">•</span>
                    <span>{{ blk.text }}</span>
                  </div>
                  <div v-else class="cdl-note-para">{{ blk.text }}</div>
                </template>
              </div>
            </Transition>
          </div>

          <!-- 首次检测移动端版本中 -->
          <div
            v-else-if="currentPlatformMeta.mobile && isCurrentMobileChecking"
            class="cdl-pending-stage"
          >
            <div class="cdl-checking-pill">
              <RefreshCw :size="13" class="is-spin" />
              <span>正在获取最新 {{ currentPlatformMeta.label }} 版本…</span>
            </div>
          </div>

          <!-- 待定状态（仅当后端暂无生效版本时显示） -->
          <div v-else class="cdl-pending-stage">
            <div class="cdl-pending-pill">敬请期待 · 发布时间待定</div>
            <p class="cdl-pending-text">
              {{ currentPlatformMeta.label }} 移动端正在打磨中，暂未开放安装包下载。<br />
              推荐先在电脑上体验 Windows、macOS 或 Linux 桌面版。
            </p>
            <button
              type="button"
              class="cdl-secondary-btn"
              @click="
                selectedPlatform =
                  detectedOS === 'macos' || detectedOS === 'linux' ? detectedOS : 'windows'
              "
            >
              查看电脑桌面版
            </button>
          </div>
        </div>
      </div>

      <!-- 2. 全平台切换卡片（带 GSAP 丝滑滑动高亮指示器） -->
      <div ref="platformsGridRef" class="cdl-platforms" role="tablist" aria-label="选择系统平台">
        <div ref="gliderRef" class="cdl-plat-glider" aria-hidden="true" />

        <button
          v-for="plat in PLATFORMS"
          :key="plat.key"
          type="button"
          role="tab"
          :data-plat-key="plat.key"
          :aria-selected="selectedPlatform === plat.key"
          class="cdl-plat-card"
          :class="{
            'is-active': selectedPlatform === plat.key,
            'is-pending': isPlatformPending(plat.key)
          }"
          @click="selectedPlatform = plat.key"
        >
          <div class="cdl-plat-icon">
            <!-- Windows -->
            <svg
              v-if="plat.key === 'windows'"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                d="M3 5.45 10.9 4.3v7.12H3V5.45Zm8.85-1.28L21 2.85v8.57h-9.15V4.17ZM3 12.42h7.9v7.16L3 18.45v-6.03Zm8.85 0H21v8.73l-9.15-1.32v-7.41Z"
              />
            </svg>
            <!-- macOS -->
            <svg
              v-else-if="plat.key === 'macos'"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                d="M16.65 12.66c.02 2.2 1.93 2.93 1.95 2.94-.02.05-.3 1.05-1.01 2.08-.61.89-1.24 1.78-2.24 1.8-.98.02-1.29-.58-2.41-.58-1.12 0-1.47.56-2.39.6-.96.04-1.69-.96-2.31-1.85-1.25-1.81-2.21-5.11-.92-7.34.64-1.11 1.78-1.81 3.02-1.83.94-.02 1.83.63 2.41.63.58 0 1.66-.78 2.8-.67.48.02 1.82.19 2.68 1.45-.07.04-1.6.93-1.58 2.77Zm-1.84-5.4c.51-.62.85-1.48.76-2.34-.73.03-1.62.49-2.15 1.1-.47.54-.88 1.42-.77 2.26.82.06 1.65-.41 2.16-1.02Z"
              />
            </svg>
            <!-- Linux -->
            <svg
              v-else-if="plat.key === 'linux'"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.9"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <polyline points="4 17 10 11 4 5" />
              <line x1="12" y1="19" x2="20" y2="19" />
            </svg>
            <!-- Android -->
            <svg
              v-else-if="plat.key === 'android'"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                d="M17.6 9.48 19.44 6.3a.5.5 0 1 0-.87-.5l-1.87 3.24a10.4 10.4 0 0 0-9.4 0L5.43 5.8a.5.5 0 0 0-.87.5L6.4 9.48A9.83 9.83 0 0 0 2 17.5h20a9.83 9.83 0 0 0-4.4-8.02ZM7.5 14.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm9 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"
              />
            </svg>
            <!-- iOS -->
            <svg
              v-else
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.85"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="6" y="2.5" width="12" height="19" rx="2.6" />
              <line x1="10.5" y1="18.2" x2="13.5" y2="18.2" />
            </svg>
          </div>

          <span class="cdl-plat-name">{{ plat.label }}</span>
          <span
            v-if="hasDetectedDevice && detectedOS === plat.key && !isPlatformPending(plat.key)"
            class="cdl-plat-status is-current"
          >
            当前设备
          </span>
          <span v-else-if="getMobileVersionBadge(plat.key)" class="cdl-plat-status is-live">
            {{ getMobileVersionBadge(plat.key) }}
          </span>
          <span v-else-if="isPlatformPending(plat.key)" class="cdl-plat-status is-pending">
            {{
              (plat.key === 'android' && mobileReleases.checkingAndroid) ||
              (plat.key === 'ios' && mobileReleases.checkingIos)
                ? '检测中…'
                : '待定'
            }}
          </span>
          <span v-else class="cdl-plat-status">{{ plat.desc }}</span>
        </button>
      </div>

      <!-- 3. 底部极简辅助链接与按需展开的安装提示 -->
      <div class="cdl-footer">
        <div class="cdl-footer-links">
          <button type="button" class="cdl-footer-btn" @click="showFaq = !showFaq">
            <span>安装遇到系统安全拦截？</span>
            <ChevronDown :size="14" :class="{ 'is-open': showFaq }" />
          </button>
          <span class="cdl-dot">·</span>
          <a href="/guide/">使用入门指南</a>
          <span class="cdl-dot">·</span>
          <a href="/guide/updateLog">更新日志</a>
          <span class="cdl-dot">·</span>
          <a
            :href="`https://github.com/${releaseState.repo}/releases`"
            target="_blank"
            rel="noopener noreferrer"
          >
            历史版本
          </a>
        </div>

        <Transition name="cdl-fade">
          <div v-if="showFaq" class="cdl-faq-card">
            <div class="cdl-faq-item">
              <strong>Windows 提示「Windows 已保护你的电脑」</strong>
              <p>
                由于个人开源软件未购买商业签名证书，首次运行安装程序时可能触发提示。点击弹窗中的
                <b>更多信息 → 仍要运行</b> 即可正常安装（<a href="/guide/#window-安装">图文教程</a
                >）。
              </p>
            </div>
            <div class="cdl-faq-item">
              <strong>macOS 首次打开提示「澜音已损坏，无法打开」</strong>
              <p>将澜音拖入「应用程序」后，打开终端粘贴以下命令回车即可：</p>
              <div class="cdl-cmd-row">
                <code>sudo xattr -r -d com.apple.quarantine /Applications/澜音.app</code>
                <button type="button" class="cdl-copy-mini" @click="copyMacFixCommand">
                  <Check v-if="copiedCmd" :size="13" />
                  <Copy v-else :size="13" />
                  <span>{{ copiedCmd ? '已复制' : '复制' }}</span>
                </button>
              </div>
            </div>
          </div>
        </Transition>
      </div>
    </div>

    <!-- 手机扫码下载弹窗 -->
    <Teleport to="body">
      <Transition name="cdl-modal">
        <div v-if="showQrModal" class="cdl-modal-backdrop" @click.self="showQrModal = false">
          <div
            ref="qrDialogRef"
            class="cdl-qr-dialog"
            role="dialog"
            aria-modal="true"
            :aria-label="`扫码下载 ${currentPlatformMeta.label} 版`"
          >
            <button
              type="button"
              class="cdl-close-btn cdl-qr-close"
              aria-label="关闭"
              @click="showQrModal = false"
            >
              <X :size="17" />
            </button>
            <div class="cdl-qr-title">扫码获取 {{ currentPlatformMeta.label }} 版</div>
            <div class="cdl-qr-ver">{{ activeVersionTag }}</div>
            <div class="cdl-qr-frame">
              <img
                v-if="qrDataUrl"
                :src="qrDataUrl"
                :alt="`${currentPlatformMeta.label} 下载二维码`"
              />
            </div>
            <div class="cdl-qr-tip">使用手机相机或浏览器扫描上方二维码即可下载</div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 按需弹出的下载线路切换弹窗（与 PC 端一致，平时隐藏不打扰用户） -->
    <Teleport to="body">
      <Transition name="cdl-modal">
        <div
          v-if="showMirrorModal"
          class="cdl-modal-backdrop"
          @click.self="showMirrorModal = false"
        >
          <div
            ref="modalDialogRef"
            class="cdl-modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="选择下载加速线路"
          >
            <div class="cdl-modal-head">
              <div>
                <div class="cdl-modal-title">
                  <Zap :size="16" class="cdl-zap-icon" />
                  <span>选择下载线路</span>
                </div>
                <div class="cdl-modal-sub">
                  <span v-if="isProbing">正在测速节点…</span>
                  <span v-else>已自动选择当前延迟最低的可用线路</span>
                </div>
              </div>

              <div class="cdl-modal-actions">
                <button
                  type="button"
                  class="cdl-retest-btn"
                  :disabled="isProbing"
                  @click="runMirrorProbe()"
                >
                  <RefreshCw :size="13" :class="{ 'is-spin': isProbing }" />
                  <span>{{ isProbing ? '测速中' : '重新测速' }}</span>
                </button>
                <button
                  type="button"
                  class="cdl-close-btn"
                  aria-label="关闭"
                  @click="showMirrorModal = false"
                >
                  <X :size="17" />
                </button>
              </div>
            </div>

            <div class="cdl-mirror-list">
              <button
                v-for="item in sortedMirrors"
                :key="item.url || 'direct'"
                type="button"
                class="cdl-mirror-row"
                :class="{
                  'is-selected': selectedMirrorUrl === item.url,
                  'is-timeout': item.status === 'timeout'
                }"
                @click="chooseMirrorFromModal(item.url)"
              >
                <div class="cdl-mirror-left">
                  <div class="cdl-mirror-icon" :class="{ 'is-direct': item.url === '' }">
                    <Globe v-if="item.url === ''" :size="15" />
                    <HardDriveDownload v-else :size="15" />
                  </div>
                  <div class="cdl-mirror-texts">
                    <div class="cdl-mirror-title-line">
                      <span class="cdl-mirror-host">{{ formatMirrorTitle(item.url) }}</span>
                      <span
                        v-if="item.ms != null && item.url === fastestMirrorUrl"
                        class="cdl-badge-fast"
                      >
                        最快
                      </span>
                      <span v-else-if="item.url === ''" class="cdl-badge-origin">官方</span>
                    </div>
                  </div>
                </div>

                <span class="cdl-latency" :class="`tier-${latencyTier(item)}`">
                  <WifiOff v-if="item.status === 'timeout'" :size="12" />
                  <Wifi v-else :size="12" />
                  <span>{{ latencyLabel(item) }}</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 轻量提示 -->
    <Transition name="cdl-fade">
      <div v-if="downloadToast" class="cdl-toast" role="status" aria-live="polite">
        {{ downloadToast }}
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.cdl-page {
  --cdl-brand: var(--vp-c-brand-1, #14a5c2);
  --cdl-brand-soft: color-mix(in srgb, var(--cdl-brand) 11%, transparent);
  --cdl-bg: var(--vp-c-bg, #ffffff);
  --cdl-card: var(--vp-c-bg-soft, #f6f8fa);
  --cdl-border: var(--vp-c-divider, rgba(60, 60, 67, 0.12));
  --cdl-text-1: var(--vp-c-text-1, #1d1d1f);
  --cdl-text-2: var(--vp-c-text-2, #6e6e73);
  --cdl-text-3: var(--vp-c-text-3, #86868b);

  position: relative;
  overflow: hidden;
  min-height: calc(100vh - 128px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 56px 24px 72px;
  box-sizing: border-box;
  font-family:
    'HarmonyOS_Sans_SC',
    var(--vp-font-family-base, -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif);
  color: var(--cdl-text-1);
}

/* Ambient Drifting Aurora Orbs */
.cdl-ambient {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.cdl-orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(58px);
  will-change: transform;
}

.cdl-orb-a {
  top: -70px;
  left: calc(50% - 260px);
  width: 380px;
  height: 290px;
  background: color-mix(in srgb, var(--cdl-brand) 18%, transparent);
}

.cdl-orb-b {
  top: -30px;
  left: calc(50% - 60px);
  width: 340px;
  height: 260px;
  background: color-mix(in srgb, #7cefc7 14%, transparent);
}

:global(html.dark) .cdl-orb-a {
  background: color-mix(in srgb, var(--cdl-brand) 22%, transparent);
}

:global(html.dark) .cdl-orb-b {
  background: color-mix(in srgb, #5eead4 14%, transparent);
}

.cdl-container {
  position: relative;
  width: 100%;
  max-width: 740px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* Hero Focal Stage */
.cdl-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  width: 100%;
}

.cdl-icon-wrap {
  position: relative;
  width: 84px;
  height: 84px;
  display: grid;
  place-items: center;
  margin-bottom: 24px;
  cursor: pointer;
}

.cdl-wave-ring {
  position: absolute;
  inset: 2px;
  border-radius: 25px;
  border: 1.5px solid color-mix(in srgb, var(--cdl-brand) 36%, transparent);
  pointer-events: none;
  opacity: 0;
  will-change: transform, opacity;
}

.cdl-app-icon {
  position: relative;
  width: 78px;
  height: 78px;
  border-radius: 23px;
  padding: 13px;
  box-sizing: border-box;
  background: var(--cdl-bg);
  border: 1px solid var(--cdl-border);
  box-shadow:
    0 18px 40px -12px rgba(20, 165, 194, 0.25),
    0 4px 12px rgba(0, 0, 0, 0.05);
  will-change: transform;
}

:global(html.dark) .cdl-app-icon {
  background: color-mix(in srgb, var(--vp-c-bg-soft) 90%, #ffffff);
  box-shadow:
    0 20px 44px -12px rgba(20, 165, 194, 0.34),
    0 4px 14px rgba(0, 0, 0, 0.42);
}

.cdl-app-icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.cdl-headline {
  margin: 0;
  font-size: 40px;
  line-height: 1.18;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--cdl-text-1);
}

.cdl-tagline {
  margin: 12px 0 32px;
  font-size: 16px;
  line-height: 1.6;
  color: var(--cdl-text-2);
  max-width: 460px;
}

.cdl-stage-inner {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 132px;
}

/* Primary Download CTA */
.cdl-cta-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
}

.cdl-btn-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.cdl-primary-btn {
  position: relative;
  overflow: hidden;
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 56px;
  padding: 0 40px;
  border-radius: 999px;
  border: none;
  background: linear-gradient(135deg, #129fb9 0%, #26c5da 55%, #47d7c8 100%);
  color: #ffffff;
  font-family: inherit;
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  cursor: pointer;
  box-shadow: 0 14px 32px -8px rgba(20, 165, 194, 0.5);
  will-change: transform;
  transition:
    box-shadow 0.22s ease,
    filter 0.18s ease;
}

.cdl-primary-btn:hover {
  filter: brightness(1.04);
  box-shadow: 0 18px 38px -8px rgba(20, 165, 194, 0.6);
}

.cdl-primary-btn:active {
  transform: scale(0.975) !important;
}

.cdl-qr-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 56px;
  padding: 0 22px;
  border-radius: 999px;
  border: 1.5px solid var(--cdl-border);
  background: color-mix(in srgb, var(--cdl-card) 80%, var(--cdl-bg));
  color: var(--cdl-text-1);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    color 0.18s ease,
    transform 0.18s ease;
}

.cdl-qr-btn:hover {
  transform: translateY(-1px);
  border-color: var(--cdl-brand);
  color: var(--cdl-brand);
}

.cdl-btn-sheen {
  position: absolute;
  top: 0;
  left: -100%;
  width: 65%;
  height: 100%;
  background: linear-gradient(
    105deg,
    transparent 20%,
    rgba(255, 255, 255, 0.28) 50%,
    transparent 80%
  );
  transform: skewX(-18deg);
  transition: left 0.65s cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.cdl-primary-btn:hover .cdl-btn-sheen {
  left: 145%;
}

.cdl-meta-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 7px;
  margin-top: 15px;
  font-size: 13px;
  color: var(--cdl-text-3);
  font-variant-numeric: tabular-nums;
}

.cdl-ver-text {
  color: var(--cdl-text-2);
  font-weight: 600;
}

.cdl-dot {
  opacity: 0.55;
}

.cdl-inline-link {
  appearance: none;
  padding: 0;
  border: none;
  background: none;
  color: var(--cdl-brand);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.cdl-inline-link:hover {
  text-decoration: underline;
}

/* Subtle Acceleration Status Pill */
.cdl-speed-bar {
  margin-top: 15px;
}

.cdl-speed-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 15px;
  border-radius: 999px;
  border: 1px solid var(--cdl-border);
  background: color-mix(in srgb, var(--cdl-card) 82%, var(--cdl-bg));
  backdrop-filter: blur(8px);
  color: var(--cdl-text-2);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    transform 0.16s ease;
}

.cdl-speed-pill:hover {
  transform: translateY(-1px);
  border-color: color-mix(in srgb, var(--cdl-brand) 45%, var(--cdl-border));
}

.cdl-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.cdl-status-dot.is-ready {
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
}

.cdl-status-dot.is-probing {
  background: var(--cdl-brand);
  animation: cdlPulse 1.1s ease-in-out infinite;
}

.cdl-speed-switch {
  color: var(--cdl-brand);
  font-weight: 600;
  margin-left: 2px;
}

.cdl-mobile-notes {
  margin-top: 14px;
  max-width: 440px;
  width: 100%;
  padding: 14px 18px;
  border-radius: 16px;
  background: var(--cdl-card);
  border: 1px solid var(--cdl-border);
  font-size: 13px;
  line-height: 1.65;
  color: var(--cdl-text-2);
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 5px;
  box-sizing: border-box;
}

.cdl-note-title {
  font-weight: 700;
  color: var(--cdl-text-1);
  margin-top: 2px;
}

.cdl-note-bullet {
  display: flex;
  align-items: flex-start;
  gap: 7px;
}

.cdl-note-dot {
  color: var(--cdl-brand);
  font-weight: 700;
}

/* Pending / Checking State */
.cdl-pending-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 6px 0 4px;
}

.cdl-checking-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 18px;
  border-radius: 999px;
  font-size: 13.5px;
  color: var(--cdl-text-2);
  background: var(--cdl-card);
  border: 1px solid var(--cdl-border);
}

.cdl-pending-pill {
  display: inline-flex;
  align-items: center;
  padding: 5px 14px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: #d97706;
  background: rgba(245, 158, 11, 0.13);
}

:global(html.dark) .cdl-pending-pill {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.15);
}

.cdl-pending-text {
  margin: 14px 0 20px;
  font-size: 14.5px;
  line-height: 1.75;
  color: var(--cdl-text-2);
}

.cdl-secondary-btn {
  appearance: none;
  height: 42px;
  padding: 0 22px;
  border-radius: 999px;
  border: 1px solid var(--cdl-border);
  background: var(--cdl-card);
  color: var(--cdl-text-1);
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.cdl-secondary-btn:hover {
  transform: translateY(-1px);
  border-color: var(--cdl-brand);
  color: var(--cdl-brand);
}

/* 5-Platform Clean Selector Cards with GSAP Sliding Glider */
.cdl-platforms {
  position: relative;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  margin-top: 44px;
}

.cdl-plat-glider {
  position: absolute;
  top: 0;
  left: 0;
  border-radius: 18px;
  border: 1.5px solid var(--cdl-brand);
  background: color-mix(in srgb, var(--cdl-brand) 8%, var(--cdl-bg));
  box-shadow: 0 12px 26px -14px rgba(20, 165, 194, 0.34);
  pointer-events: none;
  opacity: 0;
  z-index: 0;
  box-sizing: border-box;
  will-change: transform, width, height;
}

.cdl-plat-card {
  position: relative;
  z-index: 1;
  appearance: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 18px 10px 16px;
  border-radius: 18px;
  border: 1.5px solid var(--cdl-border);
  background: color-mix(in srgb, var(--cdl-card) 52%, transparent);
  color: var(--cdl-text-1);
  font-family: inherit;
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease;
}

.cdl-plat-card:hover:not(.is-active) {
  border-color: color-mix(in srgb, var(--cdl-brand) 36%, var(--cdl-border));
  background: color-mix(in srgb, var(--cdl-card) 85%, var(--cdl-bg));
}

.cdl-plat-card.is-active {
  border-color: transparent;
  background: transparent;
}

.cdl-plat-icon {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  color: var(--cdl-text-2);
  margin-bottom: 2px;
  transition: color 0.18s ease;
}

.cdl-plat-icon svg {
  width: 24px;
  height: 24px;
}

.cdl-plat-card.is-active .cdl-plat-icon {
  color: var(--cdl-brand);
}

.cdl-plat-name {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--cdl-text-1);
}

.cdl-plat-status {
  font-size: 11.5px;
  color: var(--cdl-text-3);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.cdl-plat-status.is-current,
.cdl-plat-status.is-live {
  color: var(--cdl-brand);
  font-weight: 600;
}

.cdl-plat-status.is-pending {
  color: var(--cdl-text-3);
}

/* Minimal Footer & Collapsible FAQ */
.cdl-footer {
  width: 100%;
  margin-top: 38px;
  padding-top: 22px;
  border-top: 1px solid var(--cdl-border);
  display: flex;
  flex-direction: column;
  align-items: center;
}

.cdl-footer-links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 13px;
  color: var(--cdl-text-3);
}

.cdl-footer-links a {
  color: var(--cdl-text-2);
  text-decoration: none;
  transition: color 0.15s ease;
}

.cdl-footer-links a:hover {
  color: var(--cdl-brand);
}

.cdl-footer-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: none;
  color: var(--cdl-text-2);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: color 0.15s ease;
}

.cdl-footer-btn:hover {
  color: var(--cdl-brand);
}

.cdl-footer-btn :deep(svg) {
  transition: transform 0.2s ease;
}

.cdl-footer-btn :deep(svg.is-open) {
  transform: rotate(180deg);
}

.cdl-faq-card {
  width: 100%;
  margin-top: 18px;
  padding: 18px 20px;
  border-radius: 16px;
  background: var(--cdl-card);
  border: 1px solid var(--cdl-border);
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-sizing: border-box;
}

.cdl-faq-item strong {
  display: block;
  font-size: 13.5px;
  color: var(--cdl-text-1);
  margin-bottom: 4px;
}

.cdl-faq-item p {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--cdl-text-2);
}

.cdl-faq-item a {
  color: var(--cdl-brand);
  text-decoration: none;
}

.cdl-cmd-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--cdl-bg);
  border: 1px solid var(--cdl-border);
}

.cdl-cmd-row code {
  font-family: 'CascadiaCode', var(--vp-font-family-mono, monospace);
  font-size: 12px;
  color: var(--cdl-text-1);
  overflow-x: auto;
  white-space: nowrap;
}

.cdl-copy-mini {
  appearance: none;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid var(--cdl-border);
  background: var(--cdl-card);
  color: var(--cdl-text-1);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.cdl-copy-mini:hover {
  border-color: var(--cdl-brand);
  color: var(--cdl-brand);
}

/* Modals (QR Code & Mirror Speed-Test) */
.cdl-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  font-family:
    'HarmonyOS_Sans_SC',
    var(--vp-font-family-base, -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif);
}

.cdl-qr-dialog {
  position: relative;
  width: 100%;
  max-width: 320px;
  border-radius: 24px;
  padding: 26px 24px 24px;
  background: var(--vp-c-bg, #ffffff);
  border: 1px solid var(--vp-c-divider, rgba(60, 60, 67, 0.14));
  box-shadow: 0 24px 56px -12px rgba(0, 0, 0, 0.28);
  color: var(--vp-c-text-1, #1d1d1f);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  will-change: transform, opacity;
}

.cdl-qr-close {
  position: absolute;
  top: 14px;
  right: 14px;
}

.cdl-qr-title {
  font-size: 17px;
  font-weight: 700;
}

.cdl-qr-ver {
  margin-top: 3px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--vp-c-brand-1, #14a5c2);
}

.cdl-qr-frame {
  margin: 18px 0 14px;
  padding: 12px;
  border-radius: 18px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 8px 22px -10px rgba(0, 0, 0, 0.14);
}

.cdl-qr-frame img {
  display: block;
  width: 188px;
  height: 188px;
  border-radius: 8px;
}

.cdl-qr-tip {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2, #6e6e73);
}

.cdl-modal-dialog {
  width: 100%;
  max-width: 430px;
  border-radius: 22px;
  padding: 20px;
  background: var(--vp-c-bg, #ffffff);
  border: 1px solid var(--vp-c-divider, rgba(60, 60, 67, 0.14));
  box-shadow: 0 24px 56px -12px rgba(0, 0, 0, 0.28);
  color: var(--vp-c-text-1, #1d1d1f);
  will-change: transform, opacity;
}

.cdl-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.cdl-modal-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 16px;
  font-weight: 700;
}

.cdl-zap-icon {
  color: var(--vp-c-brand-1, #14a5c2);
}

.cdl-modal-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--vp-c-text-2, #6e6e73);
}

.cdl-modal-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cdl-retest-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--vp-c-divider, rgba(60, 60, 67, 0.14));
  background: var(--vp-c-bg-soft, #f6f8fa);
  color: var(--vp-c-text-2, #6e6e73);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.cdl-retest-btn:hover:not(:disabled) {
  border-color: var(--vp-c-brand-1, #14a5c2);
  color: var(--vp-c-brand-1, #14a5c2);
}

.cdl-retest-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.cdl-close-btn {
  appearance: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: none;
  background: var(--vp-c-bg-soft, #f6f8fa);
  color: var(--vp-c-text-2, #6e6e73);
  display: grid;
  place-items: center;
  cursor: pointer;
}

.cdl-close-btn:hover {
  color: var(--vp-c-text-1, #1d1d1f);
}

.cdl-mirror-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 310px;
  overflow-y: auto;
  padding-right: 2px;
  scrollbar-width: thin;
}

.cdl-mirror-row {
  appearance: none;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 13px;
  border: 1.5px solid var(--vp-c-divider, rgba(60, 60, 67, 0.12));
  background: var(--vp-c-bg-soft, #f6f8fa);
  color: var(--vp-c-text-1, #1d1d1f);
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease;
}

.cdl-mirror-row:hover {
  border-color: color-mix(in srgb, var(--vp-c-brand-1, #14a5c2) 45%, transparent);
}

.cdl-mirror-row.is-selected {
  border-color: var(--vp-c-brand-1, #14a5c2);
  background: color-mix(in srgb, var(--vp-c-brand-1, #14a5c2) 10%, var(--vp-c-bg, #ffffff));
}

.cdl-mirror-row.is-timeout {
  opacity: 0.55;
}

.cdl-mirror-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.cdl-mirror-icon {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--vp-c-text-2, #6e6e73);
  background: color-mix(in srgb, var(--vp-c-text-1, #000) 6%, transparent);
}

.cdl-mirror-icon.is-direct {
  color: var(--vp-c-brand-1, #14a5c2);
  background: color-mix(in srgb, var(--vp-c-brand-1, #14a5c2) 12%, transparent);
}

.cdl-mirror-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cdl-mirror-host {
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cdl-badge-fast {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  color: #16a34a;
  background: rgba(34, 197, 94, 0.14);
}

:global(html.dark) .cdl-badge-fast {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.16);
}

.cdl-badge-origin {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--vp-c-text-2, #6e6e73);
  background: color-mix(in srgb, var(--vp-c-text-1, #000) 8%, transparent);
}

.cdl-latency {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.cdl-latency.tier-fast {
  color: #16a34a;
  background: rgba(34, 197, 94, 0.13);
}

.cdl-latency.tier-good {
  color: #d97706;
  background: rgba(245, 158, 11, 0.14);
}

.cdl-latency.tier-slow {
  color: #ea580c;
  background: rgba(234, 88, 12, 0.14);
}

.cdl-latency.tier-probing,
.cdl-latency.tier-timeout {
  color: var(--vp-c-text-3, #86868b);
  background: color-mix(in srgb, var(--vp-c-text-1, #000) 6%, transparent);
  font-weight: 500;
}

:global(html.dark) .cdl-latency.tier-fast {
  color: #4ade80;
}

:global(html.dark) .cdl-latency.tier-good {
  color: #fbbf24;
}

:global(html.dark) .cdl-latency.tier-slow {
  color: #fbbf24;
}

/* Toast */
.cdl-toast {
  position: fixed;
  bottom: 28px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 140;
  padding: 10px 20px;
  border-radius: 999px;
  background: var(--cdl-text-1);
  color: var(--cdl-bg);
  font-size: 13.5px;
  font-weight: 600;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.2);
  white-space: nowrap;
}

.is-spin {
  animation: cdlSpin 0.9s linear infinite;
}

.cdl-fade-enter-active,
.cdl-fade-leave-active,
.cdl-modal-enter-active,
.cdl-modal-leave-active {
  transition: opacity 0.18s ease;
}

.cdl-fade-enter-from,
.cdl-fade-leave-to,
.cdl-modal-enter-from,
.cdl-modal-leave-to {
  opacity: 0;
}

@keyframes cdlSpin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes cdlPulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.4;
  }
}

@media (max-width: 680px) {
  .cdl-page {
    padding: 36px 18px 56px;
    min-height: auto;
  }

  .cdl-headline {
    font-size: 32px;
  }

  .cdl-tagline {
    font-size: 14.5px;
    margin-bottom: 24px;
  }

  .cdl-btn-group {
    width: 100%;
    flex-direction: column;
  }

  .cdl-primary-btn,
  .cdl-qr-btn {
    width: 100%;
    max-width: 320px;
    height: 52px;
    font-size: 15.5px;
  }

  .cdl-platforms {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-top: 34px;
  }
}
</style>
