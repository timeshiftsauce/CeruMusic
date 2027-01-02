import { ipcRenderer, webUtils } from 'electron'
import type { PackId } from '@common/karaoke'
import type { HotkeyConfigPayload } from '@common/types/hotkeys'

// Custom APIs for renderer
export const desktopApi = {
  karaoke: {
    status: () => ipcRenderer.invoke('karaoke:status'),
    download: (id: PackId) => ipcRenderer.invoke('karaoke:download', id),
    pause: (id: PackId) => ipcRenderer.invoke('karaoke:pause', id),
    cancel: (id: PackId, keepRecord?: boolean) => ipcRenderer.invoke('karaoke:cancel', id, keepRecord),
    forget: (id: PackId) => ipcRenderer.invoke('karaoke:forget', id),
    openLocation: (id: PackId) => ipcRenderer.invoke('karaoke:open-location', id),
    remove: (id: PackId) => ipcRenderer.invoke('karaoke:remove', id),
    fileSize: (url: string) => ipcRenderer.invoke('karaoke:file-size', url),
    readFile: (url: string, start: number, end: number) => ipcRenderer.invoke('karaoke:read-file', url, start, end),
    release: () => ipcRenderer.invoke('karaoke:release'),
    separate: (id: PackId, samples: Float32Array[], sampleRate: number) =>
      ipcRenderer.invoke('karaoke:separate', id, samples, sampleRate),
    subscribe: (callback: (state: import('../common/karaoke').ModelDownload) => void) => {
      const listener = (_: Electron.IpcRendererEvent, state: import('../common/karaoke').ModelDownload) => callback(state)
      ipcRenderer.on('karaoke:state', listener)
      return () => ipcRenderer.removeListener('karaoke:state', listener)
    }
  },
  musicDataRepair: {
    inspect: () => ipcRenderer.invoke('music:repair-inspect'),
    begin: (storage: Record<string, string | null>, restoreMissing: boolean) =>
      ipcRenderer.invoke('music:repair-begin', storage, restoreMissing),
    finish: () => ipcRenderer.invoke('music:repair-finish'),
    rollback: () => ipcRenderer.invoke('music:repair-rollback'),
    rollbackComplete: () => ipcRenderer.invoke('music:repair-rollback-complete'),
    openBackup: () => ipcRenderer.invoke('music:repair-open-backup')
  },
  deepLinks: {
    pending: (): Promise<import('../common/types/deepLink').QueuedDeepLink[]> =>
      ipcRenderer.invoke('deeplink:pending'),
    acknowledge: (sequence: number) => ipcRenderer.invoke('deeplink:ack', sequence),
    onChanged: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('deeplink:changed', handler)
      return () => ipcRenderer.removeListener('deeplink:changed', handler)
    }
  },
  // 窗口控制方法
  minimize: () => {
    console.log('preload: 发送 window-minimize 事件')
    ipcRenderer.send('window-minimize')
  },
  /** 窗口后台状态（最小化 / 隐藏到托盘）—— 渲染层据此暂停高开销动画与渲染 */
  getWindowBackgroundState: (): Promise<boolean> => ipcRenderer.invoke('app:get-window-background'),
  onWindowBackgroundChange: (callback: (isBackground: boolean) => void): (() => void) => {
    const handler = (_: Electron.IpcRendererEvent, value: boolean): void => callback(!!value)
    ipcRenderer.on('app-window-background', handler)
    return () => ipcRenderer.removeListener('app-window-background', handler)
  },
  // 阻止系统息屏
  powerSaveBlocker: {
    start: () => ipcRenderer.invoke('power-save-blocker:start'),
    stop: () => ipcRenderer.invoke('power-save-blocker:stop')
  },
  maximize: () => {
    console.log('preload: 发送 window-maximize 事件')
    ipcRenderer.send('window-maximize')
  },
  close: () => {
    console.log('preload: 发送 window-close 事件')
    ipcRenderer.send('window-close')
  },
  setMiniMode: (isMini: boolean) => {
    console.log('preload: 发送 window-mini-mode 事件，isMini:', isMini)
    ipcRenderer.send('window-mini-mode', isMini)
  },
  /** 把主窗口拉到前台 —— 系统通知点击时用,主进程会处理 show/restore/focus */
  show: () => {
    ipcRenderer.send('window-show')
  },
  toggleFullscreen: () => ipcRenderer.send('window-toggle-fullscreen'),
  /** 监听主进程原生全屏状态变化 */
  onFullscreenChanged: (callback: (isFullscreen: boolean) => void) => {
    const handler = (_: Electron.IpcRendererEvent, value: boolean) => callback(value)
    ipcRenderer.on('app-fullscreen-changed', handler)
    ipcRenderer.send('window:request-fullscreen-state')
    return () => ipcRenderer.removeListener('app-fullscreen-changed', handler)
  },
  onMusicCtrl: (callback: (event: Electron.IpcRendererEvent, ...args: any[]) => void) => {
    // 音乐控制
    const handler = (event: Electron.IpcRendererEvent) => callback(event)
    ipcRenderer.on('music-control', handler)
    return () => ipcRenderer.removeListener('music-control', handler)
  },
  // 音乐相关方法
  music: {
    requestSdk: async (api: string, args: any) => {
      const result = await ipcRenderer.invoke('service-music-sdk-request', api, args)
      if (result?.__ceruMusicSdkError === true) throw new Error(String(result.message))
      return result
    },
    invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args)
  },
  //音源插件
  plugins: {
    marketState: (refresh = false) => ipcRenderer.invoke('plugin:market-state', refresh),
    marketReadme: (value: Pick<import('@common/pluginMarket').MarketEntry, 'id' | 'apiVersion' | 'sha256'>) => ipcRenderer.invoke('plugin:market-readme', value),
    marketPreferences: (value: import('@common/pluginMarket').MarketPreferences) => ipcRenderer.invoke('plugin:market-preferences', value),
    marketPreview: (key: string, value: import('@common/pluginMarket').MarketInstall) => ipcRenderer.invoke('plugin:market-preview', key, value),
    marketDismiss: (key: string) => ipcRenderer.invoke('plugin:market-dismiss', key),
    marketInstall: (key: string) => ipcRenderer.invoke('plugin:market-install', key),
    marketQuickUpdate: (value: import('@common/pluginMarket').MarketInstall) => ipcRenderer.invoke('plugin:market-quick-update', value),
    accountConnections: (pluginId:string,itemId:string,validate?:boolean) => ipcRenderer.invoke('plugin:account-connections',pluginId,itemId,validate),
    accountLikes: (pluginId:string,itemId:string,connection:string,enabled:boolean,ref?:import('@shiqianjiang/ceru-plugin-sdk').ResourceRef)=>ipcRenderer.invoke('plugin:account-likes',pluginId,itemId,connection,enabled,ref),
    accountCollection: (pluginId:string,itemId:string,capability:import('@shiqianjiang/ceru-plugin-sdk').AccountListCapability,connection:string,cursor?:string)=>ipcRenderer.invoke('plugin:account-collection',pluginId,itemId,capability,connection,cursor),
    cancelAccountQr: (pluginId:string,ticket:string) => ipcRenderer.invoke('plugin:account-qr-cancel',pluginId,ticket),
    accountChange: (pluginId:string,itemId:string,action:'login'|'switch'|'logout',connection?:string,method?:'form'|'qrcode'|'oauth'|'browser') => ipcRenderer.invoke('plugin:account-change',pluginId,itemId,action,connection,method),
    accountLogout: (pluginId: string, itemId: string) =>
      ipcRenderer.invoke('plugin:account-logout', pluginId, itemId),
    accountSummary: (pluginId: string, itemId: string) =>
      ipcRenderer.invoke('plugin:account-summary', pluginId, itemId),
    onAccountChanged: (callback: (event: { pluginId: string }) => void) => {
      const listener = (_event: any, value: { pluginId: string }) => callback(value)
      ipcRenderer.on('plugin:account-changed', listener)
      return () => ipcRenderer.removeListener('plugin:account-changed', listener)
    },
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    queueExternalFile: (filePath: string): Promise<{sequence: number}> => ipcRenderer.invoke('plugin:external:queue-file', filePath),
    prepareExternal: (sequence: number) => ipcRenderer.invoke('plugin:external:prepare', sequence),
    commitExternal: (sequence: number, format?: string) =>
      ipcRenderer.invoke('plugin:external:commit', sequence, format),
    discardExternal: (sequence: number) => ipcRenderer.invoke('plugin:external:discard', sequence),
    openPlaylistImportMenu: (pluginId: string, menuId: string) =>
      ipcRenderer.invoke('plugin:playlist-import-menu', pluginId, menuId),
    guestImport: (pluginId: string, adapterId: string, url?: string) =>
      ipcRenderer.invoke('plugin:guest-import', pluginId, adapterId, url),
    runtimeDiagnostics: (pluginId: string) => ipcRenderer.invoke('plugin:runtime-diagnostics', pluginId),
    guestList: (pluginId: string) => ipcRenderer.invoke('plugin:guest-list', pluginId),
    guestSelect: (pluginId: string, guestId: string | null) =>
      ipcRenderer.invoke('plugin:guest-select', pluginId, guestId),
    guestUpdate: (pluginId: string, guestId: string, url: string) =>
      ipcRenderer.invoke('plugin:guest-update', pluginId, guestId, url),
    guestRemove: (pluginId: string, guestId: string) =>
      ipcRenderer.invoke('plugin:guest-remove', pluginId, guestId),
    guestPermissions: (pluginId: string, guestId: string) =>
      ipcRenderer.invoke('plugin:guest-permissions', pluginId, guestId),
    guestSetPermissions: (pluginId: string, guestId: string, keys: string[]) =>
      ipcRenderer.invoke('plugin:guest-set-permissions', pluginId, guestId, keys),
    hookControls: (change?:import('../common/pluginHookControls').HookControlChange) => ipcRenderer.invoke('plugin:hook-controls',change),
    hookSnapshot: () => ipcRenderer.invoke('plugin:hook-snapshot'),
    trackLike: (id:string,input:unknown,location:string,owner?:{pluginId:string;providerId:string;id:string}|null) => ipcRenderer.invoke('plugin:track-like',id,input,location,owner),
    playlistCreate: (id:string,input:unknown) => ipcRenderer.invoke('plugin:playlist-create',id,input),
    playlistDelete: (id:string,input:unknown) => ipcRenderer.invoke('plugin:playlist-delete',id,input),
    playlistExport: (id:string,input:unknown) => ipcRenderer.invoke('plugin:playlist-export',id,input),
    playlistImport: (id:string,input:unknown) => ipcRenderer.invoke('plugin:playlist-import',id,input),
    windowClose: (id:string,location:'titlebar'|'shortcut') => ipcRenderer.invoke('plugin:window-close',id,location),
    replayDownload: (token:string)=>ipcRenderer.invoke('plugin:download-replay',token),
    shareCreate: (id:string,input:import('@shiqianjiang/ceru-plugin-sdk').OperationInputs['share.create'])=>ipcRenderer.invoke('plugin:share-create',id,input),
    systemOperation: (id:string,name:import('@shiqianjiang/ceru-plugin-sdk').SystemOperationName,input:unknown)=>ipcRenderer.invoke('plugin:system-operation',id,name,input),
    dispatchLink: (url:string)=>ipcRenderer.invoke('plugin:link-dispatch',url),
    playlistTracks: (id:string,name:'playlist.addTracks'|'playlist.removeTracks',input:unknown) => ipcRenderer.invoke('plugin:playlist-tracks',id,name,input),
    searchQuery: (input:import('@shiqianjiang/ceru-plugin-sdk').OperationInputs['search.query']) => ipcRenderer.invoke('plugin:search-query',input),
    searchSuggest: (input:import('@shiqianjiang/ceru-plugin-sdk').OperationInputs['search.suggest']) => ipcRenderer.invoke('plugin:search-suggest',input),
    searchResults: (input:import('@shiqianjiang/ceru-plugin-sdk').OperationInputs['search.results']) => ipcRenderer.invoke('plugin:search-results',input),
    onHookNames: (callback: (snapshot: {revision:number;names:string[]})=>void) => {
      const listener = (_event:any, snapshot:{revision:number;names:string[]}) => callback(snapshot)
      ipcRenderer.on('plugin:hooks-changed',listener)
      return () => ipcRenderer.removeListener('plugin:hooks-changed',listener)
    },
    runPlaybackOperation: (id:string,name:string,input:unknown,from?:string,system?:boolean) => ipcRenderer.invoke('plugin:run-playback-operation',id,name,input,from,system),
    onUI: (callback: (request: any) => void) => {
      const listener = (_event: any, request: any) => callback(request)
      ipcRenderer.on('plugin:ui', listener)
      return () => ipcRenderer.removeListener('plugin:ui', listener)
    },
    respondUI: (result: any) => ipcRenderer.invoke('plugin:ui-result', result),
    uiReady: (ready: boolean) => ipcRenderer.invoke('plugin:ui-ready', ready),
    guardRoute: (to:unknown,from:unknown,owner?:string) => ipcRenderer.invoke('plugin:guard-route',to,from,owner),
    routeCompleted: (to: unknown, from: unknown) => ipcRenderer.invoke('plugin:route-completed',to,from),
    reportEnvironment: (online: boolean, locale: string) => ipcRenderer.invoke('plugin:report-environment', online, locale),
    publishHostEvent: (event: string, value: unknown, pluginId?: string) =>
      ipcRenderer.invoke('plugin:publish-host-event', event, value, pluginId),
    onUICancel: (callback: (request: { id: string }) => void) => {
      const listener = (_event: any, request: { id: string }) => callback(request)
      ipcRenderer.on('plugin:ui-cancel', listener)
      return () => ipcRenderer.removeListener('plugin:ui-cancel', listener)
    },
    openSurface: (pluginId: string, surfaceId: string) =>
      ipcRenderer.invoke('plugin:open-surface', pluginId, surfaceId),
    skinChoice: (choice?: { pluginId: string; skinId: string } | null) => ipcRenderer.invoke('plugin:skin-choice', choice),
    regionChoice: (edit: import('@common/pluginSkin').RegionEdit) => ipcRenderer.invoke('plugin:region-choice', edit),
    skinSetting: (edit: import('@common/pluginSkin').SkinSettingEdit) => ipcRenderer.invoke('plugin:skin-setting', edit),
    mountSurface: (
      pluginId: string,
      surfaceId: string,
      slot?: string,
      section?: import('@common/pluginPlaylistContext').PlaylistSectionContext,
      region?: string,
      slotContext?: import('@common/pluginSlotContext').SlotMountContext
    ) =>
      ipcRenderer.invoke('plugin:mount-surface', pluginId, surfaceId, slot, section, region, slotContext),
    surfaceReady: (pluginId: string, surfaceId: string, sessionId: string) =>
      ipcRenderer.invoke('plugin:surface-ready', pluginId, surfaceId, sessionId),
    onSurfaceState: (callback: (event: any) => void) => {
      const listener = (_event: any, value: any) => callback(value)
      ipcRenderer.on('plugin:surface-state', listener)
      return () => ipcRenderer.removeListener('plugin:surface-state', listener)
    },
    surfaceAction: async (
      pluginId: string,
      surfaceId: string,
      sessionId: string,
      action: string,
      input: unknown
    ) => {
      const result = await ipcRenderer.invoke(
        'plugin:surface-action',
        pluginId,
        surfaceId,
        sessionId,
        action,
        input
      )
      if (result.cancelled) {
        const error = new Error('插件页面已关闭')
        error.name = 'AbortError'
        throw error
      }
      return result.value
    },
    drawerAction: (
      pluginId: string,
      surfaceId: string,
      sessionId: string,
      index: number,
      values: Record<string, unknown>
    ) => ipcRenderer.invoke('plugin:drawer-action', pluginId, surfaceId, sessionId, index, values),
    closeDrawer: (pluginId: string, surfaceId: string, sessionId: string) =>
      ipcRenderer.invoke('plugin:drawer-close', pluginId, surfaceId, sessionId),
    strictMode:(enabled?:boolean):Promise<boolean>=>ipcRenderer.invoke('plugin:strict-mode',enabled),
    devState:()=>ipcRenderer.invoke('plugin:dev-state'),
    setDevMode:(enabled:boolean)=>ipcRenderer.invoke('plugin:dev-mode',enabled),
    addDevFile:()=>ipcRenderer.invoke('plugin:dev-add'),
    removeDevFile:(file:string)=>ipcRenderer.invoke('plugin:dev-remove',file),
    onDevReloaded:(callback:()=>void)=>{const listener=()=>callback();ipcRenderer.on('plugin:dev-reloaded',listener);return ()=>ipcRenderer.off('plugin:dev-reloaded',listener)},
    musicSources: () => ipcRenderer.invoke('plugin:music-sources'),
    guardProviderSelection: (id:string, pluginId:string, providerId:string, source:string|null, provider:string|null) => ipcRenderer.invoke('plugin:guard-provider-selection',id,pluginId,providerId,source,provider),
    cancelProviderSelection: (id:string) => ipcRenderer.invoke('plugin:cancel-provider-selection',id),
    evaluatePageVisibility: (pluginId: string, entryId: string, source: string | null, provider: string | null, kind: 'page' | 'provider' = 'page') => ipcRenderer.invoke('plugin:evaluate-page-visibility',pluginId,entryId,source,provider,kind),
    contributions: () => ipcRenderer.invoke('plugin:contributions'),
    restoreEnabled: () => ipcRenderer.invoke('plugin:restore-enabled'),
    setActive: (pluginId: string | null) => ipcRenderer.invoke('plugin:set-active', pluginId),
    setProviderOwner: (source: string, pluginId: string | null) =>
      ipcRenderer.invoke('plugin:set-provider-owner', source, pluginId),
    setCapabilityOwner: (source: string, capability: string, pluginId: string | null) =>
      ipcRenderer.invoke('plugin:set-capability-owner', source, capability, pluginId),
    setEnabled: (pluginId: string, enabled: boolean) =>
      ipcRenderer.invoke('plugin:set-enabled', pluginId, enabled),
    updateLocal: (pluginId: string) => ipcRenderer.invoke('plugin:update-local', pluginId),
    updateFromUrl: (pluginId: string, url: string) =>
      ipcRenderer.invoke('plugin:update-url', pluginId, url),
    onChanged: (callback: (change?: any) => void) => {
      const listener = (_event: any, change?: any) => callback(change)
      ipcRenderer.on('plugin:changed', listener)
      return () => ipcRenderer.removeListener('plugin:changed', listener)
    },
    importerTracks: (pluginId: string, importerId: string, input: any) =>
      ipcRenderer.invoke('plugin:importer-tracks', pluginId, importerId, input),
    selectAndAddPlugin: (type: 'lx' | 'cr') =>
      ipcRenderer.invoke('service-plugin-selectAndAddPlugin', type),
    downloadAndAddPlugin: (url: string, type: 'lx' | 'cr', targetPluginId?: string) =>
      ipcRenderer.invoke('service-plugin-downloadAndAddPlugin', url, type, targetPluginId),
    addPlugin: (pluginCode: string, pluginName: string, targetPluginId?: string) =>
      ipcRenderer.invoke('service-plugin-addPlugin', pluginCode, pluginName, targetPluginId),
    getPluginById: (id: string) => ipcRenderer.invoke('service-plugin-getPluginById', id),
    loadAllPlugins: () => ipcRenderer.invoke('service-plugin-loadAllPlugins'),
    uninstallPlugin: (pluginId: string) =>
      ipcRenderer.invoke('service-plugin-uninstallPlugin', pluginId),
    getPluginLog: (pluginId: string) => ipcRenderer.invoke('service-plugin-getPluginLog', pluginId),
    // 服务插件相关
    getPluginType: (pluginId: string) =>
      ipcRenderer.invoke('service-plugin-getPluginType', pluginId),
    getConfigSchema: (pluginId: string) =>
      ipcRenderer.invoke('service-plugin-getConfigSchema', pluginId),
    getConfig: (pluginId: string) => ipcRenderer.invoke('service-plugin-getConfig', pluginId),
    getPermissions: (pluginId: string) =>
      ipcRenderer.invoke('service-plugin-getPermissions', pluginId),
    getDescriptor: (pluginId: string) => ipcRenderer.invoke('service-plugin-getDescriptor', pluginId),
    savePermissions: (pluginId: string, permissions: string[]) =>
      ipcRenderer.invoke('service-plugin-savePermissions', pluginId, permissions),
    saveConfig: (pluginId: string, config: Record<string, any>) =>
      ipcRenderer.invoke('service-plugin-saveConfig', pluginId, config),
    testConnection: (pluginId: string) =>
      ipcRenderer.invoke('service-plugin-testConnection', pluginId),
    getPlaylists: (pluginId: string) => ipcRenderer.invoke('service-plugin-getPlaylists', pluginId),
    getPlaylistSongs: (pluginId: string, playlistId: string) =>
      ipcRenderer.invoke('service-plugin-getPlaylistSongs', pluginId, playlistId),
    importToLocal: (pluginId: string, playlistId: string, playlistName?: string) =>
      ipcRenderer.invoke('service-plugin-importToLocal', pluginId, playlistId, playlistName),
    getServiceLyric: (pluginId: string, songInfo: any) =>
      ipcRenderer.invoke('service-plugin-getServiceLyric', pluginId, songInfo),
    onDeepLinkAdd: (
      callback: (payload: { url: string; type: 'lx' | 'cr'; targetPluginId?: string }) => void
    ) => {
      const handler = (
        _: any,
        payload: { url: string; type: 'lx' | 'cr'; targetPluginId?: string }
      ) => callback(payload)
      ipcRenderer.on('plugin-add-link', handler)
      return () => ipcRenderer.removeListener('plugin-add-link', handler)
    }
  },
  // 澜音内置 Agent 与兼容 AI 接口
  ai: {
    ask: (prompt: string) => ipcRenderer.invoke('ai-ask', prompt),
    startDialogStream: (payload: {
      streamId?: string
      prompt: string
      system?: string
      temperature?: number
      maxOutputChars?: number
    }): Promise<{ streamId: string; model: string }> =>
      ipcRenderer.invoke('ai:plugin-dialog-start', payload),
    cancelDialogStream: (streamId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('ai:plugin-dialog-cancel', streamId),
    onDialogStreamEvent: (
      callback: (event: {
        streamId: string
        type: 'start' | 'delta' | 'finish' | 'error'
        delta?: string
        text?: string
        model?: string
        error?: string
      }) => void
    ) => {
      const listener = (_event: Electron.IpcRendererEvent, data: any) => callback(data)
      ipcRenderer.on('ai:plugin-dialog-event', listener)
      return () => ipcRenderer.removeListener('ai:plugin-dialog-event', listener)
    }
  },
  agent: {
    getConfig: (): Promise<import('@common/agent/types').AgentConfig> =>
      ipcRenderer.invoke('agent:get-config'),
    updateConfig: (
      patch: Partial<import('@common/agent/types').AgentConfig>
    ): Promise<import('@common/agent/types').AgentConfig> =>
      ipcRenderer.invoke('agent:update-config', patch),
    migrateLegacyConfig: (legacy: {
      provider?: string
      apiKey?: string
      baseURL?: string
      model?: string
    }): Promise<import('@common/agent/types').AgentConfig> =>
      ipcRenderer.invoke('agent:migrate-legacy-config', legacy),
    testConnection: (
      draft?: Partial<import('@common/agent/types').AgentConfig>
    ): Promise<{ ok: boolean; latencyMs: number; reply?: string; error?: string }> =>
      ipcRenderer.invoke('agent:test-connection', draft),
    getReasoningProfile: (
      draft?: Partial<import('@common/agent/types').AgentConfig>
    ): Promise<import('@common/agent/types').AgentReasoningProfile> =>
      ipcRenderer.invoke('agent:get-reasoning-profile', draft),
    listModels: (
      draft?: Partial<import('@common/agent/types').AgentConfig>,
      force?: boolean
    ): Promise<import('@common/agent/types').AgentModelListResult> =>
      ipcRenderer.invoke('agent:list-models', draft, force),
    listTools: (): Promise<import('@common/agent/types').AgentToolDescriptor[]> =>
      ipcRenderer.invoke('agent:list-tools'),
    setToolPolicy: (
      toolName: string,
      policy: import('@common/agent/types').ToolApprovalPolicy | null
    ): Promise<import('@common/agent/types').AgentToolDescriptor[]> =>
      ipcRenderer.invoke('agent:set-tool-policy', toolName, policy),
    listSkills: (): Promise<import('@common/agent/types').AgentSkill[]> =>
      ipcRenderer.invoke('agent:list-skills'),
    saveSkill: (
      input: import('@common/agent/types').AgentSkillInput
    ): Promise<import('@common/agent/types').AgentSkill[]> =>
      ipcRenderer.invoke('agent:save-skill', input),
    toggleSkill: (
      skillId: string,
      enabled: boolean
    ): Promise<import('@common/agent/types').AgentSkill[]> =>
      ipcRenderer.invoke('agent:toggle-skill', skillId, enabled),
    deleteSkill: (skillId: string): Promise<import('@common/agent/types').AgentSkill[]> =>
      ipcRenderer.invoke('agent:delete-skill', skillId),
    listSessions: (): Promise<import('@common/agent/types').AgentSessionSummary[]> =>
      ipcRenderer.invoke('agent:list-sessions'),
    getSession: (sessionId: string): Promise<import('@common/agent/types').AgentSession | null> =>
      ipcRenderer.invoke('agent:get-session', sessionId),
    createSession: (title?: string): Promise<import('@common/agent/types').AgentSession> =>
      ipcRenderer.invoke('agent:create-session', title),
    deleteSession: (
      sessionId: string
    ): Promise<import('@common/agent/types').AgentSessionSummary[]> =>
      ipcRenderer.invoke('agent:delete-session', sessionId),
    clearSessions: (): Promise<import('@common/agent/types').AgentSessionSummary[]> =>
      ipcRenderer.invoke('agent:clear-sessions'),
    getWelcome: (payload?: {
      liveContext?: import('@common/agent/types').AgentLiveContextSnapshot | null
      force?: boolean
    }): Promise<import('@common/agent/types').AgentWelcomeDigest> =>
      ipcRenderer.invoke('agent:get-welcome', payload),
    sendMessage: (payload: {
      sessionId?: string
      prompt: string
      liveContext?: import('@common/agent/types').AgentLiveContextSnapshot | null
      authToken?: string
      apiBaseUrl?: string
      managedModelName?: string
      managedSearchEnabled?: boolean
    }): Promise<{ runId: string; sessionId: string; messageId: string }> =>
      ipcRenderer.invoke('agent:send-message', payload),
    cancelRun: (runId?: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('agent:cancel-run', runId),
    resolveApproval: (
      decision: import('@common/agent/types').AgentApprovalDecision
    ): Promise<{ ok: boolean }> => ipcRenderer.invoke('agent:resolve-approval', decision),
    resolveUserInput: (
      submission: import('@common/agent/types').AgentUserInputSubmission
    ): Promise<{ ok: boolean }> => ipcRenderer.invoke('agent:resolve-user-input', submission),
    onStreamEvent: (
      callback: (event: import('@common/agent/types').AgentStreamEvent) => void
    ): (() => void) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: import('@common/agent/types').AgentStreamEvent
      ) => callback(data)
      ipcRenderer.on('agent:stream-event', listener)
      return () => ipcRenderer.removeListener('agent:stream-event', listener)
    },
    onRendererToolRequest: (
      callback: (req: import('@common/agent/types').RendererToolInvokeRequest) => void
    ): (() => void) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        req: import('@common/agent/types').RendererToolInvokeRequest
      ) => callback(req)
      ipcRenderer.on('agent:invoke-renderer-tool', listener)
      return () => ipcRenderer.removeListener('agent:invoke-renderer-tool', listener)
    },
    respondRendererTool: (res: import('@common/agent/types').RendererToolInvokeResponse): void => {
      ipcRenderer.send('agent:renderer-tool-response', res)
    },
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('agent:open-external', url)
  },
  // 窗口关闭请求监听（Ctrl+W / Alt+F4）
  windowClose: {
    onRequest: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('window-close-requested', handler)
      return () => ipcRenderer.removeListener('window-close-requested', handler)
    }
  },
  // 设置同步 API：把 closeToTray 等渲染端配置同步到主进程
  settings: {
    syncCloseToTray: (value: boolean) => {
      ipcRenderer.send('settings:sync-close-to-tray', value)
    },
    getCloseToTray: () => ipcRenderer.invoke('settings:get-close-to-tray'),
    // 网络代理设置：读取 / 保存并立即生效 / 连通性测试
    getNetworkProxy: () => ipcRenderer.invoke('settings:get-network-proxy'),
    setNetworkProxy: (config: any) => ipcRenderer.invoke('settings:set-network-proxy', config),
    testNetworkProxy: (config: any) => ipcRenderer.invoke('settings:test-network-proxy', config),
    getTrustSystemCertificates: () => ipcRenderer.invoke('settings:get-trust-system-certificates'),
    setTrustSystemCertificates: (value: boolean) =>
      ipcRenderer.invoke('settings:set-trust-system-certificates', value)
  },
  // 音频缓存管理
  musicCache: {
    getInfo: () => ipcRenderer.invoke('music-cache:get-info'),
    clear: () => ipcRenderer.invoke('music-cache:clear'),
    getSize: () => ipcRenderer.invoke('music-cache:get-size'),
    getPolicy: () => ipcRenderer.invoke('music-cache:get-policy'),
    setPolicy: (policy: { maxBytes?: number; maxQuality?: string }) =>
      ipcRenderer.invoke('music-cache:set-policy', policy),
    enforceLimit: () => ipcRenderer.invoke('music-cache:enforce-limit'),
    getCoverFile: (songCacheKey: string) =>
      ipcRenderer.invoke('music-cache:get-cover-file', songCacheKey),
    putCoverFile: (songCacheKey: string, data: ArrayBuffer, ext: string) =>
      ipcRenderer.invoke('music-cache:put-cover-file', songCacheKey, data, ext),
    invalidateCoverFile: (songCacheKey: string) =>
      ipcRenderer.invoke('music-cache:invalidate-cover', songCacheKey)
  },
  // 文件读取
  file: {
    readFile: (path: string) => ipcRenderer.invoke('fs:read-file', path)
  },

  // 下载管理
  download: {
    getTasks: () => ipcRenderer.invoke('download:get-tasks'),
    pauseTask: (taskId: string) => ipcRenderer.invoke('download:pause-task', taskId),
    resumeTask: (taskId: string) => ipcRenderer.invoke('download:resume-task', taskId),
    cancelTask: (taskId: string) => ipcRenderer.invoke('download:cancel-task', taskId),
    deleteTask: (taskId: string, deleteFile: boolean = false) =>
      ipcRenderer.invoke('download:delete-task', taskId, deleteFile),
    pauseAllTasks: () => ipcRenderer.invoke('download:pause-all-tasks'),
    resumeAllTasks: () => ipcRenderer.invoke('download:resume-all-tasks'),
    retryTask: (taskId: string) => ipcRenderer.invoke('download:retry-task', taskId),
    setMaxConcurrent: (max: number) => ipcRenderer.invoke('download:set-max-concurrent', max),
    getMaxConcurrent: () => ipcRenderer.invoke('download:get-max-concurrent'),
    clearTasks: (type: 'queue' | 'completed' | 'failed' | 'all') =>
      ipcRenderer.invoke('download:clear-tasks', type),
    validateFiles: () => ipcRenderer.invoke('download:validate-files'),
    openFileLocation: (filePath: string) =>
      ipcRenderer.invoke('download:open-file-location', filePath),
    onTaskAdded: (callback: (event: Electron.IpcRendererEvent, task: any) => void) => {
      ipcRenderer.on('download:task-added', callback)
      return () => ipcRenderer.removeListener('download:task-added', callback)
    },
    onTaskProgress: (callback: (event: Electron.IpcRendererEvent, task: any) => void) => {
      ipcRenderer.on('download:task-progress', callback)
      return () => ipcRenderer.removeListener('download:task-progress', callback)
    },
    onTaskStatusChanged: (callback: (event: Electron.IpcRendererEvent, task: any) => void) => {
      ipcRenderer.on('download:task-status-changed', callback)
      return () => ipcRenderer.removeListener('download:task-status-changed', callback)
    },
    onTaskCompleted: (callback: (event: Electron.IpcRendererEvent, task: any) => void) => {
      ipcRenderer.on('download:task-completed', callback)
      return () => ipcRenderer.removeListener('download:task-completed', callback)
    },
    onTaskError: (callback: (event: Electron.IpcRendererEvent, task: any) => void) => {
      ipcRenderer.on('download:task-error', callback)
      return () => ipcRenderer.removeListener('download:task-error', callback)
    },
    onTaskDeleted: (callback: (event: Electron.IpcRendererEvent, taskId: string) => void) => {
      ipcRenderer.on('download:task-deleted', callback)
      return () => ipcRenderer.removeListener('download:task-deleted', callback)
    },
    onTasksReset: (callback: (event: Electron.IpcRendererEvent, tasks: any[]) => void) => {
      ipcRenderer.on('download:tasks-reset', callback)
      return () => ipcRenderer.removeListener('download:tasks-reset', callback)
    }
  },

  // 歌单管理 API
  songList: {
    replaceSongs: (id: string, songs: any[]) =>
      ipcRenderer.invoke('songlist:replace-songs', id, songs),
    // === 歌单管理 ===
    create: (name: string, description?: string, source?: string, meta?: Record<string, any>) =>
      ipcRenderer.invoke('songlist:create', name, description, source, meta),
    getAll: () => ipcRenderer.invoke('songlist:get-all'),
    getById: (hashId: string) => ipcRenderer.invoke('songlist:get-by-id', hashId),
    delete: (hashId: string) => ipcRenderer.invoke('songlist:delete', hashId),
    batchDelete: (hashIds: string[]) => ipcRenderer.invoke('songlist:batch-delete', hashIds),
    edit: (hashId: string, updates: any) => ipcRenderer.invoke('songlist:edit', hashId, updates),
    updateCover: (hashId: string, coverImgUrl: string) =>
      ipcRenderer.invoke('songlist:update-cover', hashId, coverImgUrl),
    search: (keyword: string, source?: string) =>
      ipcRenderer.invoke('songlist:search', keyword, source),
    getStatistics: () => ipcRenderer.invoke('songlist:get-statistics'),
    exists: (hashId: string) => ipcRenderer.invoke('songlist:exists', hashId),

    // === 歌曲管理 ===
    addSongs: (hashId: string, songs: any[]) =>
      ipcRenderer.invoke('songlist:add-songs', hashId, songs),
    removeSong: (hashId: string, songmid: string | number) =>
      ipcRenderer.invoke('songlist:remove-song', hashId, songmid),
    removeSongs: (hashId: string, songmids: (string | number)[]) =>
      ipcRenderer.invoke('songlist:remove-songs', hashId, songmids),
    clearSongs: (hashId: string) => ipcRenderer.invoke('songlist:clear-songs', hashId),
    getSongs: (hashId: string) => ipcRenderer.invoke('songlist:get-songs', hashId),
    getSongCount: (hashId: string) => ipcRenderer.invoke('songlist:get-song-count', hashId),
    hasSong: (hashId: string, songmid: string | number) =>
      ipcRenderer.invoke('songlist:has-song', hashId, songmid),
    getSong: (hashId: string, songmid: string | number) =>
      ipcRenderer.invoke('songlist:get-song', hashId, songmid),
    searchSongs: (hashId: string, keyword: string) =>
      ipcRenderer.invoke('songlist:search-songs', hashId, keyword),
    getSongStatistics: (hashId: string) =>
      ipcRenderer.invoke('songlist:get-song-statistics', hashId),
    validateIntegrity: (hashId: string) =>
      ipcRenderer.invoke('songlist:validate-integrity', hashId),
    repairData: (hashId: string) => ipcRenderer.invoke('songlist:repair-data', hashId),
    forceSave: (hashId: string) => ipcRenderer.invoke('songlist:force-save', hashId),
    reorderSongs: (hashId: string, songmids: (string | number)[]) =>
      ipcRenderer.invoke('songlist:reorder-songs', hashId, songmids),
    moveSong: (hashId: string, songmid: string | number, toIndex: number) =>
      ipcRenderer.invoke('songlist:move-song', hashId, songmid, toIndex),

    // 喜欢歌单ID持久化
    getFavoritesId: () => ipcRenderer.invoke('songlist:get-favorites-id'),
    setFavoritesId: (id: string) => ipcRenderer.invoke('songlist:set-favorites-id', id)
  },

  getUserConfig: () => ipcRenderer.invoke('get-user-config'),

  hotkeys: {
    get: () => ipcRenderer.invoke('hotkeys:get'),
    set: (payload: HotkeyConfigPayload) => ipcRenderer.invoke('hotkeys:set', payload)
  },

  // 自动更新相关
  autoUpdater: {
    checkForUpdates: () => ipcRenderer.invoke('auto-updater:check-for-updates'),
    downloadUpdate: (mode?: 'differential' | 'full', mirror?: string) =>
      ipcRenderer.invoke('auto-updater:download-update', mode, mirror),
    /** 探测更新镜像速度 → [{ url, ms }]（按 ms 升序，失败的已剔除） */
    probeMirrors: (mirrors?: string[]) =>
      ipcRenderer.invoke('auto-updater:probe-mirrors', mirrors),
    quitAndInstall: () => ipcRenderer.invoke('auto-updater:quit-and-install'),
    getDownloadedPath: (updateInfo?: any) =>
      ipcRenderer.invoke('auto-updater:get-downloaded-path', updateInfo),

    // 监听更新事件
    onCheckingForUpdate: (callback: () => void) => {
      ipcRenderer.on('auto-updater:checking-for-update', callback)
    },
    onUpdateAvailable: (callback: () => void) => {
      ipcRenderer.on('auto-updater:update-available', callback)
    },
    onUpdateNotAvailable: (callback: () => void) => {
      ipcRenderer.on('auto-updater:update-not-available', callback)
    },
    onDownloadProgress: (callback: (progress: any) => void) => {
      ipcRenderer.on('auto-updater:download-progress', (_, progress) => callback(progress))
    },
    onUpdateDownloaded: (callback: () => void) => {
      ipcRenderer.on('auto-updater:update-downloaded', callback)
    },
    onError: (callback: (error: string) => void) => {
      ipcRenderer.on('auto-updater:error', (_, error) => callback(error))
    },
    onDownloadStarted: (callback: (updateInfo: any) => void) => {
      ipcRenderer.on('auto-updater:download-started', (_, updateInfo) => callback(updateInfo))
    },
    onDifferentialFallback: (callback: (info: { reason: string }) => void) => {
      ipcRenderer.on('auto-updater:differential-fallback', (_, info) => callback(info))
    },

    // 移除所有监听器
    removeAllListeners: () => {
      ipcRenderer.removeAllListeners('auto-updater:checking-for-update')
      ipcRenderer.removeAllListeners('auto-updater:update-available')
      ipcRenderer.removeAllListeners('auto-updater:update-not-available')
      ipcRenderer.removeAllListeners('auto-updater:download-started')
      ipcRenderer.removeAllListeners('auto-updater:download-progress')
      ipcRenderer.removeAllListeners('auto-updater:update-downloaded')
      ipcRenderer.removeAllListeners('auto-updater:error')
      ipcRenderer.removeAllListeners('auto-updater:differential-fallback')
    }
  },
  ping: (callbaack: Function) => ipcRenderer.on('song-ended', () => callbaack()),
  pingService: {
    start: () => {
      ipcRenderer.send('startPing')
      console.log('eventStart')
    },
    stop: () => {
      ipcRenderer.send('stopPing')
    }
  },

  // 目录设置相关
  directorySettings: {
    getDirectories: () => ipcRenderer.invoke('directory-settings:get-directories'),
    selectCacheDir: () => ipcRenderer.invoke('directory-settings:select-cache-dir'),
    selectDownloadDir: () => ipcRenderer.invoke('directory-settings:select-download-dir'),
    saveDirectories: (directories: any) =>
      ipcRenderer.invoke('directory-settings:save-directories', directories),
    resetDirectories: () => ipcRenderer.invoke('directory-settings:reset-directories'),
    openDirectory: (dirPath: string) =>
      ipcRenderer.invoke('directory-settings:open-directory', dirPath),
    getDirectorySize: (dirPath: string) =>
      ipcRenderer.invoke('directory-settings:get-directory-size', dirPath)
  },

  // 本地音乐管理
  localMusic: {
    onTagsChanged: (
      callback: (event: import('../common/types/localMusicMetadata').LocalMusicTagsChanged) => void
    ) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        data: import('../common/types/localMusicMetadata').LocalMusicTagsChanged
      ) => callback(data)
      ipcRenderer.on('local-music:tags-changed', handler)
      return () => ipcRenderer.removeListener('local-music:tags-changed', handler)
    },
    selectDirs: () => ipcRenderer.invoke('local-music:select-dirs'),
    scan: async (dirs: string[]) => {
      const res = await ipcRenderer.invoke('local-music:scan', dirs)
      if (typeof res === 'string') {
        try {
          return JSON.parse(res)
        } catch {
          return []
        }
      }
      return Array.isArray(res) ? res : []
    },
    writeTags: (filePath: string, songInfo: any, tagWriteOptions: any) =>
      ipcRenderer.invoke('local-music:write-tags', { filePath, songInfo, tagWriteOptions }),
    getDirs: () => ipcRenderer.invoke('local-music:get-dirs'),
    setDirs: (dirs: string[]) => ipcRenderer.invoke('local-music:set-dirs', dirs),
    getList: () => ipcRenderer.invoke('local-music:get-list'),
    getUrlById: (id: string | number) => ipcRenderer.invoke('local-music:get-url', id),
    readAnalysisAudio: (url: string) => ipcRenderer.invoke('local-music:read-analysis-audio', url),
    clearIndex: () => ipcRenderer.invoke('local-music:clear-index'),
    getCoverBase64: async (trackId: string) => {
      try {
        return await ipcRenderer.invoke('local-music:get-cover', trackId)
      } catch (e: any) {
        return ''
      }
    },
    getCoversBase64: async (trackIds: string[]) => {
      try {
        return await ipcRenderer.invoke('local-music:get-covers', trackIds)
      } catch (e: any) {
        return {}
      }
    },
    getTags: async (songmid: string, includeLyrics: boolean = true) => {
      try {
        return await ipcRenderer.invoke('local-music:get-tags', songmid, includeLyrics)
      } catch (e: any) {
        return null
      }
    },
    getLyric: async (songmid: string) => {
      try {
        return await ipcRenderer.invoke('local-music:get-lyric', songmid)
      } catch (e: any) {
        return ''
      }
    },
    onScanProgress: (callback: (processed: number, total: number) => void) => {
      const handler = (_event: any, data: { processed: number; total: number }) =>
        callback(data.processed, data.total)
      ipcRenderer.on('local-music:scan-progress', handler)
      return () => ipcRenderer.removeListener('local-music:scan-progress', handler)
    },
    onScanFinished: (callback: (resList: any[]) => void) => {
      const handler = (_event: any, resList: any[]) => callback(resList)
      ipcRenderer.on('local-music:scan-finished', handler)
      return () => ipcRenderer.removeListener('local-music:scan-finished', handler)
    },
    removeScanProgress: () => {
      ipcRenderer.removeAllListeners('local-music:scan-progress')
    },
    removeScanFinished: () => {
      ipcRenderer.removeAllListeners('local-music:scan-finished')
    },
    batchMatch: (songmids: string[]) => ipcRenderer.invoke('local-music:batch-match', songmids),
    onBatchMatchProgress: (
      callback: (processed: number, total: number, matched: number) => void
    ) => {
      const handler = (_event: any, data: { processed: number; total: number; matched: number }) =>
        callback(data.processed, data.total, data.matched)
      ipcRenderer.on('local-music:batch-match-progress', handler)
      return () => ipcRenderer.removeListener('local-music:batch-match-progress', handler)
    },
    onBatchMatchFinished: (callback: (res: any) => void) => {
      const handler = (_event: any, res: any) => callback(res)
      ipcRenderer.on('local-music:batch-match-finished', handler)
      return () => ipcRenderer.removeListener('local-music:batch-match-finished', handler)
    },
    removeBatchMatchListeners: () => {
      ipcRenderer.removeAllListeners('local-music:batch-match-progress')
      ipcRenderer.removeAllListeners('local-music:batch-match-finished')
    }
  },

  // 插件通知相关
  pluginNotice: {
    onPluginNotice(callback: (data: string) => any) {
      function listener(_: any, data: any) {
        callback(data)
      }
      ipcRenderer.on('plugin-notice', listener)
      return () => ipcRenderer.removeListener('plugin-notice', listener)
    },
    onPluginThrottle(
      callback: (data: { pluginId: string; reason: string; duration?: number }) => void
    ) {
      function listener(_: any, data: any) {
        callback(data)
      }
      ipcRenderer.on('plugin-throttle', listener)
      return () => ipcRenderer.removeListener('plugin-throttle', listener)
    },
    onPluginDisabled(callback: (data: { pluginId: string; reason: string }) => void) {
      function listener(_: any, data: any) {
        callback(data)
      }
      ipcRenderer.on('plugin-disabled', listener)
      return () => ipcRenderer.removeListener('plugin-disabled', listener)
    }
  },
  // 系统音频采集
  systemAudio: {
    prepareCapture: async () => {
      return ipcRenderer.invoke('system-audio:prepare-capture')
    },
    getDefaultScreenSourceId: async () => {
      return ipcRenderer.invoke('system-audio:get-default-source-id')
    },
    getAllScreenSourceIds: async () => {
      // 暂时保留这个或者也迁移到主进程，目前主要用 getDefaultScreenSourceId
      return []
    }
  },
  // 歌曲分享
  share: {
    exportPlaylistResolver: (sources: string[]) =>
      ipcRenderer.invoke('share:playlist-resolver:export', sources),
    exportResolver: (source: string, song: any) =>
      ipcRenderer.invoke('share:resolver:export', source, song),
    createDescriptor: (source: string, song: any) =>
      ipcRenderer.invoke('share:descriptor:create', source, song),
    readDescriptor: (id: string) => ipcRenderer.invoke('share:descriptor:read', id),
    getPluginCodeAndMd5: (
      pluginId: string
    ): Promise<{ code: string; md5: string; type: 'cr' | 'lx' } | { error: string }> =>
      ipcRenderer.invoke('service-share-getPluginCodeAndMd5', pluginId)
  },
  clipboard: {
    /** 通过主进程读取系统剪贴板,绕过 renderer 焦点 / 权限限制 */
    readText: (): Promise<string> => ipcRenderer.invoke('clipboard:read-text')
  },
  /** 系统级通知(操作系统通知中心),用于全局快捷键等“窗口可能不在前台”的反馈 */
  systemNotification: {
    /** 返回 true 表示已发出;false 表示平台不支持或参数无效 */
    show: (title: string, body: string): Promise<boolean> =>
      ipcRenderer.invoke('system-notification:show', title, body)
  },
  /** 打开应用日志目录(主进程决定路径,不存在则先创建) */
  openLogsDirectory: (): Promise<{ success: boolean; path?: string; message?: string }> =>
    ipcRenderer.invoke('app:open-logs-directory'),
  /**
   * Windows 任务栏缩略图工具栏(Thumbnail Toolbar)桥
   * 主进程 thumbarService 实现按钮渲染 + cover overlay + tooltip,
   * 渲染端只需推送语义状态,所有平台分支在主进程处理。
   * 非 Windows 平台 setThumbarButtons 自动 no-op,渲染端无需判断。
   */
  thumbar: {
    setState: (state: {
      hasSong: boolean
      isPlaying: boolean
      isLiked: boolean
      songName: string
      singer: string
    }) => ipcRenderer.send('thumbar:set-state', state),
    setCover: (dataUrl: string | null) => ipcRenderer.send('thumbar:set-cover', dataUrl),
    /** 喜欢按钮点击回调 —— 主进程发 'thumbar:toggle-like' */
    onToggleLike: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('thumbar:toggle-like', handler)
      return () => ipcRenderer.removeListener('thumbar:toggle-like', handler)
    }
  },
  /**
   * 应用级窗口控件:窗口标题 + 任务栏/Dock 进度条
   * - setTitle: 启动时为软件名,有歌时为"歌名 - 歌手"(参考网易云/QQ音乐)
   * - setProgress: Windows 任务栏图标进度 + macOS Dock 进度;
   *   传入 [0,1] 显示;< 0 清除;{paused:true} 显示暂停态(黄色,Windows)
   */
  app: {
    setTitle: (title: string) => ipcRenderer.send('app:set-title', title),
    setProgress: (progress: number, options?: { paused?: boolean }) =>
      ipcRenderer.send('app:set-progress', progress, options || null)
  },
  /**
   * 系统媒体控件原生集成 (SMTC / MPRIS / NowPlayingInfoCenter) 桥。
   *
   * 与浏览器 mediaSession 的区别:封面以**原始字节**交给系统,
   * 因此系统卡片能显示高清封面(mediaSession 只能给 URL,会被二次压缩)。
   *
   * 渲染端应先 `isAvailable()` 探测;不可用时继续用 mediaSession。
   */
  emi: {
    isAvailable: (): Promise<boolean> => ipcRenderer.invoke('emi:is-available'),
    updateMetadata: (payload: {
      songName: string
      authorName: string
      albumName: string
      coverData?: Uint8Array | null
      ncmId?: number | null
      duration?: number | null
    }) => ipcRenderer.send('emi:update-metadata', payload),
    updatePlaybackStatus: (status: 'Playing' | 'Paused') =>
      ipcRenderer.send('emi:update-playback-status', status),
    updateTimeline: (payload: { currentTime: number; totalTime: number }) =>
      ipcRenderer.send('emi:update-timeline', payload),
    updatePlaybackRate: (rate: number) => ipcRenderer.send('emi:update-playback-rate', rate),
    updatePlayMode: (payload: { repeatMode: 'Track' | 'List' | 'None'; isShuffling: boolean }) =>
      ipcRenderer.send('emi:update-play-mode', payload),
    /** 系统媒体按键事件回调 —— 主进程发 'emi:media-event' */
    onMediaEvent: (
      callback: (event: {
        type:
          | 'Play'
          | 'Pause'
          | 'Stop'
          | 'NextSong'
          | 'PreviousSong'
          | 'TogglePlayPause'
          | 'ToggleShuffle'
          | 'ToggleRepeat'
          | 'SetRate'
          | 'SetVolume'
          | 'Seek'
        positionMs?: number | null
        rate?: number | null
        volume?: number | null
      }) => void
    ) => {
      const handler = (_event: unknown, payload: Parameters<typeof callback>[0]): void => {
        console.log('[emi-preload] 收到 emi:media-event:', payload)
        callback(payload)
      }
      ipcRenderer.on('emi:media-event', handler)
      return () => ipcRenderer.removeListener('emi:media-event', handler)
    }
  }
}

