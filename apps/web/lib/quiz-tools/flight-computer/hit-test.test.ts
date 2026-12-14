import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { discAt, hitTest, isDraggable, type MaskKey, SIDE_DISCS, toDiscFrame } from './hit-test'

const KEYS: MaskKey[] = [
  'calc-rear',
  'calc-inner',
  'calc-cursor',
  'calc-center',
  'wind-rear',
  'wind-inner',
  'wind-overlay',
  'wind-center',
]
const hit = (k: MaskKey, x: number, y: number, r: number) => hitTest(k, { x, y }, r)

describe('hitTest', () => {
  const table: [number, number, Record<string, boolean>][] = [
    [
      0.5,
      0.5,
      {
        'wind-rear': true,
        'wind-inner': true,
        'wind-overlay': true,
        'wind-center': true,
        'calc-cursor': true,
        'calc-center': true,
      },
    ],
    [
      0.02,
      0.02,
      {
        'wind-rear': false,
        'wind-inner': false,
        'wind-overlay': false,
        'wind-center': false,
        'calc-cursor': false,
        'calc-center': false,
      },
    ],
    [
      0.5,
      0.1,
      {
        'wind-rear': true,
        'wind-inner': true,
        'wind-overlay': false,
        'wind-center': false,
        'calc-cursor': true,
        'calc-center': false,
      },
    ],
    [
      0.5,
      0.3,
      {
        'wind-rear': true,
        'wind-inner': true,
        'wind-overlay': true,
        'wind-center': false,
        'calc-cursor': true,
        'calc-center': false,
      },
    ],
  ]
  for (const [x, y, expected] of table) {
    it(`matches the mask fixtures at (${x}, ${y}) with no rotation`, () => {
      for (const [k, v] of Object.entries(expected)) {
        expect([k, hit(k as MaskKey, x, y, 0)]).toEqual([k, v])
      }
    })
  }

  it('follows the cursor mask as it rotates clockwise', () => {
    expect(hit('calc-cursor', 0.5, 0.2, 0)).toBe(true)
    for (const r of [90, 180, 270]) expect(hit('calc-cursor', 0.5, 0.2, r)).toBe(false)
    expect(hit('calc-cursor', 0.8, 0.5, 90)).toBe(true)
    expect(hit('calc-cursor', 0.8, 0.5, 0)).toBe(false)
    expect(hit('calc-cursor', 0.5, 0.8, 180)).toBe(true)
    expect(hit('calc-cursor', 0.2, 0.5, 270)).toBe(true)
  })

  it('hits the wind rear disc at its right edge', () => {
    expect(hit('wind-rear', 0.9, 0.5, 0)).toBe(true)
  })

  it('returns false for points outside the dial square', () => {
    expect(hit('wind-rear', -0.1, 0.5, 0)).toBe(false)
    expect(hit('wind-rear', 0.5, 1.5, 0)).toBe(false)
  })

  it('returns false for an unknown key', () => {
    expect(hit('nope' as MaskKey, 0.5, 0.5, 0)).toBe(false)
  })
})

describe('discAt', () => {
  it('returns the topmost wind disc under the point', () => {
    expect(discAt('wind', { x: 0.5, y: 0.5 }, {})).toBe('wind-center')
    expect(discAt('wind', { x: 0.5, y: 0.3 }, {})).toBe('wind-overlay')
    expect(discAt('wind', { x: 0.5, y: 0.1 }, {})).toBe('wind-inner')
    expect(discAt('wind', { x: 0.5, y: 0.02 }, {})).toBe('wind-rear')
  })

  it('returns null when no disc is hit', () => {
    expect(discAt('wind', { x: 0.02, y: 0.02 }, {})).toBe(null)
  })

  it('applies per-disc rotations on the calculator side', () => {
    expect(discAt('calculator', { x: 0.5, y: 0.1 }, {})).toBe('calc-cursor')
    expect(discAt('calculator', { x: 0.8, y: 0.5 }, { 'calc-cursor': 90 })).toBe('calc-cursor')
    expect(discAt('calculator', { x: 0.8, y: 0.5 }, {})).toBe('calc-inner')
  })
})

describe('SIDE_DISCS and isDraggable', () => {
  it('lists discs bottom to top per side', () => {
    expect(SIDE_DISCS.calculator).toEqual(['calc-rear', 'calc-inner', 'calc-cursor', 'calc-center'])
    expect(SIDE_DISCS.wind).toEqual(['wind-rear', 'wind-inner', 'wind-overlay', 'wind-center'])
  })

  it('makes every disc draggable except the centres', () => {
    expect(KEYS.filter((k) => !isDraggable(k))).toEqual(['calc-center', 'wind-center'])
  })
})

describe('toDiscFrame', () => {
  it('maps the dial centre to the origin at any rotation', () => {
    for (const r of [0, 90, 213]) {
      const p = toDiscFrame(0.5, 0.5, r)
      expect([p.x + 0, p.y + 0]).toEqual([0, 0])
    }
  })

  it('undoes a clockwise rotation about the centre', () => {
    const p = toDiscFrame(0.5, 0.2, 90)
    expect(p.x).toBeCloseTo(-0.3, 6)
    expect(p.y).toBeCloseTo(0, 6)
  })
})

describe('module purity', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('imports every lib module with atob, window and document unavailable and still hit-tests afterwards', async () => {
    const realAtob = globalThis.atob
    vi.resetModules()
    vi.stubGlobal('atob', () => {
      throw new Error('atob at import')
    })
    vi.stubGlobal('window', undefined)
    vi.stubGlobal('document', undefined)
    await import('../tools-state')
    await import('../figure-marks')
    await import('../clamp')
    const mod = await import('./hit-test')
    vi.stubGlobal('atob', realAtob)
    expect(mod.hitTest('wind-rear', { x: 0.5, y: 0.5 }, 0)).toBe(true)
  })
})

describe('shipped data', () => {
  const root = join(__dirname, '..')
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })

  it('masks.json holds eight 250px masks of 7813 bytes each', () => {
    const json = JSON.parse(readFileSync(join(__dirname, 'data', 'masks.json'), 'utf8')) as Record<
      string,
      { n: number; bits: string }
    >
    expect(Object.keys(json).sort()).toEqual([...KEYS].sort())
    for (const k of KEYS) {
      expect([k, json[k]!.n, Buffer.from(json[k]!.bits, 'base64').length]).toEqual([k, 250, 7813])
    }
  })

  it('contains no brand names anywhere under quiz-tools', () => {
    const files = walk(root)
    expect(files.length).toBeGreaterThan(0)
    const offenders = files.filter(
      (f) => /cr-?3|jeppesen/i.test(readFileSync(f, 'utf8')) && !f.endsWith('hit-test.test.ts'),
    )
    expect(offenders).toEqual([])
  })
})

describe('brand names in flight computer files', () => {
  const web = join(__dirname, '../../..')
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
  const BRAND = /cr-?3|jeppesen|\basa\b|pooley|\bpp-?1\b/i

  it('keeps brand names out of the public file names and the flight computer source folders', () => {
    const src = walk(join(web, 'app/app/quiz/session/_components/tools/flight-computer')).filter(
      (f) => !/\.test\.tsx?$/.test(f),
    )
    expect(src.length).toBeGreaterThan(0)
    const pub = walk(join(web, 'public/quiz-tools'))
    const offenders = [...src, ...pub].filter(
      (f) => BRAND.test(f) || (!f.endsWith('.webp') && BRAND.test(readFileSync(f, 'utf8'))),
    )
    expect(offenders).toEqual([])
  })
})

describe('brand names in chart tool files', () => {
  const web = join(__dirname, '../../..')
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
  const BRAND = /cr-?3|jeppesen|\basa\b|pooley|\bpp-?1\b/i

  it('keeps brand names out of the chart tool source folder and the protractor art', () => {
    const src = walk(
      join(web, 'app/app/quiz/session/_components/tools/figure-viewer/chart-tools'),
    ).filter((f) => !/\.test\.tsx?$/.test(f))
    expect(src.length).toBeGreaterThan(0)
    const art = join(web, 'public/quiz-tools/protractor.svg')
    expect(readFileSync(art, 'utf8')).toContain('<svg')
    const offenders = [...src, art].filter(
      (f) => BRAND.test(f) || BRAND.test(readFileSync(f, 'utf8')),
    )
    expect(offenders).toEqual([])
  })
})

describe('hitTest non-finite input', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each<[string, number, number, number]>([
    ['NaN x', Number.NaN, 0.5, 0],
    ['NaN y', 0.5, Number.NaN, 0],
    ['Infinity x', Number.POSITIVE_INFINITY, 0.5, 0],
    ['NaN rotation', 0.5, 0.5, Number.NaN],
    ['Infinity rotation', 0.5, 0.5, Number.POSITIVE_INFINITY],
  ])('returns false without decoding a mask for %s', (_n, x, y, rot) => {
    const spy = vi.spyOn(globalThis, 'atob')
    expect(hitTest('wind-rear', { x, y }, rot)).toBe(false)
    expect(spy).toHaveBeenCalledTimes(0)
  })

  it('still hits a finite point inside the disc', () => {
    expect(hitTest('wind-rear', { x: 0.5, y: 0.5 }, 0)).toBe(true)
  })
})
