import { app } from 'electron'
import {
  HOST_API_VERSION,
  HOST_LOGIC_RUNTIME,
  evaluatePluginCompatibility,
  isValidSemver,
  requirementsFromEngines,
  type HostEnvironment
} from '@common/pluginCompatibility'
import pkg from '../../../../package.json'
import type { readInstalledArtifact } from './runtimes'

export function getHostEnvironment(): HostEnvironment {
  let rawVersion = pkg.version
  try {
    const electronVersion = app?.getVersion?.()
    if (typeof electronVersion === 'string' && isValidSemver(electronVersion)) {
      rawVersion = electronVersion
    }
  } catch {
    // Fallback to package.json version in non-Electron test environments
  }
  return {
    appVersion: rawVersion,
    hostApi: HOST_API_VERSION,
    logicRuntime: HOST_LOGIC_RUNTIME
  }
}

export function assertArtifactCompatible(parsed: ReturnType<typeof readInstalledArtifact>): void {
  if (parsed.runtime !== 3) return
  const manifest = parsed.header.manifest
  const requires = requirementsFromEngines(manifest.engines)
  const result = evaluatePluginCompatibility(requires, 3, getHostEnvironment())
  if (!result.compatible) {
    throw new Error(`当前澜音环境不满足该插件的版本要求：${result.reasons.join('；')}`)
  }
}
