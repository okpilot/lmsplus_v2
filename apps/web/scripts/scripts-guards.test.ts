import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = import.meta.dirname

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

const PREFIX_GUARD = /\.startsWith\(\s*['"`]http:\/\/(localhost|127\.0\.0\.1)/
const LIST_USERS = /\blistUsers\s*\(/

function findViolations(src: string, file: string): string[] {
  const code = stripComments(src)
  const out: string[] = []
  if (PREFIX_GUARD.test(code)) out.push(`${file}: startsWith local-URL prefix guard`)
  if (LIST_USERS.test(code) && file !== 'find-auth-user.ts')
    out.push(`${file}: listUsers( outside find-auth-user.ts`)
  return out
}

function scriptFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : scriptFiles(p)
    return e.name.endsWith('.ts') && !/\.test\.ts$/.test(e.name) ? [p] : []
  })
}

describe('scan function fixtures', () => {
  it('ignores a mention inside comments', () => {
    const src = `// x.startsWith('http://localhost')\n/* db.auth.admin.listUsers() */\nconst a = 1`
    expect(findViolations(src, 'a.ts')).toEqual([])
  })
  it('flags a planted startsWith call', () => {
    expect(findViolations(`if (u.startsWith('http://localhost')) {}`, 'a.ts')).toHaveLength(1)
    expect(findViolations(`u.startsWith("http://127.0.0.1")`, 'a.ts')).toHaveLength(1)
  })
  it('flags a planted listUsers call outside the helper only', () => {
    const src = `await db.auth.admin.listUsers({ page: 1 })`
    expect(findViolations(src, 'a.ts')).toHaveLength(1)
    expect(findViolations(src, 'find-auth-user.ts')).toEqual([])
  })
})

describe('apps/web/scripts', () => {
  it('defines isLocalSupabaseUrl only in content-assertions.ts', () => {
    const definers = scriptFiles(DIR)
      .filter((p) =>
        /\bfunction\s+isLocalSupabaseUrl\b/.test(stripComments(readFileSync(p, 'utf8'))),
      )
      .map((p) => p.slice(DIR.length + 1))
    expect(definers).toEqual(['content-assertions.ts'])
  })

  it('has no prefix local-URL guard and no listUsers( outside find-auth-user.ts', () => {
    const violations = scriptFiles(DIR).flatMap((p) =>
      findViolations(readFileSync(p, 'utf8'), p.slice(DIR.length + 1)),
    )
    expect(violations).toEqual([])
  })
})
