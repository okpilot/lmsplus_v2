// Run: node --test .claude/hooks/check-docs-freshness.repo.test.mjs
// Spawned guard against throwaway git repos (#2023). Acceptance criteria A1-A9 in the test names.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  baseline,
  commit,
  GOOD_REASON,
  MANIFEST_PATH,
  runGuard,
  withRepo,
} from './check-docs-freshness.testkit.mjs'

const trailer = (slug, reason) => `branch change\n\nDocs-unchanged: ${slug} — ${reason}`
const LIST = 'apps/web/app/app/admin/students/list.ts'
const STUDENTS_MD = 'apps/web/content/docs/students.md'

// CONTROL: green
// GROUP: check-docs-freshness-always-blocks
test('A10 clean baseline with no branch changes exits 0', () =>
  withRepo((r) => {
    baseline(r)
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// ---- A1 manifest validity
const A1 = [
  [
    'field of wrong type (title not a string)',
    (m) => {
      m.pages[0].title = 42
    },
    undefined,
    /title/,
  ],
  [
    'duplicate slug',
    (m) => {
      m.pages.push({ ...m.pages[0] })
    },
    undefined,
    /duplicate|unique/i,
  ],
  [
    'reserved slug migrations',
    (m) => {
      m.pages[0].slug = 'migrations'
    },
    { 'apps/web/content/docs/migrations.md': '# M\n' },
    /migrations/,
  ],
  [
    'live page without covers',
    (m) => {
      m.pages[0].covers = []
    },
    undefined,
    /covers/,
  ],
  [
    'bad section enum',
    (m) => {
      m.pages[0].section = 'nope'
    },
    undefined,
    /section/,
  ],
  ['page without .md', () => {}, { [STUDENTS_MD]: null }, /students\.md|missing/i],
  ['orphan .md', () => {}, { 'apps/web/content/docs/orphan.md': '# O\n' }, /orphan/],
  [
    'exempt reason shorter than 20 chars',
    (m) => {
      m.exempt[0].reason = 'too short'
    },
    undefined,
    /reason/,
  ],
]
for (const [name, mutate, extra, pattern] of A1) {
  // GROUP: check-docs-freshness-always-passes, exempt-reason-length-dropped, duplicate-slug-check-dropped, reserved-slug-check-dropped, live-page-covers-check-dropped, page-without-md-check-dropped, orphan-md-check-dropped
  test(`A1 manifest error exits 1: ${name}`, () =>
    withRepo((r) => {
      baseline(r, { mutate, extra })
      const res = runGuard(r)
      assert.equal(res.status, 1, res.stderr)
      assert.match(res.stderr, /docs-freshness guard/)
      assert.match(res.stderr, pattern)
    }))
}

// GROUP: check-docs-freshness-always-passes
test('A1 unparseable manifest JSON never exits 0', () =>
  withRepo((r) => {
    baseline(r)
    r.write(MANIFEST_PATH, '{ not json')
    commit(r, 'break manifest')
    const res = runGuard(r)
    assert.notEqual(res.status, 0)
  }))

// ---- A2 stale globs
// GROUP: check-docs-freshness-always-passes, stale-glob-check-dropped
test('A2 cover glob matching no tracked file exits 1', () =>
  withRepo((r) => {
    baseline(r, { mutate: (m) => m.pages[0].covers.push('apps/web/app/nothing-here/**') })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /nothing-here/)
  }))

// GROUP: check-docs-freshness-always-passes, stale-glob-check-dropped
test('A2 exempt glob matching no tracked file exits 1', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) =>
        m.exempt.push({
          path: 'apps/web/app/gone/route.ts',
          reason: 'a long enough reason for this',
        }),
    })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /gone/)
  }))

// ---- A3 coverage
const FEATURES = [
  ['page.tsx', 'apps/web/app/app/orphan/page.tsx', 'export default function P() {}\n'],
  ['route.ts', 'apps/web/app/api/orphan/route.ts', 'export function GET() {}\n'],
  [
    'use server file',
    'apps/web/lib/orphan-actions.ts',
    "'use server'\nexport async function a() {}\n",
  ],
  [
    'use server after comments',
    'apps/web/lib/orphan2.ts',
    '/*\n * header\n */\n// note\n\n"use server"\nexport async function a() {}\n',
  ],
]
for (const [name, path, body] of FEATURES) {
  // GROUP: check-docs-freshness-always-passes, coverage-check-dropped
  test(`A3 uncovered ${name} exits 1`, () =>
    withRepo((r) => {
      baseline(r, { extra: { [path]: body } })
      const res = runGuard(r)
      assert.equal(res.status, 1, res.stderr)
      assert.ok(res.stderr.includes(path), res.stderr)
    }))
}

// GROUP: check-docs-freshness-always-blocks
test('A3 non-feature ts file and test file need no cover (exit 0)', () =>
  withRepo((r) => {
    baseline(r, {
      extra: {
        'apps/web/lib/plain.ts': 'export const a = 1\n',
        'apps/web/lib/mentions.ts': "// 'use server' is mentioned\nexport const b = 1\n",
        'apps/web/lib/x.test.ts': "'use server'\n",
      },
    })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: check-docs-freshness-always-blocks
test('A3 feature file matched by a cover exits 0', () =>
  withRepo((r) => {
    baseline(r, {
      extra: { 'apps/web/app/app/admin/students/actions.ts': "'use server'\nexport const a = 1\n" },
    })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// ---- A4 change check
// CONTROL: red
// GROUP: check-docs-freshness-always-passes, change-check-dropped
test('A4 covered change without page .md or trailer exits 1 naming path, slug and remedies', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, 'change list')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes(LIST), res.stderr)
    assert.match(res.stderr, /students/)
    assert.match(res.stderr, /Docs-unchanged/)
  }))

// GROUP: check-docs-freshness-always-blocks
test('A4 covered change with the page .md changed exits 0', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'change list and doc')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes, change-check-dropped
test('A4 manifest-only edit does not satisfy the page', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    const m = {}
    m.pages = [
      {
        slug: 'students',
        title: 'Students renamed',
        section: 'admin',
        status: 'live',
        issues: [],
        covers: ['apps/web/app/app/admin/students/**'],
      },
    ]
    m.exempt = [
      {
        path: 'apps/web/app/api/version/route.ts',
        reason: 'static version endpoint with no user-facing feature',
      },
    ]
    r.write(MANIFEST_PATH, JSON.stringify(m, null, 2))
    commit(r, 'change list and manifest')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
  }))

// GROUP: check-docs-freshness-always-blocks
test('A4 covered change with a valid Docs-unchanged trailer exits 0', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, trailer('students', GOOD_REASON))
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: check-docs-freshness-always-blocks
test('A4 trailer in an earlier branch commit waives a later commit', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, trailer('students', GOOD_REASON))
    r.write(LIST, 'export const x = 3\n')
    commit(r, 'second change')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes, change-check-dropped
test('A4 explicit --base <ref> works without origin/master', () =>
  withRepo((r) => {
    baseline(r, { origin: false })
    const base = r.git('rev-parse', 'HEAD').trim()
    r.write(LIST, 'export const x = 2\n')
    commit(r, 'change list')
    const res = runGuard(r, ['--base', base])
    assert.equal(res.status, 1, res.stderr)
  }))

// ---- A5 trailer validation
// GROUP: check-docs-freshness-always-passes, trailer-reason-length-dropped
test('A5 trailer reason shorter than 20 chars exits 1', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, trailer('students', 'refactor'))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes
test('A5 trailer with an empty-set reason exits 1', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, trailer('students', 'not applicable'))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes, unknown-slug-check-dropped
test('A5 trailer naming an unknown slug exits 1 even with no required page', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(r, trailer('no-such-page', GOOD_REASON))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /no-such-page/)
  }))

// ---- A6 rename and deletion
// GROUP: check-docs-freshness-always-passes, change-check-dropped, rename-source-side-dropped
test('A6 rename out of a covered path requires the source page', () =>
  withRepo((r) => {
    baseline(r)
    r.git('mv', LIST, 'apps/web/lib-list.ts')
    commit(r, 'move list out')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /students/)
  }))

// GROUP: check-docs-freshness-always-passes, change-check-dropped
test('A6 deletion of a covered file requires the page', () =>
  withRepo((r) => {
    baseline(r)
    r.git('rm', '-q', LIST)
    commit(r, 'delete list')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
  }))

// ---- A7 tests ignored
// GROUP: check-docs-freshness-always-blocks, test-files-not-ignored
test('A7 test-file-only change under a covered dir requires no page', () =>
  withRepo((r) => {
    baseline(r, {
      extra: {
        'apps/web/app/app/admin/students/list.test.ts': 'x\n',
        'apps/web/e2e/students.spec.ts': 'x\n',
      },
    })
    r.write('apps/web/app/app/admin/students/list.test.ts', 'y\n')
    r.write('apps/web/e2e/students.spec.ts', 'y\n')
    commit(r, 'tests only')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// ---- A8 migrations pseudo-slug
// GROUP: check-docs-freshness-always-passes, change-check-dropped, migrations-pseudo-slug-dropped, migrations-from-base-manifest
test('A8 uncovered migration change exits 1 naming migrations', () =>
  withRepo((r) => {
    baseline(r)
    r.write('supabase/migrations/002_more.sql', 'select 2;\n')
    commit(r, 'add migration')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /migrations/)
    assert.ok(res.stderr.includes('supabase/migrations/002_more.sql'), res.stderr)
  }))

// GROUP: check-docs-freshness-always-blocks
test('A8 migration change with a migrations trailer exits 0', () =>
  withRepo((r) => {
    baseline(r)
    r.write('supabase/migrations/002_more.sql', 'select 2;\n')
    commit(r, trailer('migrations', GOOD_REASON))
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes, change-check-dropped, migrations-pseudo-slug-dropped, migrations-from-base-manifest
test('A8 migration change with an unrelated page .md change still exits 1', () =>
  withRepo((r) => {
    baseline(r)
    r.write('supabase/migrations/002_more.sql', 'select 2;\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'migration and doc')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /migrations/)
  }))

// ---- A9 fail-closed
// GROUP: origin-master-fallback-instead-of-fault
test('A9 origin/master missing and no --base exits 2', () =>
  withRepo((r) => {
    baseline(r, { origin: false })
    const res = runGuard(r)
    assert.equal(res.status, 2, res.stderr)
    assert.match(res.stderr, /docs-freshness guard/)
  }))

test('A9 unresolvable --base exits 2', () =>
  withRepo((r) => {
    baseline(r)
    const res = runGuard(r, ['--base', 'no-such-ref'])
    assert.equal(res.status, 2, res.stderr)
  }))
