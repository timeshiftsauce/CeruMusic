import { sonnerMessage as messages, sonnerNotify } from '@renderer/services/sonner'
import type { OperationInputs } from '@shiqianjiang/ceru-plugin-sdk'
import { hasOperation } from './operations'
import { runSystemOperation } from './systemOperations'

type Notice = OperationInputs['notification.show']
const levels = new Set(['info', 'success', 'warning', 'error'])

/** Keep the existing renderer and message handles; only plain text is exposed to hooks. */
export const MessagePlugin: typeof messages = new Proxy(messages, {
  get(target, key, receiver) {
    const original = Reflect.get(target, key, receiver)
    if (typeof key !== 'string' || !levels.has(key)) return original
    return (...args: any[]) => {
      const first = args[0]
      const body =
        typeof first === 'string' ? first : (first?.content ?? first?.title ?? first?.message)
      const hasAction =
        typeof first === 'object' && first !== null && ('action' in first || 'cancel' in first)
      // Function/VNode/actionable content includes interactive controls and must keep its original lifecycle.
      if (
        typeof body !== 'string' ||
        body.length > 8192 ||
        hasAction ||
        !hasOperation('notification.show')
      ) {
        return original(...args)
      }
      return (async () => {
        let result: any
        await runSystemOperation(
          'notification.show',
          { title: '', body, level: key as Notice['level'] },
          async (input) => {
            const content = input.title ? input.title + '：' + input.body : input.body
            const selected = typeof first === 'string' ? content : { ...first, content }
            result = await messages[input.level](selected, ...args.slice(1))
          }
        )
        return result
      })()
    }
  },
  apply(_target, _thisArg, argArray) {
    if (typeof argArray[0] === 'string' && levels.has(argArray[0]) && argArray.length >= 2) {
      return (MessagePlugin as any)[argArray[0]](...argArray.slice(1))
    }
    return MessagePlugin.info(...(argArray as [any, any?]))
  }
})

/** Top-right notifications go through the same `notification.show` hook; title and body stay separate. */
export const NotifyPlugin: typeof sonnerNotify = new Proxy(sonnerNotify, {
  get(target, key, receiver) {
    const original = Reflect.get(target, key, receiver)
    if (typeof key !== 'string' || !levels.has(key)) return original
    return (...args: any[]) => {
      const first = args[0]
      const isObject = typeof first === 'object' && first !== null
      const body = typeof first === 'string' ? first : isObject ? first.content : undefined
      const title = isObject ? (first.title ?? '') : ''
      if (
        typeof body !== 'string' ||
        typeof title !== 'string' ||
        body.length > 8192 ||
        (isObject && ('action' in first || 'cancel' in first)) ||
        !hasOperation('notification.show')
      ) {
        return original(...args)
      }
      return (async () => {
        let result: any
        await runSystemOperation(
          'notification.show',
          { title, body, level: key as Notice['level'] },
          async (input) => {
            const selected = isObject
              ? { ...first, title: input.title, content: input.body }
              : input.title
                ? { title: input.title, content: input.body }
                : input.body
            result = await sonnerNotify[input.level](selected)
          }
        )
        return result
      })()
    }
  },
  apply(_target, _thisArg, argArray) {
    if (typeof argArray[0] === 'string' && levels.has(argArray[0]) && argArray.length >= 2) {
      return (NotifyPlugin as any)[argArray[0]](argArray[1])
    }
    return NotifyPlugin.info(argArray[0])
  }
})

export function interceptNativeMessages<T extends object>(messages: T): T {
  return new Proxy(messages, {
    get(target, key, receiver) {
      const original: any = Reflect.get(target, key, receiver)
      if (typeof key !== 'string' || !levels.has(key)) {
        return typeof original === 'function' ? original.bind(target) : original
      }
      return (...args: any[]) => {
        if (
          typeof args[0] !== 'string' ||
          args[0].length > 8192 ||
          !hasOperation('notification.show')
        ) {
          return original.apply(target, args)
        }
        const originalArgs = [...args]
        let handle: any
        let closed = false
        void runSystemOperation(
          'notification.show',
          { title: '', body: args[0], level: key as Notice['level'] },
          async (input) => {
            if (closed) return
            const render: any = Reflect.get(target, input.level)
            handle = render.call(
              target,
              input.title ? input.title + '：' + input.body : input.body,
              ...originalArgs.slice(1)
            )
          }
        ).catch(console.warn)
        return {
          destroy() {
            closed = true
            handle?.destroy()
          }
        }
      }
    }
  })
}
