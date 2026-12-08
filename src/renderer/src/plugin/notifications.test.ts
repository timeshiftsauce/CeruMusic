import { sonnerMessage as native, sonnerNotify as nativeNotify } from '@renderer/services/sonner'
import { MessagePlugin, NotifyPlugin, interceptNativeMessages } from './notifications'
import { hasOperation } from './operations'
import { runSystemOperation } from './systemOperations'

jest.mock('@renderer/services/sonner', () => {
  const info = jest.fn(async () => ({ id: '1', close: jest.fn() }))
  const success = jest.fn(async () => ({ id: '2', close: jest.fn() }))
  const warning = jest.fn()
  const error = jest.fn()
  const loading = jest.fn(async () => ({ id: '3', close: jest.fn() }))
  const callable = Object.assign(jest.fn(), {
    info,
    success,
    warning,
    error,
    loading,
    close: jest.fn(),
    closeAll: jest.fn()
  })
  return {
    sonnerMessage: callable,
    sonnerNotify: {
      info: jest.fn(async () => ({ id: '4', close: jest.fn() })),
      success: jest.fn(async () => ({ id: '5', close: jest.fn() })),
      warning: jest.fn(),
      error: jest.fn(),
      close: jest.fn(),
      closeAll: jest.fn()
    }
  }
})
jest.mock('./operations', () => ({ hasOperation: jest.fn() }))
jest.mock('./systemOperations', () => ({ runSystemOperation: jest.fn() }))
const run = jest.mocked(runSystemOperation)
beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(hasOperation).mockReturnValue(true)
})

test('text notices are rewritten once, preserving options and the resulting handle', async () => {
  run.mockImplementation(async (_name, input, execute) => {
    await execute({ ...input, body: 'Changed', level: 'success' } as any)
  })
  const result = await MessagePlugin.info({ content: 'Original', duration: 6000, closeBtn: true })
  expect(native.success).toHaveBeenCalledWith({
    content: 'Changed',
    duration: 6000,
    closeBtn: true
  })
  expect(result).toEqual(expect.objectContaining({ close: expect.any(Function) }))
  expect(native.info).not.toHaveBeenCalled()
})

test('cancellation hides text while actionable messages and the fast path retain native behavior', async () => {
  run.mockResolvedValue(undefined)
  await MessagePlugin.info('Original')
  expect(native.info).not.toHaveBeenCalled()
  const content = () => null
  await MessagePlugin.info({ content })
  expect(native.info).toHaveBeenCalledWith({ content })
  jest.mocked(hasOperation).mockReturnValue(false)
  await MessagePlugin.info('Local')
  expect(native.info).toHaveBeenLastCalledWith('Local')
  expect(run).toHaveBeenCalledTimes(1)
})

test('actionable toast with action and description bypasses hooks and preserves controls', async () => {
  const onClick = jest.fn()
  const payload = {
    content: '已由插件处理',
    description: '可随时撤回本次插件处理的操作',
    action: { label: '撤销', onClick }
  }
  await MessagePlugin.info(payload)
  expect(run).not.toHaveBeenCalled()
  expect(native.info).toHaveBeenCalledWith(payload)
})

test('callable MessagePlugin delegates level calls properly', async () => {
  jest.mocked(hasOperation).mockReturnValue(false)
  await (MessagePlugin as any)('info', 'Local')
  expect(native.info).toHaveBeenCalledWith('Local')
})

test('destroying a pending Naive UI message prevents a late result from appearing', async () => {
  let release!: () => Promise<unknown>
  run.mockImplementation(
    (_name, input, execute) =>
      new Promise((resolve) => {
        release = async () => {
          await execute(input)
          resolve()
        }
      })
  )
  const original = { info: jest.fn(() => ({ destroy: jest.fn() })) }
  const proxy = interceptNativeMessages(original)
  const message = proxy.info()
  // A non-text call remains native.
  expect(original.info).toHaveBeenCalledTimes(1)
  original.info.mockClear()
  const pending = (proxy.info as any)('Text')
  pending.destroy()
  await release()
  expect(original.info).not.toHaveBeenCalled()
  message.destroy()
})

// 右上角通知（如"已是最新版本"）已改用 sonner，同样必须经过插件的 notification.show 拦截，
// 否则插件无法改写或屏蔽这些系统提示。
test('top-right notifications pass title and body to hooks and render the rewritten result', async () => {
  run.mockImplementation(async (_name, input, execute) => {
    expect(input).toEqual({ title: '已是最新版本', body: '无需更新', level: 'info' })
    await execute({ title: '改写标题', body: '改写内容', level: 'warning' } as any)
  })
  await NotifyPlugin.info({ title: '已是最新版本', content: '无需更新', duration: 1500 })
  expect(nativeNotify.warning).toHaveBeenCalledWith({
    title: '改写标题',
    content: '改写内容',
    duration: 1500
  })
  expect(nativeNotify.info).not.toHaveBeenCalled()
})

test('cancelled notifications stay hidden; actionable ones keep native behavior', async () => {
  run.mockResolvedValue(undefined)
  await NotifyPlugin.success({ title: 'T', content: 'B' })
  expect(nativeNotify.success).not.toHaveBeenCalled()
  const payload = { title: 'T', content: 'B', action: { label: '查看', onClick: jest.fn() } }
  await NotifyPlugin.info(payload)
  expect(nativeNotify.info).toHaveBeenCalledWith(payload)
  expect(run).toHaveBeenCalledTimes(1)
})
