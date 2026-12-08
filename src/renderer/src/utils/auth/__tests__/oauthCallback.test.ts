import { describe, expect, jest, test } from '@jest/globals'
import { CERU_API_RESOURCE } from '@common/api/resources'
import {
  describeOAuthCallbackFailure,
  normalizeOAuthCallbackUrl
} from '../oauthCallback'

jest.mock('@logto/browser', () => ({
  __esModule: true,
  default: class {}
}), { virtual: true })

import authConfig from '@renderer/config'

describe('OAuth resource config & callback resilience', () => {
  test('Logto config requests only CERU_API_RESOURCE without legacy qz resource bloat', () => {
    expect(authConfig.resources).toEqual([CERU_API_RESOURCE])
    expect(authConfig.resources).not.toContain('https://api.qz.shiqianjiang.cn/api')
  })

  test('normalizeOAuthCallbackUrl normalizes uppercase scheme/host and trailing slash before query', () => {
    const expected = 'cerumusic://oauth/callback'
    expect(
      normalizeOAuthCallbackUrl(
        'CERUMUSIC://OAuth/callback/?code=abc123&state=xyz789',
        expected
      )
    ).toBe('cerumusic://oauth/callback?code=abc123&state=xyz789')
  })

  test('describeOAuthCallbackFailure diagnoses 2.7.0 invalid_target callback accurately', () => {
    const reportedUrl =
      'cerumusic://oauth/callback?error=invalid_target&error_description=resource+indicator+is+missing%2C+or+unknown&state=ewnhtlYfW-uNRRauTBPuAn4NR6CL3nOrZmLSQG2DXSaatUl_5JdxkvF5HmbysVdvjo2LiaHViK54UMQK18BQLA&iss=https%3A%2F%2Fauth.shiqianjiang.cn%2Foidc'

    const diag = describeOAuthCallbackFailure(reportedUrl)
    expect(diag.oidcError).toBe('invalid_target')
    expect(diag.oidcDescription).toBe('resource indicator is missing, or unknown')
    expect(diag.userMessage).toContain('invalid_target')
  })
})
