export type NonJsFileCategory =
  | 'archive'
  | 'audio'
  | 'image'
  | 'video'
  | 'json'
  | 'source_code'
  | 'folder'
  | 'other'

export interface HoverDragClassification {
  status: 'ready' | 'mixed' | 'invalid'
  totalCount: number
  jsCandidateCount: number
  nonJsCount: number
  primaryNonJsCategory?: NonJsFileCategory
  badge: string
  title: string
  subtitle: string
}

export interface DroppedFileEntry {
  name: string
  type?: string
  size?: number
  isDirectory?: boolean
}

export interface DroppedFilesClassification {
  validNames: string[]
  ignoredCount: number
  accepted: boolean
  category?: NonJsFileCategory
  badge: string
  title: string
  subtitle: string
}

const JS_MIME_SET = new Set([
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/ecmascript',
  'application/ecmascript'
])

const ARCHIVE_MIME_SET = new Set([
  'application/zip',
  'application/x-zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/vnd.rar',
  'application/x-7z-compressed',
  'application/gzip',
  'application/x-gzip',
  'application/x-tar',
  'application/x-bzip2'
])

const SOURCE_CODE_MIMES = new Set([
  'text/typescript',
  'application/typescript',
  'application/x-typescript',
  'text/jsx',
  'text/tsx'
])

/**
 * Determines whether a DragEvent comes from external OS files (Explorer / Finder)
 * rather than internal DOM drags (`<img>`, `<a>`, selected text, sortable cards, or iframe images).
 */
export function isExternalOsFileDrag(
  dt:
    | {
        types?: readonly string[] | DOMStringList | null
        items?: ArrayLike<{ kind: string; type: string }> | null
      }
    | null
    | undefined,
  isInternalDragSession: boolean
): boolean {
  if (isInternalDragSession || !dt) return false
  const types = Array.from(dt.types ?? [])
  if (!types.includes('Files')) return false

  // Dragging rendered DOM elements (`<img>`, rich cards, web links, selected text) in Chromium
  // always attaches `text/html`, `text/plain`, or `DownloadURL` alongside synthesized `Files`.
  if (
    types.includes('text/html') ||
    types.includes('text/plain') ||
    types.includes('DownloadURL') ||
    types.some((t) => t.startsWith('application/x-ceru'))
  ) {
    return false
  }

  if (dt.items && dt.items.length > 0) {
    return Array.from(dt.items).some((item) => item.kind === 'file')
  }

  return true
}

function classifyMimeDuringHover(rawMime: string): 'js' | 'unknown' | NonJsFileCategory {
  const mime = String(rawMime || '')
    .trim()
    .toLowerCase()
    .split(';')[0]
    .trim()

  // Empty MIME can happen on Windows when `.js` has no Content Type registry value, or for folders/custom extensions
  if (!mime) return 'unknown'
  if (JS_MIME_SET.has(mime)) return 'js'
  if (ARCHIVE_MIME_SET.has(mime) || /(?:zip|rar|7z|tar|gzip)/.test(mime)) return 'archive'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime === 'application/json' || mime.endsWith('+json')) return 'json'
  if (SOURCE_CODE_MIMES.has(mime)) return 'source_code'
  return 'other'
}

function buildInvalidCopy(
  category: NonJsFileCategory,
  count: number,
  sampleName?: string
): { badge: string; title: string; subtitle: string } {
  const quoted = sampleName ? `「${truncateName(sampleName)}」` : count > 1 ? `这 ${count} 个文件` : '当前文件'

  switch (category) {
    case 'archive':
      return {
        badge: '压缩包需先解压',
        title: '暂不支持直接拖入压缩包',
        subtitle: sampleName
          ? `请先解压 ${quoted}，再将其中的 .js 插件文件拖入窗口安装`
          : '请先将压缩包内的 .js 插件脚本解压出来，再拖入窗口安装'
      }
    case 'audio':
      return {
        badge: '检测到音频文件',
        title: '此处仅支持安装 .js 插件脚本',
        subtitle: sampleName
          ? `${quoted} 是音频文件；如需导入本地歌曲，请前往左侧「本地」页面扫描目录`
          : '如需添加本地音乐，请前往左侧「本地」页面导入目录'
      }
    case 'image':
      return {
        badge: '检测到图片文件',
        title: '图片无法作为插件安装',
        subtitle: `${quoted} 不是插件脚本，仅支持拖入 .js 格式的澜音插件文件`
      }
    case 'video':
      return {
        badge: '检测到视频文件',
        title: '视频文件无法作为插件安装',
        subtitle: '插件快捷拖入仅接受构建完成的 .js 脚本文件'
      }
    case 'json':
      return {
        badge: '检测到 JSON 配置',
        title: '请拖入构建后的 .js 插件产物',
        subtitle: sampleName
          ? `${quoted} 为配置或清单文件，请拖入打包生成的 .js 插件文件（如 dist/plugin.js）`
          : 'ceru.plugin.json 清单无法直接安装，请拖入构建产物 .js 文件'
      }
    case 'source_code':
      return {
        badge: '检测到未编译源码',
        title: '请先构建为 .js 插件文件',
        subtitle: sampleName
          ? `${quoted} 为源码文件，请运行插件构建命令后拖入 dist 目录下的 .js 产物`
          : 'TypeScript / Vue 源码需先编译打包为单文件 .js 插件后再拖入'
      }
    case 'folder':
      return {
        badge: '检测到文件夹',
        title: '暂不支持直接拖入整个文件夹',
        subtitle: sampleName
          ? `请打开文件夹 ${quoted}，将其中的 .js 插件脚本文件拖入窗口`
          : '请打开文件夹后，选中其中的 .js 插件文件拖入安装'
      }
    default:
      return {
        badge: '文件格式不支持',
        title: '仅支持 .js 格式的插件文件',
        subtitle: sampleName
          ? `${quoted} 不是 .js 插件脚本，请拖入有效的澜音 .js 插件文件`
          : '当前拖入的文件类型不受支持，移出窗口或松手即可取消'
      }
  }
}

function truncateName(name: string, maxLen = 28): string {
  const clean = String(name || '').trim()
  if (clean.length <= maxLen) return clean
  const dot = clean.lastIndexOf('.')
  if (dot > 0 && clean.length - dot <= 8) {
    const ext = clean.slice(dot)
    const keep = Math.max(8, maxLen - ext.length - 1)
    return `${clean.slice(0, keep)}…${ext}`
  }
  return `${clean.slice(0, maxLen - 1)}…`
}

/**
 * Classifies live `DataTransfer.items` during `dragenter` / `dragover` BEFORE drop
 * so the user immediately gets proactive visual feedback for both `.js` and non-`.js` files.
 */
export function classifyHoverDragItems(
  rawItems: ArrayLike<{ kind: string; type: string; webkitGetAsEntry?: () => { isDirectory?: boolean } | null }> | null | undefined
): HoverDragClassification {
  const fileItems = Array.from(rawItems ?? []).filter((item) => item.kind === 'file')
  const totalCount = fileItems.length

  if (totalCount === 0) {
    return {
      status: 'ready',
      totalCount: 0,
      jsCandidateCount: 0,
      nonJsCount: 0,
      badge: '插件快捷导入',
      title: '松开即可安装澜音插件',
      subtitle: '支持拖入单个或多个 .js 插件脚本，松手后将打开安全确认'
    }
  }

  let jsCount = 0
  let unknownCount = 0
  const nonJsCategories: NonJsFileCategory[] = []

  for (const item of fileItems) {
    let entryIsDir = false
    try {
      entryIsDir = Boolean(item.webkitGetAsEntry?.()?.isDirectory)
    } catch {
      entryIsDir = false
    }
    if (entryIsDir) {
      nonJsCategories.push('folder')
      continue
    }

    const kind = classifyMimeDuringHover(item.type)
    if (kind === 'js') jsCount++
    else if (kind === 'unknown') unknownCount++
    else nonJsCategories.push(kind)
  }

  const jsCandidateCount = jsCount + unknownCount
  const nonJsCount = nonJsCategories.length

  // All dragged files are clearly non-JS! Show proactive warning right while hovering!
  if (jsCandidateCount === 0 && nonJsCount > 0) {
    const primary = nonJsCategories[0]
    const copy = buildInvalidCopy(primary, nonJsCount)
    return {
      status: 'invalid',
      totalCount,
      jsCandidateCount: 0,
      nonJsCount,
      primaryNonJsCategory: primary,
      ...copy
    }
  }

  // Mixed batch: contains at least 1 JS candidate AND at least 1 known non-JS file
  if (jsCandidateCount > 0 && nonJsCount > 0) {
    return {
      status: 'mixed',
      totalCount,
      jsCandidateCount,
      nonJsCount,
      primaryNonJsCategory: nonJsCategories[0],
      badge: `智能筛选 · 共 ${totalCount} 个项目`,
      title: '松开仅导入其中的 .js 插件',
      subtitle: `已识别 ${jsCandidateCount} 个候选脚本，其余 ${nonJsCount} 个非 .js 文件将自动忽略`
    }
  }

  // Pure JS / candidate batch
  return {
    status: 'ready',
    totalCount,
    jsCandidateCount,
    nonJsCount: 0,
    badge: totalCount > 1 ? `批量导入 · 已识别 ${totalCount} 个文件` : '插件快捷导入 · 已就绪',
    title: totalCount > 1 ? `松开安装这 ${totalCount} 个插件脚本` : '松开即可安装澜音插件',
    subtitle: '支持 v2 / v3 .js 插件包，松手后将先校验信息并弹窗确认'
  }
}

function classifyRejectedExtension(entry: DroppedFileEntry): NonJsFileCategory {
  if (entry.isDirectory) return 'folder'
  const name = String(entry.name || '').trim()
  const lower = name.toLowerCase()
  const mime = String(entry.type || '').toLowerCase()

  // Heuristic for OS folder when webkitGetAsEntry wasn't available: no extension, empty MIME, size 0 or 4096
  if (!mime && !/\.[a-z0-9]{1,10}$/i.test(name) && (entry.size === 0 || entry.size === 4096)) {
    return 'folder'
  }
  if (/\.(?:zip|rar|7z|tar|gz|tgz|bz2|xz)$/i.test(lower) || ARCHIVE_MIME_SET.has(mime)) {
    return 'archive'
  }
  if (/\.(?:mp3|flac|wav|ogg|m4a|aac|ape|wma|opus|ncm|qmc\w*)$/i.test(lower) || mime.startsWith('audio/')) {
    return 'audio'
  }
  if (/\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(lower) || mime.startsWith('image/')) {
    return 'image'
  }
  if (/\.(?:mp4|mkv|webm|mov|avi|flv)$/i.test(lower) || mime.startsWith('video/')) {
    return 'video'
  }
  if (/\.json5?$/i.test(lower) || mime === 'application/json') {
    return 'json'
  }
  if (/\.(?:ts|tsx|jsx|mjs|cjs|vue|svelte)$/i.test(lower)) {
    return 'source_code'
  }
  return 'other'
}

/**
 * Classifies actual dropped files on `drop` using exact filenames and directory flags.
 */
export function classifyDroppedFiles(entries: readonly DroppedFileEntry[]): DroppedFilesClassification {
  const validNames: string[] = []
  const rejected: DroppedFileEntry[] = []

  for (const entry of entries) {
    if (!entry.isDirectory && /\.js$/i.test(entry.name)) {
      validNames.push(entry.name)
    } else {
      rejected.push(entry)
    }
  }

  if (validNames.length > 0) {
    return {
      validNames,
      ignoredCount: rejected.length,
      accepted: true,
      badge: validNames.length > 1 ? `正在导入 ${validNames.length} 个插件` : '正在解析插件文件',
      title: validNames.length > 1 ? '正在准备插件安装队列…' : `正在读取「${truncateName(validNames[0])}」`,
      subtitle:
        rejected.length > 0
          ? `已自动跳过 ${rejected.length} 个非 .js 项目，即将打开安装确认窗口`
          : '即将打开插件信息与权限确认弹窗'
    }
  }

  const firstRejected = rejected[0]
  const category = firstRejected ? classifyRejectedExtension(firstRejected) : 'other'
  const copy = buildInvalidCopy(category, rejected.length, firstRejected?.name)

  return {
    validNames: [],
    ignoredCount: rejected.length,
    accepted: false,
    category,
    ...copy
  }
}
