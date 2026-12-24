// Fixtures for the check-privileged-queries suites: a small planted repo and a CLI runner.
//
// The interface the suites fix (the plan leaves it open):
//   - `node check-privileged-queries.mjs`, no arguments, cwd = the repo root.
//   - The list file (`LIST` below) is `{ "lines": [ … ] }`.
//   - Each line is an object with `file` (path from the repo root) and, where it needs one, `scope`
//     (a string, as the plan writes it). The other keys are the guard's own.
//   - A message that asks for a line prints that line as JSON on ONE output line.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const HOOKS = dirname(fileURLToPath(import.meta.url))
export const GUARD = join(HOOKS, 'check-privileged-queries.mjs')
export const LIST = '.claude/privileged-queries.json'
export const TSCONFIG = 'apps/web/tsconfig.json'
export const ADMIN = 'packages/db/src/admin.ts'
export const TYPES = 'packages/db/src/types.ts'
export const BASE = 'apps/web/lib/base.ts'
export const KEY = 'SUPABASE_SERVICE_ROLE_KEY'

/** The five sign-in account files of R-ORG-02. */
export const SIGN_IN = [
  'apps/web/app/app/admin/students/actions/create-student-profile.ts',
  'apps/web/app/app/admin/students/actions/create-student.ts',
  'apps/web/app/app/admin/students/actions/toggle-student-status-mutations.ts',
  'apps/web/lib/auth/recovery-code.ts',
  'apps/web/lib/auth/password-pending-marker.ts',
]

export const IMPORT = "import { adminClient } from '@repo/db/admin'\n"

export const tsconfig = ({ paths = {}, exclude = [] } = {}) =>
  JSON.stringify(
    {
      compilerOptions: {
        target: 'es2022',
        module: 'esnext',
        moduleResolution: 'bundler',
        lib: ['es2022'],
        types: [],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        paths: {
          '@/*': ['./*'],
          '@repo/db/admin': ['../../packages/db/src/admin.ts'],
          '@repo/db/types': ['../../packages/db/src/types.ts'],
          '@supabase/supabase-js': ['../../stubs/supabase-js.d.ts'],
          ...paths,
        },
      },
      include: ['**/*.ts', '**/*.tsx'],
      exclude: [
        'node_modules',
        'e2e',
        'scripts',
        'playwright.config.ts',
        'vitest.integration.setup.ts',
        ...exclude,
      ],
    },
    null,
    2,
  )

const SUPABASE_STUB = `export type Builder = {
  select(...a: unknown[]): Builder
  insert(...a: unknown[]): Builder
  update(...a: unknown[]): Builder
  upsert(...a: unknown[]): Builder
  delete(...a: unknown[]): Builder
  eq(c: string, v: unknown): Builder
  is(c: string, v: unknown): Builder
  in(c: string, v: unknown): Builder
  not(c: string, o: string, v: unknown): Builder
  order(c: string, o?: unknown): Builder
  range(a: number, b: number): Builder
  limit(n: number): Builder
  maybeSingle(): Builder
}
export type SupabaseClient<D = unknown> = {
  from(t: string): Builder
  rpc(n: string, a?: unknown): Builder
  auth: {
    admin: {
      getUserById(id: string): Promise<unknown>
      deleteUser(id: string): Promise<unknown>
    }
  }
}
export declare function createClient<D = unknown>(url: string, key: string): SupabaseClient<D>
`

export const adminSource = `import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'

declare const process: { env: Record<string, string> }

export const adminClient = createClient<Database>('http://local', process.env.${KEY})
`

/** The shape `supabase gen types` writes. `columns` adds columns to a table's Row. */
export const typesSource = (columns = {}) => {
  const tables = {
    courses: ['id', 'name'],
    easa_subjects: ['id', 'name'],
    quiz_sessions: ['id', 'organization_id', 'student_id', 'mode'],
    user_consents: ['id', 'user_id'],
    users: ['id', 'organization_id', 'email'],
  }
  const body = Object.entries(tables)
    .map(([name, cols]) => {
      const rows = [...cols, ...(columns[name] ?? [])].map((c) => `          ${c}: string`)
      return `      ${name}: {\n        Row: {\n${rows.join('\n')}\n        }\n      }`
    })
    .join('\n')
  return `export type Database = {\n  public: {\n    Tables: {\n${body}\n    }\n  }\n}\n`
}

/** One organisation-filtered query: the smallest file of a passing repo. */
export const baseSource = `${IMPORT}
export function listSessions(organizationId: string) {
  return adminClient.from('quiz_sessions').select('id').eq('organization_id', organizationId)
}
`

const USER_CLIENT = `import type { SupabaseClient } from '@supabase/supabase-js'

export declare const userClient: SupabaseClient
`

/** A planted git repo with `files` on top of the base files. A `null` body leaves a file out. */
export function withRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'privileged-queries-'))
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
    git('init', '-q', '.')
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
      git('add', '-f', '--', rel)
    }
    const remove = (rel) => {
      rmSync(join(dir, rel))
      git('add', '-A')
    }
    const all = {
      [TSCONFIG]: tsconfig(),
      [ADMIN]: adminSource,
      [TYPES]: typesSource(),
      'stubs/supabase-js.d.ts': SUPABASE_STUB,
      'apps/web/lib/user-client.ts': USER_CLIENT,
      [BASE]: baseSource,
      ...files,
    }
    for (const [rel, body] of Object.entries(all)) if (body !== null) write(rel, body)
    const list = (lines) => write(LIST, `${JSON.stringify({ lines }, null, 2)}\n`)
    list([])
    return fn({ dir, git, write, remove, list })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function run({ dir }) {
  // A missing guard exits 1 too: without this check each refusal test would pass without a guard.
  assert.ok(
    existsSync(GUARD),
    'the guard .claude/hooks/check-privileged-queries.mjs does not exist',
  )
  const r = runNode('check-privileged-queries', [GUARD], { cwd: dir, timeout: 60_000 })
  return { ...r, out: `${r.stdout}\n${r.stderr}` }
}

/** The list lines that a run printed. */
export function printedLines({ out }) {
  const found = new Map()
  for (const raw of out.split('\n')) {
    const text = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
    if (!text.startsWith('{')) continue
    try {
      const line = JSON.parse(text)
      if (typeof line.file === 'string') found.set(text, line)
    } catch {
      // not a list line
    }
  }
  return [...found.values()]
}

/** True when the line's JSON holds every part. */
export const holds = (line, ...parts) => parts.every((p) => JSON.stringify(line).includes(p))

/**
 * Put on the list every line that the guard asks for. `scopes` is `[[parts, scope], …]`: the scope
 * goes to each line that holds all the parts, and each entry must match a line.
 */
export function accept(repo, scopes = []) {
  repo.list([])
  const lines = printedLines(run(repo))
  for (const [parts, scope] of scopes) {
    const hits = lines.filter((l) => holds(l, ...parts))
    assert.ok(hits.length > 0, `no printed line holds ${parts.join(' + ')}`)
    for (const hit of hits) hit.scope = scope
  }
  repo.list(lines)
  return lines
}

export function assertPasses(repo) {
  const r = run(repo)
  assert.equal(r.status, 0, r.out)
  return r
}

/** Exit 1, and the output names `file`. */
export function assertRefused(repo, file) {
  const r = run(repo)
  assert.equal(r.status, 1, r.out)
  assert.ok(r.out.includes(file), `the output does not name ${file}:\n${r.out}`)
  return r
}

/** A repo whose every line is on the list passes; returns the lines. */
export function assertListed(repo, scopes = []) {
  const lines = accept(repo, scopes)
  assertPasses(repo)
  return lines
}
