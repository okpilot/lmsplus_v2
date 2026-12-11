// Run: node --test .claude/hooks/check-docs-freshness.waiver-format.test.mjs
// Waiver format, base-manifest sanitising, scan breadth, --base refusal, nested orphans (#2023 round 2). Acceptance criteria C1-C6 in the test names.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BASE_MANIFEST,
  baseline,
  commit,
  GOOD_REASON,
  MANIFEST_PATH,
  runGuard,
  withRepo,
} from './check-docs-freshness.testkit.mjs'

const LIST = 'apps/web/app/app/admin/students/list.ts'
const STUDENTS_MD = 'apps/web/content/docs/students.md'
const msg = (line) => `branch change\n\nDocs-unchanged: ${line}`

const editList = (r) => r.write(LIST, 'export const x = 2\n')

// GROUP: malformed-trailer-silent
for (const [name, line] of [
  ['en dash separator', `students – ${GOOD_REASON}`],
  ['uppercase slug', `Students — ${GOOD_REASON}`],
]) {
  test(`C1 malformed Docs-unchanged line (${name}) exits 1 saying malformed`, () =>
    withRepo((r) => {
      baseline(r)
      editList(r)
      commit(r, msg(line))
      const res = runGuard(r)
      assert.equal(res.status, 1, res.stderr)
      assert.match(res.stderr, /malformed/)
    }))
}

// GROUP: slug-greedy
test('C2 trailer with no space before the em dash parses the slug and exits 0', () =>
  withRepo((r) => {
    baseline(r)
    editList(r)
    commit(r, msg('students—no-op internal refactor with no user-visible change'))
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

const fixedManifest = () => JSON.stringify(BASE_MANIFEST, null, 2)

// GROUP: base-covers-type-unguarded
test('C3 base page with a string covers, fixed on the branch, exits 0', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) => {
        m.pages[0].covers = 'apps/web/app/app/admin/students/**'
      },
    })
    r.write(MANIFEST_PATH, fixedManifest())
    editList(r)
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'fix manifest and edit')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: base-null-slug-entries-kept
test('C3b base pages with a null entry and a numeric slug, fixed on the branch, exit 0', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) => {
        m.pages = [null, m.pages[0], { ...structuredClone(m.pages[0]), slug: 5 }]
      },
    })
    r.write(MANIFEST_PATH, fixedManifest())
    editList(r)
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'fix manifest and edit')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

const USE_SERVER = "'use server'\nexport async function a() {}\n"

test('C4 uncovered use-server file with a leading BOM exits 1', () =>
  withRepo((r) => {
    baseline(r, { extra: { 'apps/web/lib/bom-actions.ts': `﻿${USE_SERVER}` } })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('apps/web/lib/bom-actions.ts'), res.stderr)
  }))

// GROUP: use-server-ts-only
test('C4 uncovered use-server .mjs file exits 1', () =>
  withRepo((r) => {
    baseline(r, { extra: { 'apps/web/lib/x.mjs': USE_SERVER } })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('apps/web/lib/x.mjs'), res.stderr)
  }))

// GROUP: base-dash-option-accepted
test('C5 --base value starting with a dash exits 2 naming --base', () =>
  withRepo((r) => {
    baseline(r)
    const res = runGuard(r, ['--base', '-x'])
    assert.equal(res.status, 2, res.stderr)
    assert.match(res.stderr, /--base/)
  }))

// GROUP: orphan-top-level-only
test('C6 nested orphan .md under the docs dir exits 1', () =>
  withRepo((r) => {
    baseline(r, { extra: { 'apps/web/content/docs/sub/x.md': '# X\n' } })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /orphan|sub\/x\.md/)
  }))
