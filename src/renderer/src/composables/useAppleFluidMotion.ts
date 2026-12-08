import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue'
import { gsap } from 'gsap'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Apple 风格动态容器高度丝滑过渡（基于 ResizeObserver + GSAP expo.out）
 * 当弹窗内部切换步骤、测速骨架替换为节点列表、新增/删除自定义节点或展开详情时，
 * 外层视口高度平滑插值过渡，消除居中弹窗的生硬跳变。
 */
export function useFluidShellHeight(
  shellRef: Ref<HTMLElement | null>,
  contentRef: Ref<HTMLElement | null>,
  isOpen: Ref<boolean>,
  options: { reservePx?: number } = {}
) {
  let observer: ResizeObserver | null = null
  let initialized = false

  const computeTargetHeight = (rawHeight: number): number => {
    if (typeof window === 'undefined') return rawHeight
    const viewportCap = Math.max(200, window.innerHeight - (options.reservePx ?? 160))
    return Math.min(rawHeight, viewportCap)
  }

  const syncHeight = (immediate = false) => {
    const shell = shellRef.value
    const content = contentRef.value
    if (!shell || !content) return

    const measured = Math.ceil(content.scrollHeight || content.getBoundingClientRect().height)
    if (measured <= 0) return
    const target = computeTargetHeight(measured)

    if (immediate || !initialized || prefersReducedMotion()) {
      gsap.killTweensOf(shell)
      gsap.set(shell, { height: target })
      initialized = true
      return
    }

    gsap.to(shell, {
      height: target,
      duration: 0.38,
      ease: 'expo.out',
      overwrite: 'auto'
    })
  }

  const disconnect = () => {
    observer?.disconnect()
    observer = null
    if (shellRef.value) {
      gsap.killTweensOf(shellRef.value)
    }
    initialized = false
  }

  const connect = async () => {
    disconnect()
    await nextTick()
    const shell = shellRef.value
    const content = contentRef.value
    if (!shell || !content) return

    syncHeight(true)
    observer = new ResizeObserver(() => {
      syncHeight(false)
    })
    observer.observe(content)
  }

  watch(
    () => [isOpen.value, shellRef.value, contentRef.value] as const,
    ([open, shell, content]) => {
      if (open && shell && content) {
        void connect()
      } else if (!open) {
        disconnect()
      }
    },
    { immediate: true, flush: 'post' }
  )

  onBeforeUnmount(() => {
    disconnect()
  })

  return { syncHeight }
}

/**
 * GSAP 瀑布流弹簧入场（限定在容器作用域内，自动清理 inline transform）
 */
export function runStaggerReveal(
  rootEl: HTMLElement | null | undefined,
  selector: string,
  options: { y?: number; stagger?: number; duration?: number } = {}
): gsap.Context | null {
  if (!rootEl || prefersReducedMotion()) return null
  const targets = rootEl.querySelectorAll(selector)
  if (!targets.length) return null

  return gsap.context(() => {
    gsap.fromTo(
      targets,
      {
        autoAlpha: 0,
        y: options.y ?? 10,
        scale: 0.985
      },
      {
        autoAlpha: 1,
        y: 0,
        scale: 1,
        duration: options.duration ?? 0.36,
        stagger: options.stagger ?? 0.04,
        ease: 'expo.out',
        overwrite: 'auto',
        clearProps: 'transform,opacity,visibility'
      }
    )
  }, rootEl)
}
