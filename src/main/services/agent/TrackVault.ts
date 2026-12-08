import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { AgentTrackPreview } from '@common/agent/types'
import { getQualityDisplayName } from '@common/utils/quality'
import { sortQualitiesHighToLow } from '@common/agent/toolNegotiation'

export interface TrackProviderCapabilityMeta {
  sourceName?: string
  pluginQualities?: readonly string[]
}

export type TrackProviderMetaResolver = (sourceId: string) => TrackProviderCapabilityMeta | undefined

/**
 * Deterministic LRU vault mapping collision-free content handles (`trk_a1b2c3d4`)
 * to full unmodified CeruMusic `SongList` objects, with optional disk persistence
 * so multi-turn track references survive process restarts.
 */
export class TrackVault {
  private readonly maxEntries = 1200
  private readonly maxPersistedEntries = 400
  private readonly byHandle = new Map<string, any>()
  private providerMetaResolver?: TrackProviderMetaResolver
  private persistFilePath: string | null = null
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private loadedFromDisk = false

  setProviderMetaResolver(resolver: TrackProviderMetaResolver): void {
    this.providerMetaResolver = resolver
  }

  bindPersistenceFile(filePath: string): void {
    if (this.persistFilePath === filePath && this.loadedFromDisk) return
    this.persistFilePath = filePath
    this.loadedFromDisk = true
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry && typeof entry.k === 'string' && entry.s && typeof entry.s === 'object') {
              this.byHandle.set(entry.k, entry.s)
            }
          }
        }
      }
    } catch {
      // Ignore corrupted cache file
    }
  }

  private schedulePersist(): void {
    if (!this.persistFilePath) return
    if (this.persistTimer) clearTimeout(this.persistTimer)
    const targetFile = this.persistFilePath
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      const entries = [...this.byHandle.entries()]
        .slice(-this.maxPersistedEntries)
        .map(([k, s]) => ({ k, s }))
      void fsPromises
        .mkdir(path.dirname(targetFile), { recursive: true })
        .then(() => fsPromises.writeFile(targetFile, JSON.stringify(entries), 'utf8'))
        .catch(() => {})
    }, 600)
  }

  private computeHandle(song: any): string {
    const source = String(song?.pluginResource?.providerId ?? song?.source ?? 'unknown')
    const id = String(
      song?.pluginResource?.id ??
        song?.songmid ??
        song?.hash ??
        song?.id ??
        `${song?.name || ''}-${song?.singer || ''}`
    )
    const digest = createHash('sha1').update(`${source}::${id}`).digest('hex').slice(0, 8)
    return `trk_${digest}`
  }

  register(
    song: any,
    metaOverride?: TrackProviderCapabilityMeta
  ): {
    trackKey: string
    preview: AgentTrackPreview
    llmRecord: Record<string, unknown>
  } {
    const cleanSong = JSON.parse(JSON.stringify(song))
    const handle = this.computeHandle(cleanSong)

    // Refresh LRU order
    this.byHandle.delete(handle)
    this.byHandle.set(handle, cleanSong)

    if (this.byHandle.size > this.maxEntries) {
      const oldestKey = this.byHandle.keys().next().value
      if (oldestKey) {
        this.byHandle.delete(oldestKey)
      }
    }
    this.schedulePersist()

    const sourceId = String(cleanSong.source ?? cleanSong.pluginResource?.providerId ?? '')
    const providerMeta = metaOverride ?? this.providerMetaResolver?.(sourceId)
    const pluginQualities = providerMeta?.pluginQualities ?? []

    const rawSongQualities: string[] = Array.isArray(cleanSong.types)
      ? cleanSong.types
          .map((t: any) => (typeof t === 'string' ? t : t?.type))
          .filter((t: unknown): t is string => typeof t === 'string' && Boolean(t.trim()))
      : []

    // Intersect track types with active plugin provider's declared qualities
    let effectiveQualities: string[] = []
    if (sourceId === 'local') {
      effectiveQualities = []
    } else if (pluginQualities.length > 0 && rawSongQualities.length > 0) {
      const hit = rawSongQualities.filter((q) => pluginQualities.includes(q))
      effectiveQualities = sortQualitiesHighToLow(
        hit.length > 0 ? hit : pluginQualities,
        pluginQualities
      )
    } else if (pluginQualities.length > 0) {
      effectiveQualities = sortQualitiesHighToLow(pluginQualities, pluginQualities)
    } else if (rawSongQualities.length > 0) {
      effectiveQualities = sortQualitiesHighToLow(rawSongQualities)
    }

    const preview: AgentTrackPreview = {
      songmid: String(cleanSong.songmid ?? cleanSong.id ?? ''),
      name: String(cleanSong.name ?? '未知歌曲'),
      singer: String(cleanSong.singer ?? '未知歌手'),
      albumName: cleanSong.albumName ? String(cleanSong.albumName) : undefined,
      source: sourceId,
      interval: cleanSong.interval ? String(cleanSong.interval) : undefined,
      img: cleanSong.img ? String(cleanSong.img) : undefined,
      ...(effectiveQualities.length ? { qualities: effectiveQualities } : {})
    }

    const highestQuality = effectiveQualities[0]
    const highestQualityLabel = highestQuality
      ? `${getQualityDisplayName(highestQuality)}(${highestQuality})`
      : undefined

    return {
      trackKey: handle,
      preview,
      llmRecord: {
        trackKey: handle,
        name: preview.name,
        singer: preview.singer,
        ...(preview.albumName ? { album: preview.albumName } : {}),
        source: preview.source,
        ...(providerMeta?.sourceName
          ? { sourceName: providerMeta.sourceName }
          : sourceId === 'local'
            ? { sourceName: '本地音乐' }
            : {}),
        ...(preview.interval ? { duration: preview.interval } : {}),
        ...(effectiveQualities.length
          ? {
              supportedQualities: effectiveQualities,
              highestSupportedQuality: highestQualityLabel
            }
          : {})
      }
    }
  }

  registerMany(songs: any[]): {
    trackKeys: string[]
    previews: AgentTrackPreview[]
    llmRecords: Record<string, unknown>[]
  } {
    const trackKeys: string[] = []
    const previews: AgentTrackPreview[] = []
    const llmRecords: Record<string, unknown>[] = []
    for (const song of songs) {
      if (!song || typeof song !== 'object') continue
      const item = this.register(song)
      trackKeys.push(item.trackKey)
      previews.push(item.preview)
      llmRecords.push(item.llmRecord)
    }
    return { trackKeys, previews, llmRecords }
  }

  resolve(trackKey: string): any | null {
    const found = this.byHandle.get(trackKey)
    return found ? JSON.parse(JSON.stringify(found)) : null
  }

  resolveMany(trackKeys: string[]): { songs: any[]; missing: string[] } {
    const songs: any[] = []
    const missing: string[] = []
    for (const key of trackKeys) {
      const song = this.resolve(key)
      if (song) songs.push(song)
      else missing.push(key)
    }
    return { songs, missing }
  }
}

export const trackVault = new TrackVault()
