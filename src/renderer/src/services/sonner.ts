import { defineComponent, isVNode, markRaw, type Component } from 'vue'
import { toast, type Action, type ExternalToast } from 'vue-sonner'

export const NOTIFY_TOASTER_ID = 'ceru-notify'

export interface ToastHandle {
  id: string | number
  close: () => void
}

type RenderableContent = string | (() => any) | Record<string, any> | null | undefined

export interface MessageOptions {
  content?: RenderableContent
  title?: RenderableContent
  message?: RenderableContent
  description?: RenderableContent
  footer?: RenderableContent
  duration?: number
  closeBtn?: boolean | (() => any)
  placement?: string
  action?: Action | Component
  cancel?: Action | Component
  [key: string]: any
}

export interface NotifyOptions {
  title?: RenderableContent
  content?: RenderableContent
  description?: RenderableContent
  footer?: RenderableContent
  duration?: number
  closeBtn?: boolean | (() => any)
  placement?: string
  action?: Action | Component
  cancel?: Action | Component
  [key: string]: any
}

type MessageLevel = 'info' | 'success' | 'warning' | 'error' | 'loading' | 'question'
type NotifyLevel = 'info' | 'success' | 'warning' | 'error'

const messageLevels = new Set(['info', 'success', 'warning', 'error', 'loading', 'question'])
const notifyLevels = new Set(['info', 'success', 'warning', 'error'])

function toRenderable(content: RenderableContent): string | ReturnType<typeof markRaw> {
  if (typeof content === 'string') return content
  if (typeof content === 'function') {
    return markRaw(
      defineComponent({
        name: 'SonnerDynamicContent',
        setup() {
          return () => content()
        }
      })
    )
  }
  if (isVNode(content)) {
    return markRaw(
      defineComponent({
        name: 'SonnerVNodeContent',
        setup() {
          return () => content
        }
      })
    )
  }
  return content == null ? '' : String(content)
}

function normalizeDuration(duration?: number, defaultInfinite = false): number | undefined {
  if (typeof duration === 'number') {
    return duration <= 0 ? Number.POSITIVE_INFINITY : duration
  }
  return defaultInfinite ? Number.POSITIVE_INFINITY : undefined
}

function isMessageOptionsObject(input: unknown): input is MessageOptions {
  return (
    typeof input === 'object' &&
    input !== null &&
    !isVNode(input) &&
    ('content' in input ||
      'title' in input ||
      'message' in input ||
      'description' in input ||
      'action' in input ||
      'cancel' in input)
  )
}

function showMessage(
  level: MessageLevel,
  input: string | MessageOptions | (() => any),
  durationArg?: number
): Promise<ToastHandle> {
  const isOptionsObj = isMessageOptionsObject(input)
  const opts = isOptionsObj ? (input as MessageOptions) : undefined
  const rawContent = opts ? (opts.content ?? opts.title ?? opts.message) : input
  const rawDescription = opts
    ? (opts.description ??
      (opts.title !== undefined && opts.content !== undefined && opts.title !== rawContent
        ? opts.content
        : undefined) ??
      opts.footer)
    : undefined
  const rawDuration = opts ? opts.duration : durationArg
  const closeBtn = opts ? opts.closeBtn : undefined

  const title = toRenderable(rawContent)
  const duration = normalizeDuration(rawDuration, level === 'loading')

  const options: ExternalToast = {}
  if (duration !== undefined) options.duration = duration
  if (typeof closeBtn === 'boolean') options.closeButton = closeBtn
  if (rawDescription !== undefined && rawDescription !== null && rawDescription !== '') {
    options.description = toRenderable(rawDescription)
  }
  if (opts?.action) options.action = opts.action
  if (opts?.cancel) options.cancel = opts.cancel

  let id: string | number
  switch (level) {
    case 'success':
      id = toast.success(title, options)
      break
    case 'warning':
      id = toast.warning(title, options)
      break
    case 'error':
      id = toast.error(title, options)
      break
    case 'loading':
      id = toast.loading(title, options)
      break
    case 'info':
    case 'question':
    default:
      id = toast.info(title, options)
      break
  }

  return Promise.resolve({
    id,
    close: () => {
      toast.dismiss(id)
    }
  })
}

function showNotify(level: NotifyLevel, input: string | NotifyOptions): Promise<ToastHandle> {
  const isOptionsObj = typeof input === 'object' && input !== null && !isVNode(input)
  const opts: NotifyOptions = isOptionsObj ? (input as NotifyOptions) : { title: input }

  const hasTitle = opts.title !== undefined && opts.title !== null && opts.title !== ''
  const bodySource = opts.description ?? opts.content ?? opts.footer
  const hasBody = bodySource !== undefined && bodySource !== null && bodySource !== ''

  const title = toRenderable(hasTitle ? opts.title : bodySource)
  const description = hasTitle && hasBody ? toRenderable(bodySource) : undefined
  const duration = normalizeDuration(opts.duration ?? 4000, false)

  const toastOpts: ExternalToast = {
    toasterId: NOTIFY_TOASTER_ID,
    duration,
    closeButton: opts.closeBtn !== false
  }
  if (description !== undefined) {
    toastOpts.description = description
  }
  if (opts.action) toastOpts.action = opts.action
  if (opts.cancel) toastOpts.cancel = opts.cancel

  let id: string | number
  switch (level) {
    case 'success':
      id = toast.success(title, toastOpts)
      break
    case 'warning':
      id = toast.warning(title, toastOpts)
      break
    case 'error':
      id = toast.error(title, toastOpts)
      break
    case 'info':
    default:
      id = toast.info(title, toastOpts)
      break
  }

  return Promise.resolve({
    id,
    close: () => {
      toast.dismiss(id)
    }
  })
}

function messageFn(
  levelOrInput: MessageLevel | string | MessageOptions | (() => any),
  maybeInput?: string | MessageOptions | (() => any) | number,
  maybeDuration?: number
): Promise<ToastHandle> {
  if (
    typeof levelOrInput === 'string' &&
    messageLevels.has(levelOrInput) &&
    arguments.length >= 2
  ) {
    return showMessage(
      levelOrInput as MessageLevel,
      maybeInput as string | MessageOptions | (() => any),
      maybeDuration
    )
  }
  return showMessage(
    'info',
    levelOrInput as string | MessageOptions | (() => any),
    typeof maybeInput === 'number' ? maybeInput : undefined
  )
}

function notifyFn(
  levelOrInput: NotifyLevel | string | NotifyOptions,
  maybeInput?: string | NotifyOptions
): Promise<ToastHandle> {
  if (
    typeof levelOrInput === 'string' &&
    notifyLevels.has(levelOrInput) &&
    arguments.length >= 2
  ) {
    return showNotify(levelOrInput as NotifyLevel, maybeInput as string | NotifyOptions)
  }
  return showNotify('info', levelOrInput as string | NotifyOptions)
}

export const sonnerMessage = Object.assign(messageFn, {
  info: (input: string | MessageOptions | (() => any), duration?: number) =>
    showMessage('info', input, duration),
  success: (input: string | MessageOptions | (() => any), duration?: number) =>
    showMessage('success', input, duration),
  warning: (input: string | MessageOptions | (() => any), duration?: number) =>
    showMessage('warning', input, duration),
  error: (input: string | MessageOptions | (() => any), duration?: number) =>
    showMessage('error', input, duration),
  loading: (input: string | MessageOptions | (() => any), duration?: number) =>
    showMessage('loading', input, duration),
  question: (input: string | MessageOptions | (() => any), duration?: number) =>
    showMessage('question', input, duration),
  update: (id: string | number, content: RenderableContent) => {
    toast.loading(toRenderable(content), {
      id,
      duration: Number.POSITIVE_INFINITY
    })
  },
  close: (promise?: Promise<ToastHandle> | ToastHandle) => {
    if (!promise) return
    if (typeof (promise as ToastHandle).close === 'function') {
      ;(promise as ToastHandle).close()
      return
    }
    if (typeof (promise as Promise<ToastHandle>).then === 'function') {
      void (promise as Promise<ToastHandle>).then((inst) => inst?.close?.())
    }
  },
  closeAll: () => {
    toast.dismiss()
  },
  config: () => {}
})

export const sonnerNotify = Object.assign(notifyFn, {
  info: (input: string | NotifyOptions) => showNotify('info', input),
  success: (input: string | NotifyOptions) => showNotify('success', input),
  warning: (input: string | NotifyOptions) => showNotify('warning', input),
  error: (input: string | NotifyOptions) => showNotify('error', input),
  close: (promise?: Promise<ToastHandle> | ToastHandle) => {
    if (!promise) return
    if (typeof (promise as ToastHandle).close === 'function') {
      ;(promise as ToastHandle).close()
      return
    }
    if (typeof (promise as Promise<ToastHandle>).then === 'function') {
      void (promise as Promise<ToastHandle>).then((inst) => inst?.close?.())
    }
  },
  closeAll: () => {
    toast.dismiss()
  },
  config: () => {}
})

export { toast }
