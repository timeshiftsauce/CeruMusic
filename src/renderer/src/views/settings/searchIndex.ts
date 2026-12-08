export interface SearchItem {
  id: string
  category: string
  title: string
  description?: string
  keywords?: string[]
}

export const searchItems: SearchItem[] = [
  // Appearance
  {
    id: 'appearance-titlebar',
    category: 'appearance',
    title: '标题栏风格',
    description: '选择您喜欢的标题栏控制按钮风格',
    keywords: ['外观', '界面', '样式', 'traffic', 'windows']
  },
  {
    id: 'appearance-close-behavior',
    category: 'system',
    title: '关闭按钮行为',
    description: '设置点击窗口关闭按钮时的行为',
    keywords: ['退出', '最小化', '托盘']
  },
  {
    id: 'appearance-theme',
    category: 'appearance',
    title: '应用主题色',
    description: '选择应用的主题颜色',
    keywords: ['颜色', '皮肤', 'color']
  },
  {
    id: 'appearance-mac-status-lyric',
    category: 'lyrics',
    title: '状态栏歌词',
    description: '在 mac 状态栏显示当前歌词并提供播放控制菜单',
    keywords: ['状态栏', '菜单栏', '歌词', 'mac', 'tray']
  },
  {
    id: 'appearance-lyric-font',
    category: 'lyrics',
    title: '歌词字体设置',
    keywords: ['字体', '大小', 'font']
  },
  {
    id: 'appearance-desktop-lyric',
    category: 'lyrics',
    title: '桌面歌词样式',
    keywords: ['桌面', '歌词', 'desktop']
  },

  {
    id: 'appearance-background',
    category: 'appearance',
    title: '全局背景',
    keywords: ['背景', '壁纸', '透明度', '不透明度', '颜色', '模糊度', '侧栏', '导航栏']
  },
  {
    id: 'playback-route-preload',
    category: 'system',
    title: '页面预加载',
    keywords: ['性能', '路由', '切换', '预加载']
  },
  {
    id: 'playback-smtc-hires',
    category: 'system',
    title: '系统媒体控件高清封面',
    keywords: ['SMTC', '系统', '封面', '高清']
  },

  // AI Agent
  {
    id: 'ai-api-config',
    category: 'ai',
    title: '连接与听歌偏好',
    description: '连接 DeepSeek、硅基流动等智能服务密钥并设置听歌口味',
    keywords: ['key', 'token', '小酱', '人工智能', 'ai', 'deepseek', 'siliconflow', 'openai', 'ollama']
  },
  {
    id: 'ai-skills-manage',
    category: 'ai',
    title: '专属习惯与内置技能',
    description: '添加个人选歌习惯或管理小酱自带的音乐与软件技能',
    keywords: ['小酱', '习惯', '技能', '选歌', '口味']
  },
  {
    id: 'ai-tools-manage',
    category: 'ai',
    title: '操作安全保护开关',
    description: '管理删除歌单、卸载插件等敏感操作的询问策略',
    keywords: ['安全', '保护', '询问', '权限', '插件', '歌单']
  },

  // Playback
  {
    id: 'playback-playlist',
    category: 'playlist',
    title: '播放列表管理',
    keywords: ['列表', 'list']
  },
  {
    id: 'playback-audio-output',
    category: 'playlist',
    title: '音频输出',
    keywords: ['输出', '设备', 'output']
  },
  {
    id: 'playback-equalizer',
    category: 'playlist',
    title: '音频均衡器',
    keywords: ['eq', '音效']
  },
  {
    id: 'playback-automix',
    category: 'playlist',
    title: '自动混音',
    keywords: ['无感过渡', '节拍', '最大分析时间', 'BPM', 'AutoMix']
  },
  {
    id: 'playback-audio-effect',
    category: 'playlist',
    title: '高级音效处理',
    keywords: ['音效', 'dsp']
  },
  {
    id: 'playback-performance',
    category: 'playlist',
    title: '播放画面与动效',
    keywords: ['跳动歌词', '背景动画', '可视化', '性能']
  },

  // Music Source
  {
    id: 'music-fallback',
    category: 'music',
    title: '自动换源',
    keywords: ['失败', '降级', '跨插件', '跨音源', '优先级', '自动下一首']
  },
  {
    id: 'music-source',
    category: 'music',
    title: '音乐源选择',
    keywords: ['源', 'source', '平台']
  },
  {
    id: 'music-quality',
    category: 'music',
    title: '音质选择',
    keywords: ['音质', 'quality', '无损', 'flac']
  },

  // Storage
  {
    id: 'storage-directory',
    category: 'storage',
    title: '存储目录',
    keywords: ['目录', '路径', 'folder']
  },
  {
    id: 'storage-cache',
    category: 'storage',
    title: '缓存管理',
    keywords: ['清理', 'cache', 'clear']
  },
  {
    id: 'storage-cache-strategy',
    category: 'storage',
    title: '缓存策略',
    keywords: ['自动缓存']
  },
  {
    id: 'storage-filename',
    category: 'storage',
    title: '下载文件名格式设置',
    keywords: ['下载', '格式', 'template']
  },
  {
    id: 'storage-tags',
    category: 'storage',
    title: '下载标签写入设置',
    keywords: ['标签', 'tag', 'meta', '封面', '歌词']
  },

  // Hotkeys
  {
    id: 'hotkey-settings',
    category: 'hotkeys',
    title: '快捷键设置',
    description: '配置系统级全局快捷键',
    keywords: ['快捷键', 'key', 'shortcut']
  },

  // Network
  {
    id: 'network-proxy',
    category: 'network',
    title: '网络代理',
    description: '配置应用网络请求是否使用系统代理或自定义代理',
    keywords: ['代理', 'proxy', '网络', 'socks5', 'http', '系统代理', '直连', '封面']
  },
  {
    id: 'network-trust-ca',
    category: 'network',
    title: '信任系统证书',
    description: '让插件与下载等 Node 侧请求信任 Windows 系统证书库（兼容抓包代理）',
    keywords: ['证书', 'ca', 'tls', 'ssl', '抓包', 'reqable', 'charles', '代理']
  },

  // Plugins
  {
    id: 'plugin-settings',
    category: 'plugins',
    title: '插件管理',
    keywords: ['插件', 'extension']
  },

  // About
  {
    id: 'about-version',
    category: 'about',
    title: '版本信息',
    keywords: ['更新', 'update', 'version']
  },
  {
    id: 'about-tech',
    category: 'about',
    title: '技术栈&服务&友商',
    keywords: ['技术', 'tech']
  },
  {
    id: 'about-team',
    category: 'about',
    title: '开发团队',
    keywords: ['作者', 'developer']
  },
  {
    id: 'about-legal',
    category: 'about',
    title: '法律声明',
    keywords: ['协议', 'license']
  },
  {
    id: 'about-contact',
    category: 'about',
    title: '联系方式',
    keywords: ['qq', '群', '官网']
  }
]
