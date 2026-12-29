import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { requireLocalDatabase } from '../../../packages/db/src/__integration__/require-local-database'
import { isLocalSupabaseUrl } from './content-assertions'

const DIR = import.meta.dirname

/** Removes comments using the TypeScript parser's comment ranges, so `//` or `/*` inside a string,
 * template or regex literal is never mistaken for a comment. */
function stripComments(src: string): string {
  const sf = ts.createSourceFile('x.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const ranges = new Map<number, number>()
  const add = (rs: ts.CommentRange[] | undefined) => {
    for (const r of rs ?? []) ranges.set(r.pos, r.end)
  }
  const visit = (n: ts.Node) => {
    add(ts.getLeadingCommentRanges(src, n.getFullStart()))
    add(ts.getTrailingCommentRanges(src, n.getEnd()))
    for (const c of n.getChildren(sf)) visit(c)
  }
  visit(sf)
  let out = ''
  let i = 0
  for (const [pos, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (pos < i) continue
    out += src.slice(i, pos)
    i = end
  }
  return out + src.slice(i)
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
  it('ignores comments before a closing token and at end of file', () => {
    const src = `foo(\n// db.auth.admin.listUsers()\n)\nconst o = { a: 1, // listUsers()\n}\n/* listUsers() */`
    expect(findViolations(src, 'a.ts')).toEqual([])
  })
  it('flags a listUsers call after a string holding /*', () => {
    const src = `const g = 'content/*.json'\nawait db.auth.admin.listUsers()\n/* later */`
    expect(findViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('flags a listUsers call after a string holding // on the same line', () => {
    const src = `const u = 'http://localhost/path//segment'; await db.auth.admin.listUsers()`
    expect(findViolations(src, 'a.ts')).toHaveLength(1)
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

const URL_INTERPOLATION_NOT_HOST = /\$\{\s*(?!urlHostForLog\()[^}]*url[^}]*\}/i

function refusalLogViolations(code: string, file: string): string[] {
  const refusals = code.split('\n').filter((l) => /Refusing/.test(l))
  if (refusals.length === 0) return [`${file}: no Refusing line`]
  return refusals
    .filter((l) => URL_INTERPOLATION_NOT_HOST.test(l))
    .map((l) => `${file}: ${l.trim()}`)
}

function urlInterpolationViolations(code: string, file: string): string[] {
  const hits: string[] = []
  code.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/\$\{([^}]*)\}/g)) {
      const expr = (m[1] ?? '').trim()
      if (/url/i.test(expr) && !expr.startsWith('urlHostForLog('))
        hits.push(`${file}:${i + 1}: ${m[0]}`)
    }
  })
  return hits
}

describe('log-check fixtures', () => {
  it('flags a raw SUPABASE_URL interpolation in a Refusing line', () => {
    const src = `console.error(\`Refusing to seed: \${SUPABASE_URL}\`)`
    expect(refusalLogViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('flags a raw url interpolation in a Refusing line', () => {
    const src = `console.error(\`Refusing to seed: \${url}\`)`
    expect(refusalLogViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('passes a urlHostForLog-wrapped Refusing line', () => {
    const src = `console.error(\`Refusing to seed: \${urlHostForLog(SUPABASE_URL)}\`)`
    expect(refusalLogViolations(src, 'a.ts')).toEqual([])
  })
  it('flags a file with no Refusing line', () => {
    expect(refusalLogViolations('const a = 1', 'a.ts')).toHaveLength(1)
  })
  it('flags raw url and SUPABASE_URL interpolations in a non-refusal log', () => {
    expect(urlInterpolationViolations(`console.log(\`at \${url}\`)`, 'a.ts')).toHaveLength(1)
    expect(urlInterpolationViolations(`console.log(\`at \${SUPABASE_URL}\`)`, 'a.ts')).toHaveLength(
      1,
    )
  })
  it('passes a urlHostForLog-wrapped interpolation', () => {
    expect(
      urlInterpolationViolations(`console.log(\`at \${urlHostForLog(url)}\`)`, 'a.ts'),
    ).toEqual([])
  })
  it('ignores an interpolation that is not url-named', () => {
    expect(urlInterpolationViolations(`console.log(\`n=\${count}\`)`, 'a.ts')).toEqual([])
  })
})

const CLIENT_CALL = /\bcreateClient\s*(<[^>]*>)?\s*\(/

function guardBeforeClientViolations(src: string, file: string): string[] {
  const code = stripComments(src)
  const client = code.search(CLIENT_CALL)
  if (client < 0) return []
  const guard = code.indexOf('isLocalSupabaseUrl(')
  if (guard < 0) return [`${file}: builds a client without isLocalSupabaseUrl(`]
  return guard < client ? [] : [`${file}: client before isLocalSupabaseUrl(`]
}

function clientScriptFiles(dir: string): string[] {
  return scriptFiles(dir).filter((p) => CLIENT_CALL.test(stripComments(readFileSync(p, 'utf8'))))
}

const UNTYPED_CLIENT_CALL = /\bcreateClient\s*(?!<\s*Database\s*>)(<[^>]*>)?\s*\(/

function untypedClientViolations(src: string, file: string): string[] {
  return UNTYPED_CLIENT_CALL.test(stripComments(src))
    ? [`${file}: createClient without <Database>`]
    : []
}

describe('typed-client fixtures', () => {
  it('flags a client built without a type argument', () => {
    expect(untypedClientViolations(`const db = createClient(u, k)`, 'a.ts')).toHaveLength(1)
  })
  it('flags a client built with another type argument', () => {
    expect(untypedClientViolations(`const db = createClient<any>(u, k)`, 'a.ts')).toHaveLength(1)
  })
  it('passes a client built with the database type', () => {
    expect(untypedClientViolations(`const db = createClient<Database>(u, k)`, 'a.ts')).toEqual([])
  })
})

// These scripts work on real content; only the product owner runs them (R-REC-05).
const REMOTE_SCRIPTS = [
  'cleanup-orphaned-draft-sessions.ts',
  'import-questions.ts',
  'import-vfr-rt-content.ts',
]

function remoteSwitchViolations(src: string, file: string): string[] {
  return src.includes('--force-remote') && !REMOTE_SCRIPTS.includes(file)
    ? [`${file}: accepts --force-remote`]
    : []
}

describe('remote-switch fixtures', () => {
  const src = `if (!isLocal && !process.argv.includes('--force-remote')) process.exit(1)`
  it('flags a seed with the switch', () => {
    expect(remoteSwitchViolations(src, 'seed-a.ts')).toHaveLength(1)
  })
  it('passes a listed script with the switch', () => {
    expect(remoteSwitchViolations(src, 'import-questions.ts')).toEqual([])
  })
})

describe('guard-before-client fixtures', () => {
  it('flags a client built before the guard', () => {
    const src = `const db = createClient(u, k)\nif (!isLocalSupabaseUrl(u)) process.exit(1)`
    expect(guardBeforeClientViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('flags a typed client built without any guard', () => {
    const src = `const db = createClient<Database>(u, k)`
    expect(guardBeforeClientViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('passes a guard before the client', () => {
    const src = `if (!isLocalSupabaseUrl(u)) process.exit(1)\nconst db = createClient(u, k)`
    expect(guardBeforeClientViolations(src, 'a.ts')).toEqual([])
  })
  it('flags a client that stands between two import lines, before the guard', () => {
    const src = `import 'dotenv/config'\nconst db = createClient(u, k)\nimport { isLocalSupabaseUrl } from './content-assertions'\nif (!isLocalSupabaseUrl(u)) process.exit(1)`
    expect(guardBeforeClientViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('counts createClient in a comment or an import line as no client', () => {
    const src = `import { createClient } from '@supabase/supabase-js'\n// createClient(u, k)\nconst a = 1`
    expect(guardBeforeClientViolations(src, 'a.ts')).toEqual([])
    expect(clientScriptFilesOf(src)).toBe(false)
  })
})

function clientScriptFilesOf(src: string): boolean {
  return CLIENT_CALL.test(stripComments(src))
}

function passesIntegrationGuard(url: string): boolean {
  try {
    requireLocalDatabase(url)
    return true
  } catch {
    return false
  }
}

describe('isLocalSupabaseUrl', () => {
  it.each([
    ['http://localhost:54321', true],
    ['http://127.0.0.1:54321', true],
    ['http://[::1]:54321', true],
    ['https://localhost', true],
    ['HTTP://LOCALHOST:54321', true],
    ['http://localhost.example.com', false],
    ['http://notlocalhost', false],
    ['http://127.0.0.10', false],
    ['https://abcd.supabase.co', false],
    ['http://0.0.0.0:54321', false],
    ['localhost:54321', false],
    ['', false],
    ['not a url', false],
  ])('calls the same addresses local as the integration test guard: %j is %s', (url, local) => {
    expect(isLocalSupabaseUrl(url)).toBe(local)
    expect(passesIntegrationGuard(url)).toBe(local)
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

  it('guards each script that builds a client with isLocalSupabaseUrl( before the first client', () => {
    const files = clientScriptFiles(DIR)
    const names = files.map((p) => p.slice(DIR.length + 1))
    for (const f of [
      'seed-eval.ts',
      'seed-e2e.ts',
      'seed-test-user.ts',
      'dev-login.ts',
      'seed-quiz-tools-eval.ts',
    ])
      expect(names, `derived list holds ${f}`).toContain(f)
    const violations = files.flatMap((p) =>
      guardBeforeClientViolations(readFileSync(p, 'utf8'), p.slice(DIR.length + 1)),
    )
    expect(violations).toEqual([])
  })

  it('gives each client the database type', () => {
    const violations = clientScriptFiles(DIR).flatMap((p) =>
      untypedClientViolations(readFileSync(p, 'utf8'), p.slice(DIR.length + 1)),
    )
    expect(violations).toEqual([])
  })

  it('lets only the listed scripts accept a remote database', () => {
    const violations = scriptFiles(DIR).flatMap((p) =>
      remoteSwitchViolations(readFileSync(p, 'utf8'), p.slice(DIR.length + 1)),
    )
    expect(violations).toEqual([])
  })

  it('has no prefix local-URL guard in next.config.ts', () => {
    const file = join(DIR, '..', 'next.config.ts')
    expect(findViolations(readFileSync(file, 'utf8'), 'next.config.ts')).toEqual([])
  })

  it('does not import content-assertions in next.config.ts', () => {
    const file = join(DIR, '..', 'next.config.ts')
    expect(stripComments(readFileSync(file, 'utf8'))).not.toMatch(/content-assertions/)
  })

  it('logs only urlHostForLog(...) in each refusal of a non-local URL', () => {
    const files = [
      'cleanup-orphaned-draft-sessions.ts',
      'import-questions.ts',
      'import-vfr-rt-content.ts',
      'seed-admin-eval.ts',
      'seed-dashboard-eval.ts',
      'seed-internal-exam-eval.ts',
      'seed-invigilation-eval.ts',
      'seed-quiz-setup-eval.ts',
      'seed-quiz-tools-eval.ts',
      'seed-vfr-rt-training-eval.ts',
    ]
    for (const f of files) {
      const code = stripComments(readFileSync(join(DIR, f), 'utf8'))
      expect(code, `${f}: imports urlHostForLog`).toMatch(/\burlHostForLog\b[^(]/)
      expect(code, `${f}: calls urlHostForLog(`).toContain('urlHostForLog(')
      expect(refusalLogViolations(code, f)).toEqual([])
    }
  })

  it('interpolates a url-named expression only as urlHostForLog(...) in every script line', () => {
    const files = scriptFiles(DIR).filter(
      (p) => !p.slice(DIR.length + 1).includes('/') && !p.endsWith('content-assertions.ts'),
    )
    const hits = files.flatMap((p) =>
      urlInterpolationViolations(stripComments(readFileSync(p, 'utf8')), p.slice(DIR.length + 1)),
    )
    expect(hits).toEqual([])
  })
})

function isForceRemoteTest(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node)) return isForceRemoteTest(node.expression)
  if (ts.isIdentifier(node)) return node.text === 'FORCE_REMOTE'
  return /^process\.argv\.includes\(\s*['"]--force-remote['"]\s*\)$/.test(node.getText())
}

function targetLabelViolations(src: string, file: string): string[] {
  const sf = ts.createSourceFile('x.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (
      ts.isConditionalExpression(n) &&
      isForceRemoteTest(n.condition) &&
      /\[(REMOTE|local)\]/.test(`${n.whenTrue.getText()} ${n.whenFalse.getText()}`)
    )
      out.push(`${file}: target label chosen by the --force-remote flag`)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

describe('target-label fixtures', () => {
  it('flags a [REMOTE]/[local] label chosen by FORCE_REMOTE', () => {
    const src = `const scope = FORCE_REMOTE ? '  [REMOTE]' : '  [local]'`
    expect(targetLabelViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('flags a label chosen by process.argv.includes("--force-remote")', () => {
    const src = `const s = process.argv.includes('--force-remote') ? '[REMOTE]' : '[local]'`
    expect(targetLabelViolations(src, 'a.ts')).toHaveLength(1)
  })
  it('passes a label chosen by the resolved target', () => {
    const src = `const scope = isLocal ? '  [local]' : '  [REMOTE]'`
    expect(targetLabelViolations(src, 'a.ts')).toEqual([])
  })
  it('passes FORCE_REMOTE used with ?? and no label', () => {
    expect(targetLabelViolations(`const x = FORCE_REMOTE ?? y`, 'a.ts')).toEqual([])
  })
})

describe('apps/web/scripts target label', () => {
  it('labels the target from the resolved URL, never from the --force-remote flag', () => {
    const files = scriptFiles(DIR)
    expect(files.length).toBeGreaterThan(0)
    const violations = files.flatMap((p) =>
      targetLabelViolations(readFileSync(p, 'utf8'), p.slice(DIR.length + 1)),
    )
    expect(violations).toEqual([])
  })
})
