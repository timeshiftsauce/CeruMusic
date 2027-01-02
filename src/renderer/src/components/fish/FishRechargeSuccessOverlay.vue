<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { gsap } from 'gsap'
import {
  MILLI_PER_FISH,
  coinStackCountForMilli,
  formatFishAmount
} from '@common/fish/types'
import { useFishWalletStore } from '@renderer/store/FishWallet'
import coinFaceUrl from '@renderer/assets/fish/fish_coin_face.svg'
import StackedFishCoins from './StackedFishCoins.vue'

interface ConfettiSpec {
  angle: number
  speed: number
  size: number
  aspect: number
  gravity: number
  drag: number
  spin: number
  phase: number
  color: string
  shape: number
  fadeStart: number
  fadeDur: number
}

interface CoinFlightSpec {
  vx: number
  vy: number
  gravity: number
  drag: number
  spin: number
  flip: number
  phase: number
  scale: number
  fadeStart: number
  fadeDur: number
}

const fishWallet = useFishWalletStore()
const event = computed(() => fishWallet.celebrationEvent)

const overlayRef = ref<HTMLElement | null>(null)
const backdropRef = ref<HTMLElement | null>(null)
const backCanvasRef = ref<HTMLCanvasElement | null>(null)
const frontCanvasRef = ref<HTMLCanvasElement | null>(null)
const cardRef = ref<HTMLElement | null>(null)
const emblemRef = ref<HTMLElement | null>(null)
const copyRef = ref<HTMLElement | null>(null)
const ctaRef = ref<HTMLElement | null>(null)

const displayBalanceMilli = ref(0)
const canDismissBackdrop = ref(false)
let rafId: number | null = null
let guardTimer: number | null = null
let timeline: gsap.core.Timeline | null = null
let coinImg: HTMLImageElement | null = null
let animStartTs = 0
let reducedMotion = false
let confettiSpecs: ConfettiSpec[] = []
let coinSpecs: CoinFlightSpec[] = []

const stackCount = computed(() =>
  event.value ? coinStackCountForMilli(event.value.addedMilli) : 1
)
const addedLabel = computed(() => {
  if (!event.value) return '0'
  const decimals = event.value.addedMilli % MILLI_PER_FISH === 0 ? 0 : 2
  return formatFishAmount(event.value.addedMilli, decimals)
})
const subtitleText = computed(() => {
  const title = event.value?.packageTitle?.trim()
  return title ? `${title} · 即刻生效` : '已入账至你的澜音账号 · 即刻生效'
})

function buildConfetti(seed: number): ConfettiSpec[] {
  let s = seed >>> 0
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
  const palette = ['#FA8E73', '#FFCA5C', '#FFD599', '#34D399', '#38BDF8', '#FFF3DC']
  return Array.from({ length: 36 }, (_, i) => ({
    angle: (i / 36) * Math.PI * 2 + (rng() - 0.5) * 0.25,
    speed: 240 + rng() * 340,
    size: 7 + rng() * 5.5,
    aspect: 1.5 + rng() * 1.1,
    gravity: 480 + rng() * 220,
    drag: 1.9 + rng() * 0.85,
    spin: (rng() > 0.5 ? 1 : -1) * (4 + rng() * 6),
    phase: rng() * Math.PI * 2,
    color: palette[i % palette.length],
    shape: i % 4,
    fadeStart: 0.72 + rng() * 0.35,
    fadeDur: 0.45 + rng() * 0.18
  }))
}

function buildCoinFlights(addedMilli: number, seed: number): CoinFlightSpec[] {
  const fish = addedMilli / MILLI_PER_FISH
  const count = fish >= 100 ? 10 : fish >= 30 ? 8 : 6
  let s = seed >>> 0
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
  return Array.from({ length: count }, (_, i) => {
    const ratio = (i / (count - 1)) * 2 - 1
    return {
      vx: ratio * 280 + (rng() - 0.5) * 44,
      vy: -(250 + (1 - Math.abs(ratio) * 0.35) * 180 + rng() * 65),
      gravity: 670 + rng() * 150,
      drag: 1.05 + rng() * 0.35,
      spin: (ratio >= 0 ? 1 : -1) * (2.6 + rng() * 3),
      flip: (rng() > 0.5 ? 1 : -1) * (5.2 + rng() * 4.5),
      phase: rng() * Math.PI,
      scale: 0.88 + rng() * 0.4,
      fadeStart: 0.85 + rng() * 0.25,
      fadeDur: 0.42
    }
  })
}

function ensureCoinImage(): void {
  if (coinImg) return
  const img = new Image()
  img.src = coinFaceUrl
  coinImg = img
}

function resizeCanvas(canvas: HTMLCanvasElement): { w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = window.innerWidth
  const h = window.innerHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const ctx = canvas.getContext('2d')
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { w, h }
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return 1 - Math.pow(1 - c, 3)
}

function drawFrame(nowTs: number): void {
  const backCanvas = backCanvasRef.value
  const frontCanvas = frontCanvasRef.value
  if (!backCanvas || !frontCanvas) return

  const elapsedMs = Math.max(0, nowTs - animStartTs)
  const burstMs = Math.min(1800, elapsedMs)
  const rayMs = Math.min(3600, elapsedMs)

  const { w, h } = resizeCanvas(backCanvas)
  resizeCanvas(frontCanvas)
  const bCtx = backCanvas.getContext('2d')
  const fCtx = frontCanvas.getContext('2d')
  if (!bCtx || !fCtx) return

  bCtx.clearRect(0, 0, w, h)
  fCtx.clearRect(0, 0, w, h)

  const isDark =
    document.documentElement.getAttribute('theme-mode') === 'dark' ||
    document.documentElement.classList.contains('dark')
  const cx = w / 2
  const cy = h * 0.37
  const maxR = Math.max(w, h) * 0.62

  // 1. 12 道暖金旋转光芒（有限 3600ms 生命周期）
  if (burstMs >= 100 || reducedMotion) {
    const enter = reducedMotion ? 0.55 : easeOutCubic((burstMs - 100) / 260)
    const fadeOut = reducedMotion ? 0.25 : 1 - Math.max(0, (rayMs - 1900) / 1700)
    const alpha = (isDark ? 0.22 : 0.28) * enter * fadeOut
    if (alpha > 0.005) {
      const rot = reducedMotion ? 0 : easeOutCubic(rayMs / 3600) * Math.PI * 0.52
      bCtx.save()
      bCtx.translate(cx, cy)
      bCtx.rotate(rot)
      const rayR = maxR * (0.35 + 0.65 * enter)
      const grad = bCtx.createRadialGradient(0, 0, 0, 0, 0, rayR)
      grad.addColorStop(0, `rgba(255, 209, 102, ${alpha})`)
      grad.addColorStop(0.48, `rgba(250, 142, 115, ${alpha * 0.42})`)
      grad.addColorStop(1, 'rgba(250, 142, 115, 0)')
      bCtx.fillStyle = grad
      const rayCount = 12
      const step = (Math.PI * 2) / rayCount
      const spread = step * 0.22
      for (let i = 0; i < rayCount; i++) {
        const a = i * step
        bCtx.beginPath()
        bCtx.moveTo(0, 0)
        bCtx.lineTo(Math.cos(a - spread) * rayR, Math.sin(a - spread) * rayR)
        bCtx.lineTo(Math.cos(a + spread) * rayR, Math.sin(a + spread) * rayR)
        bCtx.closePath()
        bCtx.fill()
      }
      bCtx.restore()
    }
  }

  if (!reducedMotion) {
    // 2. 双圈扩散冲击波
    const rings = [
      { start: 150, dur: 520, maxR: 260, width: 4.5, rgb: '255, 202, 92' },
      { start: 230, dur: 560, maxR: 320, width: 3, rgb: '250, 142, 115' }
    ]
    for (const r of rings) {
      if (burstMs >= r.start && burstMs <= r.start + r.dur) {
        const t = easeOutCubic((burstMs - r.start) / r.dur)
        const rad = 28 + r.maxR * t
        const a = (1 - t) * (isDark ? 0.72 : 0.78)
        bCtx.beginPath()
        bCtx.arc(cx, cy, rad, 0, Math.PI * 2)
        bCtx.strokeStyle = `rgba(${r.rgb}, ${a})`
        bCtx.lineWidth = r.width * (1 - t * 0.65)
        bCtx.stroke()
      }
    }

    // 3. 前景礼花与四角星（破框绽放并避开中央文案区）
    if (burstMs >= 150 && burstMs <= 1780) {
      const tSec = (burstMs - 150) / 1000
      const burstOriginY = h * 0.28
      for (const p of confettiSpecs) {
        const alpha = Math.max(0, Math.min(1, 1 - (tSec - p.fadeStart) / p.fadeDur))
        if (alpha <= 0.01) continue
        const drag = Math.exp(-p.drag * tSec)
        const x = cx + Math.cos(p.angle) * (p.speed * 1.24) * tSec * drag
        const y =
          burstOriginY +
          Math.sin(p.angle) * (p.speed * 1.1) * tSec * drag -
          52 * tSec * drag +
          0.5 * p.gravity * tSec * tSec
        if (Math.abs(x - cx) < 178 && y > h * 0.4 && y < h * 0.72) continue

        fCtx.save()
        fCtx.globalAlpha = alpha
        fCtx.translate(x, y)
        fCtx.rotate(p.phase + p.spin * tSec)
        fCtx.fillStyle = p.color

        if (p.shape === 0) {
          const rw = p.size * p.aspect
          const rh = p.size * 0.56
          fCtx.beginPath()
          fCtx.roundRect(-rw / 2, -rh / 2, rw, rh, p.size)
          fCtx.fill()
        } else if (p.shape === 1) {
          const s = p.size * 0.68
          fCtx.beginPath()
          fCtx.moveTo(0, -s)
          fCtx.lineTo(s * 0.72, 0)
          fCtx.lineTo(0, s)
          fCtx.lineTo(-s * 0.72, 0)
          fCtx.closePath()
          fCtx.fill()
        } else if (p.shape === 2) {
          fCtx.beginPath()
          fCtx.arc(0, 0, p.size * 0.46, 0, Math.PI * 2)
          fCtx.fill()
        } else {
          const outer = p.size * 0.92
          const inner = outer * 0.32
          fCtx.beginPath()
          for (let k = 0; k < 8; k++) {
            const a = k * (Math.PI / 4)
            const rad = k % 2 === 0 ? outer : inner
            const px = Math.cos(a) * rad
            const py = Math.sin(a) * rad
            if (k === 0) fCtx.moveTo(px, py)
            else fCtx.lineTo(px, py)
          }
          fCtx.closePath()
          fCtx.fill()
        }
        fCtx.restore()
      }

      // 4. 3D 翻滚飞出的小鱼干金币喷泉
      if (coinImg?.complete) {
        const coinOriginY = h * 0.27
        for (const c of coinSpecs) {
          const alpha = Math.max(0, Math.min(1, 1 - (tSec - c.fadeStart) / c.fadeDur))
          if (alpha <= 0.01) continue
          const drag = Math.exp(-c.drag * tSec)
          const dx = c.vx * tSec * drag
          const dy = c.vy * tSec * drag + 0.5 * c.gravity * tSec * tSec
          const scaleX = c.scale * Math.max(0.18, Math.abs(Math.cos(c.flip * tSec + c.phase)))
          const scaleY = c.scale * (0.58 + 0.42 * easeOutCubic(tSec / 0.12))
          const sz = 28

          fCtx.save()
          fCtx.globalAlpha = alpha
          fCtx.translate(cx + dx, coinOriginY + dy)
          fCtx.rotate(c.spin * tSec)
          fCtx.scale(scaleX, scaleY)
          fCtx.drawImage(coinImg, -sz / 2, -sz / 2, sz, sz)
          fCtx.restore()
        }
      }
    }
  }

  if (!reducedMotion && elapsedMs < 3650 && event.value) {
    rafId = requestAnimationFrame(drawFrame)
  } else {
    rafId = null
  }
}

function stopAnimations(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  if (guardTimer !== null) {
    window.clearTimeout(guardTimer)
    guardTimer = null
  }
  timeline?.kill()
  timeline = null
}

function handleDismiss(): void {
  if (!event.value) return
  if (reducedMotion || !overlayRef.value) {
    stopAnimations()
    fishWallet.dismissCelebration()
    return
  }
  timeline?.kill()
  const out = gsap.timeline({
    onComplete: () => {
      stopAnimations()
      fishWallet.dismissCelebration()
    }
  })
  if (cardRef.value) {
    out.to(cardRef.value, { scale: 0.92, duration: 0.18, ease: 'power2.in' }, 0)
  }
  out.to(overlayRef.value, { opacity: 0, duration: 0.18, ease: 'power2.in' }, 0)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && event.value) {
    handleDismiss()
  }
}

watch(event, async (ev) => {
  stopAnimations()
  if (!ev) {
    window.removeEventListener('keydown', onKeydown)
    return
  }
  ensureCoinImage()
  window.addEventListener('keydown', onKeydown)
  reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  canDismissBackdrop.value = reducedMotion
  confettiSpecs = buildConfetti(20270102)
  coinSpecs = buildCoinFlights(ev.addedMilli, 7749)

  const prevBal = Math.max(0, ev.newBalanceMilli - ev.addedMilli)
  displayBalanceMilli.value = reducedMotion ? ev.newBalanceMilli : prevBal

  await nextTick()
  if (overlayRef.value) {
    gsap.set(overlayRef.value, { opacity: 1 })
  }
  if (cardRef.value) {
    gsap.set(cardRef.value, { opacity: 1, scale: 1, y: 0 })
  }
  animStartTs = performance.now()
  drawFrame(animStartTs)

  if (reducedMotion) return

  guardTimer = window.setTimeout(() => {
    canDismissBackdrop.value = true
  }, 500)

  const counterObj = { val: prevBal }
  timeline = gsap.timeline()
  if (backdropRef.value) {
    timeline.fromTo(
      backdropRef.value,
      { opacity: 0 },
      { opacity: 1, duration: 0.22, ease: 'power2.out' },
      0
    )
  }
  if (cardRef.value) {
    timeline.fromTo(
      cardRef.value,
      { scale: 0.72, y: 26, opacity: 0 },
      { scale: 1, y: 0, opacity: 1, duration: 0.36, ease: 'back.out(1.45)' },
      0.04
    )
  }
  if (emblemRef.value) {
    timeline
      .fromTo(
        emblemRef.value,
        { scale: 0.22, rotation: -8 },
        { scale: 1.18, rotation: 4, duration: 0.16, ease: 'power3.out' },
        0.1
      )
      .to(emblemRef.value, { scale: 0.94, rotation: -2, duration: 0.09, ease: 'power1.inOut' })
      .to(emblemRef.value, { scale: 1, rotation: 0, duration: 0.14, ease: 'power2.out' })
  }
  if (copyRef.value) {
    timeline.fromTo(
      copyRef.value,
      { opacity: 0, y: 12 },
      { opacity: 1, y: 0, duration: 0.28, ease: 'power3.out' },
      0.18
    )
  }
  timeline.to(
    counterObj,
    {
      val: ev.newBalanceMilli,
      duration: 0.75,
      ease: 'expo.out',
      onUpdate: () => {
        displayBalanceMilli.value = Math.round(counterObj.val)
      }
    },
    0.24
  )
  if (ctaRef.value) {
    timeline.fromTo(
      ctaRef.value,
      { scale: 0.92, opacity: 0 },
      { scale: 1, opacity: 1, duration: 0.26, ease: 'back.out(1.3)' },
      0.3
    )
  }
})

onBeforeUnmount(() => {
  stopAnimations()
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div v-if="event" ref="overlayRef" class="fish-celeb-root" role="dialog" aria-modal="true">
      <div
        ref="backdropRef"
        class="fish-celeb-backdrop"
        @click="canDismissBackdrop ? handleDismiss() : undefined"
      />
      <canvas ref="backCanvasRef" class="fish-celeb-canvas back" aria-hidden="true" />

      <div ref="cardRef" class="fish-celeb-card">
        <div class="card-halo" aria-hidden="true" />

        <div ref="emblemRef" class="emblem-stage">
          <div class="emblem-glow" aria-hidden="true" />
          <StackedFishCoins :count="stackCount" :base-size="68" />
        </div>

        <div ref="copyRef" class="copy-block">
          <h2 class="celeb-title">{{ addedLabel }} 小鱼干已充值成功</h2>
          <p class="celeb-sub">{{ subtitleText }}</p>

          <div class="balance-panel">
            <div class="balance-left">
              <span class="balance-label">当前可用余额</span>
              <div class="balance-row">
                <span class="balance-num">{{ formatFishAmount(displayBalanceMilli) }}</span>
                <span class="balance-unit">小鱼干</span>
              </div>
            </div>
            <span class="added-badge">+{{ addedLabel }}</span>
          </div>
        </div>

        <div ref="ctaRef" class="cta-wrap">
          <button type="button" class="duolingo-cta" @click="handleDismiss">
            <span class="cta-face">开心收下</span>
          </button>
          <p v-if="event.isMockSandbox" class="sandbox-note">
            Mock 联调沙盒预览 · 仅本地体验动效
          </p>
        </div>
      </div>

      <canvas ref="frontCanvasRef" class="fish-celeb-canvas front" aria-hidden="true" />
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.fish-celeb-root {
  position: fixed;
  inset: 0;
  z-index: 9500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.fish-celeb-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(14, 16, 22, 0.56);
  backdrop-filter: blur(12px);
}

.fish-celeb-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;

  &.back {
    z-index: 1;
  }

  &.front {
    z-index: 3;
  }
}

.fish-celeb-card {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 368px;
  padding: 28px 24px 24px;
  border-radius: 28px;
  background: rgba(255, 253, 250, 0.97);
  border: 1.5px solid rgba(246, 165, 120, 0.52);
  box-shadow:
    0 18px 46px rgba(255, 168, 87, 0.28),
    0 16px 32px rgba(0, 0, 0, 0.16);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 18px;
}

.card-halo {
  position: absolute;
  top: -56px;
  left: -30px;
  right: -30px;
  height: 210px;
  pointer-events: none;
  background: radial-gradient(
    ellipse at 50% 35%,
    rgba(255, 209, 102, 0.34),
    rgba(250, 142, 115, 0.12) 48%,
    transparent 76%
  );
}

.emblem-stage {
  position: relative;
  height: 86px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.emblem-glow {
  position: absolute;
  width: 118px;
  height: 118px;
  border-radius: 999px;
  background: radial-gradient(
    circle,
    rgba(255, 209, 102, 0.44),
    rgba(250, 142, 115, 0.16) 52%,
    transparent 74%
  );
}

.copy-block {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.celeb-title {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.02em;
  text-align: center;
  color: #1a1614;
  font-variant-numeric: tabular-nums;
}

.celeb-sub {
  margin: 0;
  font-size: 13px;
  color: #666e7f;
  text-align: center;
}

.balance-panel {
  width: 100%;
  margin-top: 12px;
  padding: 13px 15px;
  border-radius: 18px;
  background: #fff4e6;
  border: 1px solid rgba(246, 198, 157, 0.7);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.balance-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.balance-label {
  font-size: 11.5px;
  color: #7c6b5e;
}

.balance-row {
  display: flex;
  align-items: baseline;
  gap: 5px;
}

.balance-num {
  font-size: 26px;
  font-weight: 800;
  color: #1a1614;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}

.balance-unit {
  font-size: 12px;
  color: #7c6b5e;
}

.added-badge {
  padding: 5px 11px;
  border-radius: 999px;
  background: rgba(43, 165, 91, 0.16);
  color: #1f8a49;
  font-size: 14px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.cta-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.duolingo-cta {
  position: relative;
  width: 100%;
  height: 52px;
  border: none;
  padding: 0;
  border-radius: 18px;
  background: #c84b31;
  box-shadow: 0 8px 20px rgba(242, 107, 78, 0.34);
  cursor: pointer;

  .cta-face {
    position: absolute;
    inset: 0 0 4px 0;
    border-radius: 18px;
    background: linear-gradient(180deg, #ffa06a 0%, #f26b4e 100%);
    border: 1px solid rgba(255, 255, 255, 0.32);
    color: #fff;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: 0.02em;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.08s cubic-bezier(0.22, 1, 0.36, 1);
  }

  &:hover .cta-face {
    filter: brightness(1.03);
  }

  &:active .cta-face {
    transform: translateY(4px);
  }
}

.sandbox-note {
  margin: 0;
  text-align: center;
  font-size: 11px;
  color: rgba(102, 110, 127, 0.78);
}
</style>

<style lang="scss">
:root[theme-mode='dark'] .fish-celeb-root,
.dark .fish-celeb-root {
  .fish-celeb-backdrop {
    background: rgba(6, 8, 12, 0.72);
  }

  .fish-celeb-card {
    background: rgba(26, 28, 36, 0.96);
    border-color: rgba(255, 201, 120, 0.44);
    box-shadow:
      0 20px 48px rgba(255, 168, 87, 0.2),
      0 20px 40px rgba(0, 0, 0, 0.56);
  }

  .card-halo {
    background: radial-gradient(
      ellipse at 50% 35%,
      rgba(255, 201, 120, 0.2),
      rgba(250, 142, 115, 0.08) 48%,
      transparent 76%
    );
  }

  .celeb-title,
  .balance-num {
    color: #fff8f0;
  }

  .celeb-sub,
  .balance-label,
  .balance-unit {
    color: rgba(255, 255, 255, 0.66);
  }

  .balance-panel {
    background: rgba(255, 184, 108, 0.1);
    border-color: rgba(255, 184, 108, 0.28);
  }

  .added-badge {
    background: rgba(48, 209, 88, 0.18);
    color: #5ee08d;
  }

  .sandbox-note {
    color: rgba(255, 255, 255, 0.46);
  }
}
</style>
