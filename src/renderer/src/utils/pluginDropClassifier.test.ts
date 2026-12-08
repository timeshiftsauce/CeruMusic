import { describe, expect, test } from '@jest/globals'
import {
  classifyDroppedFiles,
  classifyHoverDragItems,
  isExternalOsFileDrag
} from './pluginDropClassifier'

describe('pluginDropClassifier (external OS drag guard & live file diagnostics)', () => {
  test('isExternalOsFileDrag rejects all internal DOM drags (<img>, links, text selections, custom app drags) and accepts real OS file drags', () => {
    // 1. Active internal drag session (dragstart fired inside CeruMusic window)
    expect(
      isExternalOsFileDrag(
        {
          types: ['Files'],
          items: [{ kind: 'file', type: 'text/javascript' }]
        },
        true
      )
    ).toBe(false)

    // 2. Chromium dragged <img> element (even from an iframe where window dragstart didn't bubble):
    // Chromium synthesizes 'Files' alongside 'text/html' and 'text/uri-list'
    expect(
      isExternalOsFileDrag(
        {
          types: ['text/uri-list', 'text/html', 'Files'],
          items: [
            { kind: 'string', type: 'text/uri-list' },
            { kind: 'string', type: 'text/html' },
            { kind: 'file', type: 'image/jpeg' }
          ]
        },
        false
      )
    ).toBe(false)

    // 3. Dragging selected text or links
    expect(
      isExternalOsFileDrag(
        {
          types: ['text/plain', 'text/uri-list'],
          items: [{ kind: 'string', type: 'text/plain' }]
        },
        false
      )
    ).toBe(false)

    // 4. Real Windows Explorer / macOS Finder file drag
    expect(
      isExternalOsFileDrag(
        {
          types: ['Files'],
          items: [{ kind: 'file', type: 'text/javascript' }]
        },
        false
      )
    ).toBe(true)

    expect(
      isExternalOsFileDrag(
        {
          types: ['Files', 'text/uri-list'],
          items: [{ kind: 'file', type: 'audio/mpeg' }]
        },
        false
      )
    ).toBe(true)
  })

  test('classifyHoverDragItems gives proactive live warnings for non-JS external files while hovering', () => {
    // Valid single JS file
    const singleJs = classifyHoverDragItems([{ kind: 'file', type: 'text/javascript' }])
    expect(singleJs.status).toBe('ready')
    expect(singleJs.jsCandidateCount).toBe(1)

    // Valid batch JS (including empty MIME fallback on Windows)
    const batchJs = classifyHoverDragItems([
      { kind: 'file', type: 'application/javascript' },
      { kind: 'file', type: '' }
    ])
    expect(batchJs.status).toBe('ready')
    expect(batchJs.totalCount).toBe(2)

    // Mixed JS + image/readme
    const mixed = classifyHoverDragItems([
      { kind: 'file', type: 'text/javascript' },
      { kind: 'file', type: 'text/markdown' },
      { kind: 'file', type: 'image/png' }
    ])
    expect(mixed.status).toBe('mixed')
    expect(mixed.jsCandidateCount).toBe(1)
    expect(mixed.nonJsCount).toBe(2)

    // Non-JS: Archive (.zip)
    const zipHover = classifyHoverDragItems([{ kind: 'file', type: 'application/x-zip-compressed' }])
    expect(zipHover.status).toBe('invalid')
    expect(zipHover.primaryNonJsCategory).toBe('archive')
    expect(zipHover.title).toContain('压缩包')

    // Non-JS: Audio (.mp3 / .flac) -> directs user to Local Music page
    const audioHover = classifyHoverDragItems([{ kind: 'file', type: 'audio/flac' }])
    expect(audioHover.status).toBe('invalid')
    expect(audioHover.primaryNonJsCategory).toBe('audio')
    expect(audioHover.subtitle).toContain('本地')

    // Non-JS: Image (.png / .jpg)
    const imgHover = classifyHoverDragItems([{ kind: 'file', type: 'image/jpeg' }])
    expect(imgHover.status).toBe('invalid')
    expect(imgHover.primaryNonJsCategory).toBe('image')

    // Non-JS: JSON manifest (ceru.plugin.json)
    const jsonHover = classifyHoverDragItems([{ kind: 'file', type: 'application/json' }])
    expect(jsonHover.status).toBe('invalid')
    expect(jsonHover.primaryNonJsCategory).toBe('json')
  })

  test('classifyDroppedFiles handles exact .js acceptance, mixed filtering, folders, TypeScript sources, and archives', () => {
    const ok = classifyDroppedFiles([
      { name: 'netease-source.js', type: 'text/javascript', size: 12000 },
      { name: 'README.md', type: 'text/markdown', size: 800 }
    ])
    expect(ok.accepted).toBe(true)
    expect(ok.validNames).toEqual(['netease-source.js'])
    expect(ok.ignoredCount).toBe(1)

    const folderDrop = classifyDroppedFiles([
      { name: 'my-plugin-folder', type: '', size: 0, isDirectory: true }
    ])
    expect(folderDrop.accepted).toBe(false)
    expect(folderDrop.category).toBe('folder')
    expect(folderDrop.subtitle).toContain('my-plugin-folder')

    const tsSourceDrop = classifyDroppedFiles([{ name: 'index.ts', type: '', size: 2048 }])
    expect(tsSourceDrop.accepted).toBe(false)
    expect(tsSourceDrop.category).toBe('source_code')

    const zipDrop = classifyDroppedFiles([{ name: 'ceru-plugin-v3.zip', type: '', size: 45000 }])
    expect(zipDrop.accepted).toBe(false)
    expect(zipDrop.category).toBe('archive')
  })
})
