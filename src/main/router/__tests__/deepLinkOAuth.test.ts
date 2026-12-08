import { describe, expect, jest, test } from '@jest/globals'
import { DeepLinkRouter } from '../index'

describe('DeepLinkRouter OAuth callback matching', () => {
  test('matches uppercase CERUMUSIC://OAuth/callback/... deep links case-insensitively', () => {
    const router = new DeepLinkRouter()
    const handler = jest.fn()
    router.get('oauth/callback', handler)

    const fakeWindow: any = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => true,
      focus: jest.fn(),
      webContents: { isDestroyed: () => false, send: jest.fn() }
    }

    const matched = router.dispatch(
      fakeWindow,
      'CERUMUSIC://OAuth/callback/?code=test_code&state=test_state'
    )
    expect(matched).toBe(true)
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
