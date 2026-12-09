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

// Known limits:
// K1 expect(async function (): Promise<void> { ... }) around a click: not flagged
// K2 multi-line template literal holding expect( before a raw click: not flagged
// K3 regex or backtick name, getByText, hasText: not flagged
// K4 expect.soft( around, or a const holding, a mode-button locator: flagged
const MODE_BUTTON =
  /getByRole\(\s*(['"])button\1\s*,\s*\{[^}]*?name:\s*(['"])(Discovery|Study|Practice Exam)\2/g

const STRING_OR_COMMENT = /(['"`])(?:\\.|(?!\1)[^\\\n])*\1|\/\/[^\n]*|\/\*[\s\S]*?\*\//g

function blankComments(src: string): string {
  return src.replace(STRING_OR_COMMENT, (m) =>
    m.startsWith('//') || m.startsWith('/*') ? m.replace(/[^\n]/g, ' ') : m,
  )
}

function blankStrings(src: string): string {
  return src.replace(STRING_OR_COMMENT, (m) =>
    m.length > 1 && /^['"`]/.test(m) ? m[0] + m.slice(1, -1).replace(/[^\n]/g, ' ') + m.at(-1) : m,
  )
}

const OPENERS: Record<string, string> = { '(': ')', '{': '}', '[': ']' }
const CLOSERS: Record<string, string> = { ')': '(', '}': '{', ']': '[' }

function isExemptByEnclosure(blank: string, at: number): boolean {
  const depth: Record<string, number> = { '(': 0, '{': 0, '[': 0 }
  for (let i = at - 1; i >= 0; i--) {
    const ch = blank[i] ?? ''
    if (ch === '>' && blank[i - 1] === '=' && !depth['('] && !depth['{'] && !depth['['])
      return false
    const opened = CLOSERS[ch]
    if (opened) depth[opened] = (depth[opened] ?? 0) + 1
    else if (ch in OPENERS) {
      if ((depth[ch] ?? 0) > 0) depth[ch] = (depth[ch] ?? 0) - 1
      else {
        const before = blank.slice(0, i).trimEnd()
        if (ch === '(' && /(?<![\w$.])expect$/.test(before)) return true
        if (ch === '{' && (before.endsWith('=>') || before.endsWith(')'))) return false
      }
    }
  }
  return false
}

function scanModeButtons(src: string): number[] {
  const clean = blankComments(src)
  const blank = blankStrings(clean)
  return [...clean.matchAll(MODE_BUTTON)].flatMap((m) => {
    const at = m.index ?? 0
    return isExemptByEnclosure(blank, at) ? [] : [clean.slice(0, at).split('\n').length]
  })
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

  it('selectMode source clicks the mode button and awaits aria-pressed', () => {
    const src = readFileSync(HELPER, 'utf8')
    expect(src).toMatch(/export (async )?function selectMode\(/)
    expect(src).toContain('aria-pressed')
  })

  it('no e2e file clicks a quiz mode button outside selectMode (assertion lines excepted)', () => {
    const offenders = walk(E2E_DIR)
      .filter((f) => f !== HELPER && f !== SELF)
      .flatMap((f) =>
        scanModeButtons(readFileSync(f, 'utf8')).map((n) => `${path.relative(E2E_DIR, f)}:${n}`),
      )
    expect(offenders).toEqual([])
  })

  it('mode-button guard flags clicks and allows expect lines and comments', () => {
    expect(scanModeButtons(`await page.getByRole('button', { name: 'Study' }).click()`)).toEqual([
      1,
    ])
    expect(
      scanModeButtons(`const b = page.getByRole('button', { name: 'Practice Exam', exact: true })`),
    ).toEqual([1])
    expect(
      scanModeButtons(
        `await expect(page.getByRole('button', { name: 'Discovery' })).toBeVisible()`,
      ),
    ).toEqual([])
    expect(scanModeButtons(`// page.getByRole('button', { name: 'Study' })`)).toEqual([])
    expect(scanModeButtons(`page.getByRole('button', { name: 'Start' })`)).toEqual([])
  })

  it('guard ignores import paths and flags each test-id spelling', () => {
    expect(flags(`import { subjectTrigger } from './helpers/subject-trigger'`)).toBe(false)
    expect(flags(`import { subjectTrigger } from './subject-trigger'`)).toBe(false)
    expect(flags(`page.getByTestId('subject-trigger')`)).toBe(true)
    expect(flags(`page.locator('[data-testid="subject-trigger"]')`)).toBe(true)
    expect(flags('const id = `subject-trigger`')).toBe(true)
    expect(flags(`// page.getByTestId('subject-trigger')`)).toBe(false)
  })

  it('mode-button source scan flags multi-line, double-quoted and reordered locators and allows expect statements', () => {
    expect(
      scanModeButtons(`await page.getByRole('button', {\n  name: 'Study',\n}).click()`),
    ).toEqual([1])
    expect(scanModeButtons(`await page.getByRole("button", { name: "Study" }).click()`)).toEqual([
      1,
    ])
    expect(
      scanModeButtons(`await page.getByRole('button', { exact: true, name: 'Study' }).click()`),
    ).toEqual([1])
    expect(
      scanModeButtons(
        `await expect(\n  page.getByRole('button', { name: 'Study' })\n).toHaveAttribute('aria-pressed', 'true')`,
      ),
    ).toEqual([])
    expect(
      scanModeButtons(
        `expect(x.filter({ has: page.getByRole('button', { name: 'Study' }) })).toBeVisible()`,
      ),
    ).toEqual([])
    expect(scanModeButtons(`const a = 1\n// page.getByRole('button', { name: 'Study' })`)).toEqual(
      [],
    )
    expect(
      scanModeButtons(`const u = 'http://x'\npage.getByRole('button', { name: 'Study' })`),
    ).toEqual([2])
  })

  it('mode-button guard flags a raw click after an earlier expect in a semicolon-free file', () => {
    expect(
      scanModeButtons(
        `await expect(page.getByRole('heading', { name: 'Quiz' })).toBeVisible()\nawait page.getByRole('button', { name: 'Study', exact: true }).click()`,
      ),
    ).toEqual([2])
  })

  it('mode-button guard flags a raw click inside an expect(...).toPass callback body', () => {
    expect(
      scanModeButtons(
        `await expect(async () => {\n  await page.getByRole('button', { name: 'Study' }).click()\n}).toPass()`,
      ),
    ).toEqual([2])
  })

  it('mode-button guard flags a raw click inside an arrow-function argument of expect', () => {
    expect(
      scanModeButtons(
        `await expect(async () => page.getByRole('button', { name: 'Study' }).click()).toPass()`,
      ),
    ).toEqual([1])
  })

  it('mode-button guard keeps a locator inside an expect filter argument allowed', () => {
    expect(
      scanModeButtons(
        `expect(x.filter({ has: page.getByRole('button', { name: 'Study' }) })).toBeVisible()`,
      ),
    ).toEqual([])
  })

  it('mode-button guard ignores expect( spelled inside a string before a raw click', () => {
    expect(
      scanModeButtons(
        `const s = 'expect('\nawait page.getByRole('button', { name: 'Study' }).click()`,
      ),
    ).toEqual([2])
  })

  it('mode-button guard flags a locator inside expect.poll', () => {
    expect(
      scanModeButtons(
        `await expect.poll(() => page.getByRole('button', { name: 'Study' }).isVisible()).toBe(true)`,
      ),
    ).toEqual([1])
  })

  it('selectMode source asserts the button reaches aria-pressed true', () => {
    const src = readFileSync(HELPER, 'utf8')
    expect(src).toMatch(/toHaveAttribute\(\s*'aria-pressed',\s*'true'/)
  })

  it('selectMode source waits for the button to be enabled before the retry loop', () => {
    const src = readFileSync(HELPER, 'utf8')
    const enabled = src.search(/toBeEnabled\(\{\s*timeout:\s*15_000\s*\}\)/)
    expect(enabled).toBeGreaterThan(-1)
    expect(enabled).toBeLessThan(src.indexOf('toPass'))
  })

  it('selectMode source clicks the mode button inside its retry loop', () => {
    const src = readFileSync(HELPER, 'utf8')
    expect(blankComments(src)).toMatch(
      /expect\(\s*async[\s\S]*?button\.click\([\s\S]*?\)\.toPass\(/,
    )
  })
})
