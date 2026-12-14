import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('protractor art', () => {
  const file = join(__dirname, '../../public/quiz-tools/protractor.svg')
  const text = () => (existsSync(file) ? readFileSync(file, 'utf8') : '')

  it('is committed and no larger than 60 KB', () => {
    expect(existsSync(file)).toBe(true)
    expect(statSync(file).size).toBeLessThanOrEqual(60 * 1024)
  })

  it('carries only the degree numbers and four compass letters as text', () => {
    const nodes = [...text().matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1])
    const want = [
      ...Array.from({ length: 36 }, (_, i) => String(i * 10).padStart(3, '0')),
      'NE',
      'NW',
      'SE',
      'SW',
    ]
    expect(new Set(nodes)).toEqual(new Set(want))
  })

  it('has the generic title on line 2 and no hidden text, scripts, links or comments', () => {
    const t = text()
    expect(t.split('\n')[1]?.trim()).toBe('<title>Transparent square protractor, 128 mm</title>')
    for (const bad of [
      '<desc',
      '<metadata',
      '<!--',
      '<style',
      '<script',
      '<foreignObject',
      'href',
    ]) {
      expect(t).not.toContain(bad)
    }
  })

  it('keeps the 128 mm width', () => {
    expect(text()).toContain('width="128.0mm"')
  })
})

describe('chart tool sources', () => {
  const dir = join(
    __dirname,
    '../../app/app/quiz/session/_components/tools/figure-viewer/chart-tools',
  )
  const sources = (): string[] =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter((n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n))
          .map((n) => join(dir, n))
      : []

  it('uses no literal colours, amber, orange or animation', () => {
    const files = sources()
    expect(files.length).toBeGreaterThan(0)
    const offenders = files.filter((f) =>
      /#[0-9a-fA-F]{3,8}\b|rgba?\(|amber|orange|<animate/i.test(readFileSync(f, 'utf8')),
    )
    expect(offenders).toEqual([])
  })

  it('paints the handles from the tool-handle token', () => {
    const all = sources()
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n')
    expect(all).toContain('var(--tool-handle)')
  })
})

describe('rotate cursor art', () => {
  const file = join(__dirname, '../../public/quiz-tools/rotate-cursor.svg')
  const text = () => (existsSync(file) ? readFileSync(file, 'utf8') : '')

  it('is committed and no larger than 2 KB', () => {
    expect(existsSync(file)).toBe(true)
    expect(statSync(file).size).toBeLessThanOrEqual(2048)
  })

  it('is a 24 by 24 image with a viewBox and no text, scripts, links or foreign content', () => {
    const t = text()
    expect(t).toMatch(/<svg\b[^>]*\bwidth="24"/)
    expect(t).toMatch(/<svg\b[^>]*\bheight="24"/)
    expect(t).toMatch(/<svg\b[^>]*\bviewBox="/)
    for (const bad of ['<text', '<script', 'href', '<foreignObject']) {
      expect(t.includes(bad)).toBe(false)
    }
  })
})
