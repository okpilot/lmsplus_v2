import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DARK } from './colour-dark'
import { LIGHT } from './colour-light'
import { contrastRatio } from './contrast'

const INKS = [
  'ink-red',
  'ink-blue',
  'ink-green',
  'ink-black',
  'ink-magenta',
  'tool-handle',
] as const
const CHART_TINT = 'oklch(0.96 0.01 255)'
const WHITE = 'oklch(1 0 0)'
const get = (t: Record<string, string>, k: string): string => t[k] ?? ''

describe('chart tool tokens', () => {
  it.each(['tool-handle', 'tool-plastic', 'tool-steel'])(
    '%s is defined and identical in both themes',
    (name) => {
      expect(get(LIGHT, name)).not.toBe('')
      expect(get(DARK, name)).toBe(get(LIGHT, name))
    },
  )
})

describe('figure ink colours', () => {
  it.each(INKS)('%s has at least 3:1 contrast on white and on the chart tint', (name) => {
    const v = get(LIGHT, name)
    expect(v).not.toBe('')
    expect(contrastRatio(v, WHITE)).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(v, CHART_TINT)).toBeGreaterThanOrEqual(3)
  })

  it.each(INKS)('%s is the same in light and dark', (name) => {
    expect(get(LIGHT, name)).not.toBe('')
    expect(get(DARK, name)).toBe(get(LIGHT, name))
  })

  it('defines no halo token in either theme', () => {
    expect(Object.keys(LIGHT).filter((k) => k.includes('halo'))).toEqual([])
    expect(Object.keys(DARK).filter((k) => k.includes('halo'))).toEqual([])
    expect(readFileSync(resolve(__dirname, '../../app/tokens.css'), 'utf8')).not.toContain(
      'ink-halo',
    )
  })
})
