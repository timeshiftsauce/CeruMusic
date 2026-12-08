import type { AgentSkill } from './types'

export interface ParseSkillMarkdownOptions {
  fallbackId: string
  builtin: boolean
  updatedAt?: number
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\n/g, '\n')
  }
  return trimmed
}

function quoteYamlScalar(value: string): string {
  const clean = value.replace(/\r?\n/g, ' ').trim()
  if (!clean) return '""'
  if (/[:#[\]{}&*!|>'"%@`,?]/.test(clean) || /^\s|\s$/.test(clean)) {
    return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  }
  return clean
}

function parseInlineYamlArray(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim()
  if (!inner) return []
  const result: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (quote) {
      if (ch === '\\' && i + 1 < inner.length) {
        current += inner[++i]
      } else if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === ',') {
      const val = unquoteYamlScalar(current)
      if (val) result.push(val)
      current = ''
    } else {
      current += ch
    }
  }
  const tail = unquoteYamlScalar(current)
  if (tail) result.push(tail)
  return result
}

/**
 * Parses standard Agent Skills `SKILL.md` (YAML frontmatter + Markdown body).
 * Supports inline scalars, YAML lists, and multi-line block scalars (`|` / `>`),
 * plus both camelCase (`alwaysActive`) and snake_case (`always_active`) keys.
 */
export function parseSkillMarkdown(
  rawMarkdown: string,
  options: ParseSkillMarkdownOptions
): AgentSkill & { order?: number } {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)

  const meta: Record<string, string | boolean | number | string[]> = {}
  let body = normalized.trim()

  if (match) {
    const lines = match[1].split('\n')
    body = match[2].trim()
    let activeArrayKey: string | null = null
    let activeBlockKey: { key: string; style: '|' | '>'; lines: string[] } | null = null

    const flushBlock = () => {
      if (!activeBlockKey) return
      const joined =
        activeBlockKey.style === '>'
          ? activeBlockKey.lines.map((l) => l.trim()).join(' ').replace(/\s+/g, ' ').trim()
          : activeBlockKey.lines.join('\n').trim()
      meta[activeBlockKey.key] = joined
      activeBlockKey = null
    }

    for (const line of lines) {
      if (activeBlockKey) {
        if (!line.trim()) {
          activeBlockKey.lines.push('')
          continue
        }
        if (/^\s+/.test(line)) {
          activeBlockKey.lines.push(line.replace(/^\s{1,4}/, ''))
          continue
        }
        flushBlock()
      }

      if (!line.trim() || line.trim().startsWith('#')) continue

      const listItemMatch = line.match(/^\s*-\s+(.*)$/)
      if (listItemMatch && activeArrayKey) {
        const arr = (meta[activeArrayKey] as string[]) ?? []
        const item = unquoteYamlScalar(listItemMatch[1])
        if (item) arr.push(item)
        meta[activeArrayKey] = arr
        continue
      }

      const kvMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/)
      if (!kvMatch) {
        activeArrayKey = null
        continue
      }

      const key = kvMatch[1].trim()
      const rawVal = kvMatch[2].trim()

      if (rawVal === '|' || rawVal === '>-' || rawVal === '>' || rawVal === '|-') {
        activeArrayKey = null
        activeBlockKey = {
          key,
          style: rawVal.startsWith('>') ? '>' : '|',
          lines: []
        }
        continue
      }

      if (!rawVal) {
        activeArrayKey = key
        meta[key] = []
        continue
      }

      activeArrayKey = null
      if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
        meta[key] = parseInlineYamlArray(rawVal)
      } else if (rawVal === 'true' || rawVal === 'false') {
        meta[key] = rawVal === 'true'
      } else if (/^-?\d+$/.test(rawVal)) {
        meta[key] = Number(rawVal)
      } else {
        meta[key] = unquoteYamlScalar(rawVal)
      }
    }

    flushBlock()
  }

  const rawName = typeof meta.name === 'string' ? meta.name.trim() : ''
  const rawTitle = typeof meta.title === 'string' ? meta.title.trim() : ''
  const isSlug = /^[a-z0-9][a-z0-9_-]*$/i.test(rawName)
  const id = (isSlug && rawName ? rawName : options.fallbackId).trim()
  const displayName = rawTitle || rawName || options.fallbackId
  const description =
    typeof meta.description === 'string' && meta.description.trim()
      ? meta.description.trim()
      : '技能扩展规范'

  const alwaysActive = Boolean(meta.alwaysActive ?? meta.always_active ?? false)
  const triggers = Array.isArray(meta.triggers)
    ? meta.triggers
    : Array.isArray(meta.keywords)
      ? meta.keywords
      : []

  return {
    id,
    name: displayName,
    description,
    icon: typeof meta.icon === 'string' && meta.icon.trim() ? meta.icon.trim() : 'sparkles',
    builtin: options.builtin,
    enabled: meta.enabled !== false,
    alwaysActive,
    triggers,
    examples: Array.isArray(meta.examples) ? meta.examples : [],
    content: body,
    updatedAt: options.updatedAt,
    ...(typeof meta.order === 'number' ? { order: meta.order } : {})
  }
}

export function serializeSkillMarkdown(skill: AgentSkill): string {
  const lines: string[] = ['---']
  lines.push(`name: ${quoteYamlScalar(skill.id)}`)
  lines.push(`title: ${quoteYamlScalar(skill.name)}`)
  lines.push(`description: ${quoteYamlScalar(skill.description || '自定义技能规范')}`)
  lines.push(`icon: ${quoteYamlScalar(skill.icon || 'sparkles')}`)
  lines.push(`alwaysActive: ${Boolean(skill.alwaysActive)}`)
  lines.push(`enabled: ${skill.enabled !== false}`)

  if (skill.triggers?.length) {
    lines.push('triggers:')
    for (const t of skill.triggers) {
      if (t.trim()) lines.push(`  - ${quoteYamlScalar(t)}`)
    }
  } else {
    lines.push('triggers: []')
  }

  if (skill.examples?.length) {
    lines.push('examples:')
    for (const ex of skill.examples) {
      if (ex.trim()) lines.push(`  - ${quoteYamlScalar(ex)}`)
    }
  }

  lines.push('---', '', skill.content.trim(), '')
  return lines.join('\n')
}

/**
 * High-precision progressive skill router:
 * - `alwaysActive` skills (e.g. external persona skill) are always loaded.
 * - Domain skills are scored by trigger match specificity and capped at top 2
 *   to prevent prompt bloat; remaining skills stay in the lightweight catalog for `skill_activate`.
 */
export function matchSkillsForPrompt(
  prompt: string,
  skills: AgentSkill[]
): {
  alwaysActive: AgentSkill[]
  matched: AgentSkill[]
  catalogOnly: AgentSkill[]
} {
  const enabled = skills.filter((s) => s.enabled)
  const normalized = prompt.toLowerCase()
  const alwaysActive: AgentSkill[] = []
  const scored: Array<{ skill: AgentSkill; score: number }> = []
  const unmatched: AgentSkill[] = []

  for (const skill of enabled) {
    if (skill.alwaysActive) {
      alwaysActive.push(skill)
      continue
    }

    let score = 0
    for (const kw of skill.triggers) {
      const clean = kw.trim().toLowerCase()
      if (!clean || clean.length < 2) continue
      if (normalized.includes(clean)) {
        // Longer / more specific multi-character phrases score higher
        score += clean.length >= 3 ? 3 : 1
      }
    }

    if (score > 0) {
      scored.push({ skill, score })
    } else {
      unmatched.push(skill)
    }
  }

  scored.sort((a, b) => b.score - a.score)
  const matched = scored.slice(0, 2).map((s) => s.skill)
  const overflow = scored.slice(2).map((s) => s.skill)

  return {
    alwaysActive,
    matched,
    catalogOnly: [...overflow, ...unmatched]
  }
}
