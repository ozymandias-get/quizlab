import { CONFIG_VERSION } from '@electron/features/ai/aiConfigConstants'
import {
  finalizeStoredConfig,
  mergeConfig,
  migrateConfigMap,
  resolveConfigForHostname
} from '@electron/features/ai/aiConfigDomain'

import { describe, expect, it } from 'vitest'

describe('finalizeStoredConfig', () => {
  it('fills missing input from inputCandidates', () => {
    const result = finalizeStoredConfig(
      'example.com',
      {
        input: null,
        button: '#btn',
        inputCandidates: ['#a', '#b'],
        buttonCandidates: ['#btn']
      },
      { defaultHealth: 'ready' }
    )
    expect(result.input).toBe('#a')
  })

  it('fills missing button from buttonCandidates', () => {
    const result = finalizeStoredConfig(
      'example.com',
      {
        input: '#input',
        button: null,
        buttonCandidates: ['#x', '#y']
      },
      { defaultHealth: 'ready' }
    )
    expect(result.button).toBe('#x')
  })

  it('defaults submitMode to mixed and stamps CONFIG_VERSION', () => {
    const result = finalizeStoredConfig(
      'example.com',
      {
        input: '#input',
        button: '#button'
      },
      { defaultHealth: 'ready' }
    )
    expect(result.submitMode).toBe('mixed')
    expect(result.version).toBe(CONFIG_VERSION)
  })

  it('preserves existing submitMode', () => {
    const result = finalizeStoredConfig(
      'example.com',
      {
        input: '#input',
        button: '#button',
        submitMode: 'click'
      },
      { defaultHealth: 'ready' }
    )
    expect(result.submitMode).toBe('click')
  })

  it.each([
    ['the input', { input: null, button: '#button' }],
    ['the button', { input: '#input', button: null }]
  ])('sets health to needs_repick when %s is missing', (_label, config) => {
    const result = finalizeStoredConfig('example.com', config, { defaultHealth: 'ready' })
    expect(result.health).toBe('needs_repick')
  })

  it('includes timestamp when provided', () => {
    const ts = 1234567890
    const result = finalizeStoredConfig(
      'example.com',
      {
        input: '#input',
        button: '#button'
      },
      { defaultHealth: 'ready', timestamp: ts }
    )
    expect(result.timestamp).toBe(ts)
  })

  it('does not include timestamp when not provided', () => {
    const result = finalizeStoredConfig(
      'example.com',
      {
        input: '#input',
        button: '#button'
      },
      { defaultHealth: 'ready' }
    )
    expect(result.timestamp).toBeUndefined()
  })

  it('normalizes sourceHostname from hostname', () => {
    const result = finalizeStoredConfig(
      'EXAMPLE.COM',
      {
        input: '#input',
        button: '#button'
      },
      { defaultHealth: 'ready' }
    )
    expect(result.sourceHostname).toBe('example.com')
  })
})

describe('mergeConfig', () => {
  it('merges incoming into existing', () => {
    const result = mergeConfig({ input: '#old', button: '#old' }, { input: '#new' })
    expect(result.input).toBe('#new')
    expect(result.button).toBe('#old')
  })

  it('handles undefined existing', () => {
    const result = mergeConfig(undefined, { input: '#new', button: '#btn' })
    expect(result.input).toBe('#new')
    expect(result.button).toBe('#btn')
  })

  it('does not overwrite with undefined values', () => {
    const result = mergeConfig({ input: '#keep' }, { input: undefined })
    expect(result.input).toBe('#keep')
  })

  it('overwrites with null values', () => {
    const result = mergeConfig({ input: '#keep' }, { input: null as any })
    expect(result.input).toBeNull()
  })
})

describe('migrateConfigMap', () => {
  it('returns empty data and false changed for empty map', () => {
    const result = migrateConfigMap({})
    expect(result.data).toEqual({})
    expect(result.changed).toBe(false)
  })

  it('normalizes hostnames and marks changed', () => {
    const result = migrateConfigMap({
      'EXAMPLE.COM': {
        input: '#input',
        button: '#button',
        version: CONFIG_VERSION,
        health: 'ready'
      }
    })
    expect(result.changed).toBe(true)
    expect(result.data['example.com']).toBeDefined()
  })

  it('drops invalid hostnames', () => {
    const result = migrateConfigMap({
      '///invalid': { input: '#i', button: '#b' }
    })
    expect(result.changed).toBe(true)
    expect(Object.keys(result.data)).toHaveLength(0)
  })

  it('creates needs_repick config for invalid configs', () => {
    const result = migrateConfigMap({
      'example.com': { invalid: true } as any
    })
    expect(result.changed).toBe(true)
    expect(result.data['example.com'].health).toBe('needs_repick')
  })
})

describe('resolveConfigForHostname', () => {
  const configMap = {
    'gemini.google.com': { input: '#gemini', button: '#gbtn' } as any
  }

  it('returns exact match', () => {
    const result = resolveConfigForHostname(configMap, 'gemini.google.com')
    expect(result!.input).toBe('#gemini')
  })

  it.each([
    ['an unknown hostname', 'unknown.com'],
    ['an undefined hostname', undefined],
    ['an empty hostname', '']
  ])('returns null for %s', (_label, hostname) => {
    expect(resolveConfigForHostname(configMap, hostname)).toBeNull()
  })

  it('does not leak selectors from a sibling subdomain that shares canonical hostname', () => {
    const multiMap = {
      'aistudio.google.com': {
        input: '#aistudio',
        button: '#aibtn',
        canonicalHostname: 'google.com'
      } as any
    }
    expect(resolveConfigForHostname(multiMap, 'gemini.google.com')).toBeNull()
  })
})
