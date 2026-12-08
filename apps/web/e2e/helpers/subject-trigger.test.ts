import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const E2E_DIR = path.resolve(__dirname, '..')
const HELPER = path.join(__dirname, 'subject-trigger.ts')
const SELF = path.join(__dirname, 'subject-trigger.test.ts')

const TEST_ID_TOKEN = /(?<![\w/.-])subject-trigger(?![\w-])/

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p)
    return /\.(ts|tsx|mjs|js)$/.test(e.name) ? [p] : []
  })
}

function isCommentOnly(line: string): boolean {
  return /^\s*(\/\/|\/\*|\*)/.test(line)
}

function flags(line: string): boolean {
  return !isCommentOnly(line) && TEST_ID_TOKEN.test(line)
}

describe('subject-trigger e2e locator', () => {
  it('helper source exports subjectTrigger filtered to visible elements', () => {
    expect(existsSync(HELPER)).toBe(true)
    const src = readFileSync(HELPER, 'utf8')
    expect(src).toMatch(/export function subjectTrigger\(/)
    expect(src).toContain('visible: true')
    expect(src).toContain("getByTestId('tabpanel-new')")
    expect(src).toContain('pressed: true')
  })

  it('no e2e file spells the subject-trigger test id outside the helper', () => {
    const offenders = walk(E2E_DIR)
      .filter((f) => f !== HELPER && f !== SELF)
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .flatMap((line, i) => (flags(line) ? [`${path.relative(E2E_DIR, f)}:${i + 1}`] : [])),
      )
    expect(offenders).toEqual([])
  })

  it('guard ignores import paths and flags each test-id spelling', () => {
    expect(flags(`import { subjectTrigger } from './helpers/subject-trigger'`)).toBe(false)
    expect(flags(`import { subjectTrigger } from './subject-trigger'`)).toBe(false)
    expect(flags(`page.getByTestId('subject-trigger')`)).toBe(true)
    expect(flags(`page.locator('[data-testid="subject-trigger"]')`)).toBe(true)
    expect(flags('const id = `subject-trigger`')).toBe(true)
    expect(flags(`// page.getByTestId('subject-trigger')`)).toBe(false)
  })
})
