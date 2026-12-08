import type { LogtoConfig } from '@logto/browser'

import LogtoClient from '@logto/browser'
import { CERU_API_RESOURCE } from '@common/api/resources'

export default {
  appId: '2a22nn23flw9nyrwi6jw9',
  endpoint: 'https://auth.shiqianjiang.cn/',
  redirectUri: 'cerumusic://oauth/callback',
  postLogoutRedirectUri: 'cerumusic://oauth/logout-callback',
  instance: null as LogtoClient | null,
  /* 仅声明澜音主后端 resource；移除未使用的历史 qz resource，缩短授权 URL 并避免尾部参数截断导致 invalid_target */
  resources: [CERU_API_RESOURCE]
} as LogtoConfig & {
  instance: LogtoClient | null
  redirectUri: string
  postLogoutRedirectUri: string
}
