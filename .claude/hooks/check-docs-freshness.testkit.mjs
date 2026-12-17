// Shared fixtures for the check-docs-freshness suites.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-docs-freshness.mjs')
export const GOOD_REASON = 'internal refactor with no user-visible change'
export const STUB = 'export default function P() { return null }\n'
export const page = (slug, covers) => ({
  slug,
  title: slug,
  section: 'admin',
  status: 'live',
  issues: [],
  covers,
})
export const waiver = (slug = 'students', reason = GOOD_REASON) =>
  `Docs-unchanged: ${slug} — ${reason}`
export const MANIFEST_PATH = 'apps/web/content/docs/pages.json'

export const BASE_MANIFEST = {
  pages: [
    {
      slug: 'students',
      title: 'Students',
      section: 'admin',
      status: 'live',
      issues: [],
      covers: ['apps/web/app/app/admin/students/**'],
    },
  ],
  exempt: [
    {
      path: 'apps/web/app/api/version/route.ts',
      reason: 'static version endpoint with no user-facing feature',
    },
  ],
}

const BASE_FILES = {
  'apps/web/app/app/admin/students/page.tsx': 'export default function P() { return null }\n',
  'apps/web/app/app/admin/students/list.ts': 'export const x = 1\n',
  'apps/web/app/api/version/route.ts': 'export function GET() {}\n',
  'apps/web/content/docs/students.md': '# Students\n\nStub.\n',
  'supabase/migrations/001_init.sql': 'select 1;\n',
}

/** A throwaway repo, removed however the body exits. */
export function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'docs-freshness-'))
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    git('init', '-q', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
    git('config', 'core.hooksPath', join(dir, '.git', 'no-hooks'))
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    return fn({ dir, git, write })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Commit a baseline (manifest from `mutate(manifest)`, files from BASE_FILES + `extra`; a null
 * value omits the path) and point origin/master at it. Later commits are the "branch".
 */
export function baseline(r, { mutate, extra = {}, origin = true } = {}) {
  const manifest = structuredClone(BASE_MANIFEST)
  if (mutate) mutate(manifest)
  r.write(MANIFEST_PATH, JSON.stringify(manifest, null, 2))
  const files = { ...BASE_FILES, ...extra }
  for (const [p, body] of Object.entries(files)) if (body !== null) r.write(p, body)
  r.git('add', '-A')
  r.git('commit', '-qm', 'baseline')
  if (origin) r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
}

export function commit(r, message) {
  r.git('add', '-A')
  r.git('commit', '-qm', message)
}

export function runGuard(r, args = []) {
  const res = runNode('check-docs-freshness', [GUARD, ...args], { cwd: r.dir })
  // A blocking exit without the guard's own message is a crash (e.g. missing module), not a verdict.
  if (res.status !== 0 && !res.stderr.includes('✖ docs-freshness guard')) {
    throw new assert.AssertionError({
      message: `exit ${res.status} without the guard's message:\n${res.stderr}`,
    })
  }
  return res
}
