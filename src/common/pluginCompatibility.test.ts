import { describe, expect, it } from '@jest/globals'
import {
  HOST_API_VERSION,
  HOST_LOGIC_RUNTIME,
  evaluatePluginCompatibility,
  isValidSemver,
  isValidSemverRange,
  parsePluginRequirements,
  requirementsFromEngines,
  satisfiesSemver,
  type HostEnvironment
} from './pluginCompatibility'

const currentHost: HostEnvironment = {
  appVersion: '2.7.0',
  hostApi: HOST_API_VERSION,
  logicRuntime: HOST_LOGIC_RUNTIME
}

describe('pluginCompatibility SemVer engine', () => {
  it('validates SemVer versions and ranges accurately', () => {
    expect(isValidSemver('2.7.0')).toBe(true)
    expect(isValidSemver('3.1.0-beta.2+build.9')).toBe(true)
    expect(isValidSemver('2.7')).toBe(false)
    expect(isValidSemver('banana')).toBe(false)

    for (const range of [
      '^3.0.0',
      '^3.1.0',
      '~2.7.0',
      '>=2.7.0',
      '>=2.6.0 <3.0.0',
      '2.5.0 - 2.8.0',
      '2.x',
      '^3.0.0 || ^4.0.0',
      '*'
    ]) {
      expect(isValidSemverRange(range)).toBe(true)
    }

    for (const bad of ['', 'banana', '>=invalid', '^3.0.0 ||', '1.2.3.4']) {
      expect(isValidSemverRange(bad)).toBe(false)
    }
  })

  it('evaluates caret, tilde, comparator sets, hyphen ranges, wildcards, and prereleases', () => {
    expect(satisfiesSemver('3.1.0', '^3.0.0')).toBe(true)
    expect(satisfiesSemver('3.1.0', '^3.1.0')).toBe(true)
    expect(satisfiesSemver('3.1.0', '^3.2.0')).toBe(false)
    expect(satisfiesSemver('0.2.5', '^0.2.3')).toBe(true)
    expect(satisfiesSemver('0.3.0', '^0.2.3')).toBe(false)
    expect(satisfiesSemver('2.7.4', '~2.7.0')).toBe(true)
    expect(satisfiesSemver('2.8.0', '~2.7.0')).toBe(false)
    expect(satisfiesSemver('2.7.0', '>=2.7.0 <3.0.0')).toBe(true)
    expect(satisfiesSemver('2.6.9', '>=2.7.0 <3.0.0')).toBe(false)
    expect(satisfiesSemver('2.7.0', '2.6.0 - 2.7.x')).toBe(true)
    expect(satisfiesSemver('2.8.0', '2.6.0 - 2.7.x')).toBe(false)
    expect(satisfiesSemver('4.1.0', '^3.0.0 || ^4.0.0')).toBe(true)
    // Prerelease rules match node-semver: only match when comparator shares tuple prerelease
    expect(satisfiesSemver('2.7.0-rc.1', '>=2.6.0')).toBe(false)
    expect(satisfiesSemver('2.7.0-rc.2', '>=2.7.0-rc.1')).toBe(true)
  })
})

describe('evaluatePluginCompatibility', () => {
  it('accepts compatible v3 and v2 plugins and generates clean badges', () => {
    const v3 = evaluatePluginCompatibility(
      { appVersion: '>=2.7.0', hostApi: '^3.1.0', logicRuntime: 'ceru-js@1' },
      3,
      currentHost
    )
    expect(v3.compatible).toBe(true)
    expect(v3.reasons).toEqual([])
    expect(v3.badges.map((b) => b.label)).toEqual(['澜音 >=2.7.0', 'API ^3.1.0'])

    const v2 = evaluatePluginCompatibility(undefined, 2, currentHost)
    expect(v2.compatible).toBe(true)
    expect(v2.checks).toEqual([])
  })

  it('rejects plugins requiring newer CeruMusic or Host API versions and fails closed on unknown ranges', () => {
    const newerApp = evaluatePluginCompatibility(
      { appVersion: '>=2.8.0', hostApi: '^3.0.0' },
      3,
      currentHost
    )
    expect(newerApp.compatible).toBe(false)
    expect(newerApp.shortReason).toBe('需升级澜音')
    expect(newerApp.reasons[0]).toContain('>=2.8.0')

    const newerKernel = evaluatePluginCompatibility({ hostApi: '^3.2.0' }, 3, currentHost)
    expect(newerKernel.compatible).toBe(false)
    expect(newerKernel.shortReason).toBe('内核版本不满足')
    expect(newerKernel.reasons[0]).toContain('^3.2.0')

    const unparseableFutureSyntax = evaluatePluginCompatibility(
      { appVersion: 'future-range:3' },
      3,
      currentHost
    )
    expect(unparseableFutureSyntax.compatible).toBe(false)
  })

  it('normalizes requirements deterministically and ignores unknown fields', () => {
    expect(
      JSON.stringify(
        parsePluginRequirements({
          logicRuntime: 'ceru-js@1',
          hostApi: ' ^3.0.0 ',
          appVersion: '>=2.7.0',
          unknownFutureKey: 42
        })
      )
    ).toBe(
      JSON.stringify({
        appVersion: '>=2.7.0',
        hostApi: '^3.0.0',
        logicRuntime: 'ceru-js@1'
      })
    )
    expect(parsePluginRequirements({})).toBeUndefined()
    expect(
      requirementsFromEngines({
        hostApi: '^3.1.0',
        logicRuntime: 'ceru-js@1',
        ceruMusic: '>=2.7.0'
      })
    ).toEqual({
      appVersion: '>=2.7.0',
      hostApi: '^3.1.0',
      logicRuntime: 'ceru-js@1'
    })
  })
})
