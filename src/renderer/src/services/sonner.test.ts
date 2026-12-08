import { toast } from 'vue-sonner'
import { NOTIFY_TOASTER_ID, sonnerMessage, sonnerNotify } from './sonner'

jest.mock(
  'vue-sonner',
  () => ({
    toast: {
      info: jest.fn(() => 'id-info'),
      success: jest.fn(() => 'id-success'),
      warning: jest.fn(() => 'id-warning'),
      error: jest.fn(() => 'id-error'),
      loading: jest.fn(() => 'id-loading'),
      dismiss: jest.fn()
    }
  }),
  { virtual: true }
)

beforeEach(() => {
  jest.clearAllMocks()
})

test('sonnerMessage maps duration 0 to Infinity and returns close handle', async () => {
  const handle = await sonnerMessage.loading('处理中...', 0)
  expect(toast.loading).toHaveBeenCalledWith('处理中...', {
    duration: Number.POSITIVE_INFINITY
  })
  handle.close()
  expect(toast.dismiss).toHaveBeenCalledWith('id-loading')
})

test('sonnerMessage forwards options and supports closeAll', async () => {
  await sonnerMessage.success({ content: '已保存', duration: 2500, closeBtn: true })
  expect(toast.success).toHaveBeenCalledWith('已保存', {
    duration: 2500,
    closeButton: true
  })
  sonnerMessage.closeAll()
  expect(toast.dismiss).toHaveBeenCalledWith()
})

test('sonnerMessage and sonnerNotify forward description, action, and cancel', async () => {
  const onAction = jest.fn()
  const onCancel = jest.fn()
  await sonnerMessage.info({
    content: 'Event has been created',
    description: 'Sunday, December 03, 2023 at 9:00 AM',
    action: { label: 'Undo', onClick: onAction },
    cancel: { label: 'Dismiss', onClick: onCancel }
  })
  expect(toast.info).toHaveBeenCalledWith('Event has been created', {
    description: 'Sunday, December 03, 2023 at 9:00 AM',
    action: { label: 'Undo', onClick: onAction },
    cancel: { label: 'Dismiss', onClick: onCancel }
  })

  await sonnerNotify.success({
    title: '任务完成',
    content: '已导入 12 首歌曲',
    action: { label: '查看', onClick: onAction }
  })
  expect(toast.success).toHaveBeenCalledWith('任务完成', {
    toasterId: NOTIFY_TOASTER_ID,
    description: '已导入 12 首歌曲',
    duration: 4000,
    closeButton: true,
    action: { label: '查看', onClick: onAction }
  })
})

test('sonnerMessage and sonnerNotify work as callable functions', async () => {
  await sonnerMessage('success', '保存成功')
  expect(toast.success).toHaveBeenCalledWith('保存成功', {})

  await sonnerNotify('warning', { title: '提示', content: '内容' })
  expect(toast.warning).toHaveBeenCalledWith('提示', {
    toasterId: NOTIFY_TOASTER_ID,
    description: '内容',
    duration: 4000,
    closeButton: true
  })
})
