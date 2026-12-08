/**
 * 规范化外部浏览器回跳的 `cerumusic://oauth/callback?...` URL：
 * - 兼容部分系统/浏览器把协议或 host 大写化（`CERUMUSIC://OAuth/callback?...`）或补尾部斜杠（`callback/?...`），
 *   避免 `@logto/js` 内部大小写敏感的 `callbackUri.startsWith(redirectUri)` 误判 `redirect_uri_mismatched`。
 */
export function normalizeOAuthCallbackUrl(rawUrl: string, expectedRedirectUri: string): string {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed) return trimmed
  const qIdx = trimmed.indexOf('?')
  const head = (qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed).replace(/\/+$/, '')
  const tail = qIdx >= 0 ? trimmed.slice(qIdx) : ''
  const normalizedExpected = expectedRedirectUri.replace(/\/+$/, '')
  if (head.toLowerCase() === normalizedExpected.toLowerCase()) {
    return `${normalizedExpected}${tail}`
  }
  return trimmed
}

/**
 * 将 OIDC 回跳错误码或 Logto SDK 异常翻译为可读的中文诊断提示。
 */
export function describeOAuthCallbackFailure(
  callbackUrl: string,
  error?: unknown
): {
  userMessage: string
  oidcError?: string
  oidcDescription?: string
  sdkCode?: string
} {
  let oidcError: string | undefined
  let oidcDescription: string | undefined
  try {
    const qIdx = callbackUrl.indexOf('?')
    if (qIdx >= 0) {
      const params = new URLSearchParams(callbackUrl.slice(qIdx + 1))
      oidcError = params.get('error') || undefined
      oidcDescription = params.get('error_description') || undefined
    }
  } catch {
    // ignore malformed query
  }

  const errObj = error as
    | {
        code?: string
        message?: string
        data?: { error?: string; errorDescription?: string }
      }
    | undefined
  const sdkCode = typeof errObj?.code === 'string' ? errObj.code : undefined
  if (!oidcError && errObj?.data?.error) oidcError = errObj.data.error
  if (!oidcDescription && errObj?.data?.errorDescription) {
    oidcDescription = errObj.data.errorDescription
  }

  if (oidcError === 'access_denied') {
    return {
      userMessage: '已取消登录授权',
      oidcError,
      oidcDescription,
      sdkCode
    }
  }

  if (oidcError === 'invalid_target') {
    return {
      userMessage: '登录失败：认证中心 API 资源标识校验未通过 (invalid_target)，请重新点击登录',
      oidcError,
      oidcDescription,
      sdkCode
    }
  }

  if (oidcError) {
    const detail = oidcDescription ? `${oidcError} (${oidcDescription})` : oidcError
    return {
      userMessage: `登录授权未完成：${detail}`,
      oidcError,
      oidcDescription,
      sdkCode
    }
  }

  if (
    sdkCode === 'sign_in_session.not_found' ||
    sdkCode === 'sign_in_session.invalid' ||
    sdkCode === 'callback_uri_verification.state_mismatched'
  ) {
    return {
      userMessage: '登录会话已过期或被新一次登录覆盖，请重新点击登录',
      sdkCode
    }
  }

  if (sdkCode === 'callback_uri_verification.redirect_uri_mismatched') {
    return {
      userMessage: '登录回调地址不匹配，请重新发起登录',
      sdkCode
    }
  }

  return {
    userMessage: errObj?.message
      ? `登录回调处理失败：${String(errObj.message).slice(0, 120)}`
      : '登录回调处理失败，请重试',
    sdkCode
  }
}
