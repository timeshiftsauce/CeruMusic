import { computed, reactive } from 'vue'
import { ControlAudioStore } from '@renderer/store/ControlAudio'
import { crossfadeManager } from '@renderer/utils/audio/crossfade'

export interface SleepTimerSnapshot {
  active: boolean
  endsAt: number | null
  remainingSec: number
  stopAfterCurrentTrack: boolean
  fadeOut: boolean
}

const state = reactive({
  active: false,
  endsAt: null as number | null,
  remainingSec: 0,
  stopAfterCurrentTrack: false,
  fadeOut: true
})

let tickTimer: ReturnType<typeof setInterval> | null = null
let unsubscribeTimeUpdate: (() => void) | null = null
let fadedAudio: HTMLAudioElement | null = null
let generation = 0
const FADE_SECONDS = 4.5

function restoreVolume(): void {
  if (!fadedAudio) return
  fadedAudio.volume = ControlAudioStore().Audio.volume / 100
  fadedAudio = null
}

function applyFade(remaining: number): void {
  const { audio, volume } = ControlAudioStore().Audio
  if (audio !== fadedAudio) restoreVolume()
  if (!audio || !Number.isFinite(remaining) || remaining >= FADE_SECONDS) {
    restoreVolume()
    return
  }
  if (audio.paused) return
  fadedAudio = audio
  audio.volume = (volume / 100) * (Math.max(0, remaining) / FADE_SECONDS)
}

function clearTimers(): void {
  generation++
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
  unsubscribeTimeUpdate?.()
  unsubscribeTimeUpdate = null
  restoreVolume()
}

async function triggerSleepPause(): Promise<void> {
  const current = generation
  try {
    const { handlePause } = await import('@renderer/utils/audio/globaPlayList')
    if (current === generation) await handlePause()
  } catch (error) {
    console.warn('睡眠定时暂停失败', error)
  } finally {
    if (current === generation) cancelSleepTimer()
  }
}

export function setSleepTimer(options: {
  minutes?: number
  stopAfterCurrentTrack?: boolean
  fadeOut?: boolean
}): SleepTimerSnapshot {
  clearTimers()
  const minutes = options.minutes && options.minutes > 0 ? Math.min(480, options.minutes) : 0
  const stopAfterCurrent = Boolean(options.stopAfterCurrentTrack)
  const fadeOut = options.fadeOut !== false

  if (minutes <= 0 && !stopAfterCurrent) {
    return cancelSleepTimer()
  }

  state.active = true
  state.fadeOut = fadeOut
  state.stopAfterCurrentTrack = stopAfterCurrent
  crossfadeManager.setNaturalNextDelayEnabled(stopAfterCurrent)

  const updateFade = () => {
    const audio = ControlAudioStore().Audio.audio
    const trackRemaining =
      stopAfterCurrent && audio ? (audio.duration - audio.currentTime) / audio.playbackRate : NaN
    const countdownRemaining = state.endsAt === null ? Infinity : (state.endsAt - Date.now()) / 1000
    const remaining = Math.min(
      Number.isFinite(trackRemaining) ? trackRemaining : Infinity,
      countdownRemaining
    )
    applyFade(remaining)
  }
  if (fadeOut) unsubscribeTimeUpdate = ControlAudioStore().subscribe('timeupdate', updateFade)

  if (minutes > 0) {
    const durationMs = Math.round(minutes * 60 * 1000)
    const endsAt = Date.now() + durationMs
    state.endsAt = endsAt
    state.remainingSec = Math.round(durationMs / 1000)
    tickTimer = setInterval(() => {
      const left = (endsAt - Date.now()) / 1000
      state.remainingSec = Math.max(0, Math.ceil(left))
      if (fadeOut) updateFade()
      if (left <= 0) {
        if (tickTimer) clearInterval(tickTimer)
        tickTimer = null
        void triggerSleepPause()
      }
    }, 1000)
  } else {
    state.endsAt = null
    state.remainingSec = 0
  }

  if (fadeOut) updateFade()
  return getSleepTimerSnapshot()
}

export function finishSleepTimerAtTrackEnd(): boolean {
  if (!state.stopAfterCurrentTrack) return false
  cancelSleepTimer()
  return true
}

export function cancelSleepTimer(): SleepTimerSnapshot {
  clearTimers()
  state.active = false
  state.endsAt = null
  state.remainingSec = 0
  state.stopAfterCurrentTrack = false
  crossfadeManager.setNaturalNextDelayEnabled(false)
  return getSleepTimerSnapshot()
}

export function getSleepTimerSnapshot(): SleepTimerSnapshot {
  if (state.active && state.endsAt) {
    state.remainingSec = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000))
  }
  return {
    active: state.active,
    endsAt: state.endsAt,
    remainingSec: state.remainingSec,
    stopAfterCurrentTrack: state.stopAfterCurrentTrack,
    fadeOut: state.fadeOut
  }
}

export const sleepTimerStatus = computed<SleepTimerSnapshot>(() => ({
  active: state.active,
  endsAt: state.endsAt,
  remainingSec: state.remainingSec,
  stopAfterCurrentTrack: state.stopAfterCurrentTrack,
  fadeOut: state.fadeOut
}))
