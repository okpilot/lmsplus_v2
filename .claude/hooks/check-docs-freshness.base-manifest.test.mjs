// Run: node --test .claude/hooks/check-docs-freshness.base-manifest.test.mjs
// Base-manifest demand, test-file exclusion (#2023 round 1). Acceptance criteria B1-B7 in the test names.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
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
const STUDENTS_PAGE = 'apps/web/app/app/admin/students/page.tsx'
const STUDENTS_MD = 'apps/web/content/docs/students.md'
const trailer = (slug, reason) => `branch change\n\nDocs-unchanged: ${slug} — ${reason}`

const OTHER = {
  slug: 'other',
  title: 'Other',
  section: 'admin',
  status: 'live',
  issues: [],
  covers: ['apps/web/app/app/admin/other/**'],
}
const withOther = (m) => m.pages.push(structuredClone(OTHER))
const OTHER_FILES = {
  'apps/web/app/app/admin/other/page.tsx': 'export default function P() { return null }\n',
  'apps/web/content/docs/other.md': '# Other\n',
}
const writeManifest = (r, mutate) => {
  const m = structuredClone(BASE_MANIFEST)
  withOther(m)
  mutate(m)
  r.write(MANIFEST_PATH, JSON.stringify(m, null, 2))
}
const exemptList = (m) => m.exempt.push({ path: LIST, reason: GOOD_REASON })
const narrowStudents = (m) => {
  m.pages[0].covers = [STUDENTS_PAGE]
  exemptList(m)
}
const dropStudents = (m) => {
  m.pages = m.pages.filter((p) => p.slug !== 'students')
  exemptList(m)
}
const remove = (r, ...paths) => {
  for (const p of paths) rmSync(join(r.dir, p))
}

// GROUP: base-manifest-demand-dropped
test('B1 removing a cover glob while editing the file it covered at base exits 1 naming the page', () =>
  withRepo((r) => {
    baseline(r, { mutate: withOther, extra: OTHER_FILES })
    r.write(LIST, 'export const x = 2\n')
    writeManifest(r, narrowStudents)
    commit(r, 'edit and narrow covers')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /students/)
    assert.ok(res.stderr.includes(LIST), res.stderr)
  }))

test('B1 removing a cover glob with the page .md changed exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withOther, extra: OTHER_FILES })
    r.write(LIST, 'export const x = 2\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    writeManifest(r, narrowStudents)
    commit(r, 'edit and narrow covers')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('B1 removing a cover glob with a Docs-unchanged trailer exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withOther, extra: OTHER_FILES })
    r.write(LIST, 'export const x = 2\n')
    writeManifest(r, narrowStudents)
    commit(r, trailer('students', GOOD_REASON))
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('B2 deleting a page from the manifest with its .md while editing a covered file exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withOther, extra: OTHER_FILES })
    r.write(LIST, 'export const x = 2\n')
    writeManifest(r, dropStudents)
    remove(r, STUDENTS_MD, STUDENTS_PAGE)
    commit(r, 'remove students page')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: base-manifest-demand-dropped
test('B2b page removed from the manifest with its .md kept unchanged exits 1 saying removed from the manifest', () =>
  withRepo((r) => {
    baseline(r, { mutate: withOther, extra: OTHER_FILES })
    r.write(LIST, 'export const x = 2\n')
    writeManifest(r, dropStudents)
    remove(r, STUDENTS_PAGE)
    commit(r, 'remove students from manifest')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /removed from the manifest/)
  }))

test('B3 base without pages.json runs on the HEAD manifest only', () =>
  withRepo((r) => {
    r.write('supabase/migrations/001_init.sql', 'select 1;\n')
    commit(r, 'initial')
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    baseline(r, { origin: false })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: base-manifest-parse-fault-swallowed
test('B4 unparseable base pages.json exits 2', () =>
  withRepo((r) => {
    baseline(r)
    r.write(MANIFEST_PATH, '{ not json')
    commit(r, 'broken base')
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    r.write(MANIFEST_PATH, JSON.stringify(BASE_MANIFEST, null, 2))
    commit(r, 'fix manifest')
    const res = runGuard(r)
    assert.equal(res.status, 2, res.stderr)
  }))

// GROUP: base-manifest-parse-fault-swallowed
test('B4 wrong-shape base pages.json exits 2', () =>
  withRepo((r) => {
    baseline(r)
    r.write(MANIFEST_PATH, '[1, 2]')
    commit(r, 'wrong shape base')
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    r.write(MANIFEST_PATH, JSON.stringify(BASE_MANIFEST, null, 2))
    commit(r, 'fix manifest')
    const res = runGuard(r)
    assert.equal(res.status, 2, res.stderr)
  }))

test('B4b base manifest with a field error the branch fixes still supplies demand and exits 0 when satisfied', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) => {
        m.pages.push(structuredClone(m.pages[0]))
      },
    })
    r.write(LIST, 'export const x = 2\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    r.write(MANIFEST_PATH, JSON.stringify(BASE_MANIFEST, null, 2))
    commit(r, 'fix duplicate slug, edit, doc')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes, coverage-check-dropped
test('B5 uncovered route.js and page.ts exit 1 as coverage findings', () =>
  withRepo((r) => {
    baseline(r, {
      extra: {
        'apps/web/app/x/route.js': 'export function GET() {}\n',
        'apps/web/app/y/page.ts': 'export default function P() {}\n',
      },
    })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('apps/web/app/x/route.js'), res.stderr)
    assert.ok(res.stderr.includes('apps/web/app/y/page.ts'), res.stderr)
  }))

// GROUP: scope-test-files-not-ignored
test('B6 a spec file under apps/web needs no cover', () =>
  withRepo((r) => {
    baseline(r, {
      extra: { 'apps/web/app/z/thing.spec.ts': 'export const a = 1\n' },
    })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: trailer-reason-length-dropped, reason-length-counts-punctuation
test('B7 punctuation-padded empty reason in a Docs-unchanged trailer exits 1', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, trailer('students', 'intentional!!!!!!!!!!!!!!!!!!!!'))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
  }))
