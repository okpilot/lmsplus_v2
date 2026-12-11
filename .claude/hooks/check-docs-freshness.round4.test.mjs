// Run: node --test .claude/hooks/check-docs-freshness.round4.test.mjs
// Waiver outside the trailer paragraph, superseded waiver problems, per-path migration demand (#2023 round 4). Acceptance criteria E1-E8 in the test names.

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
const FOO = 'supabase/migrations/002_foo.sql'
const BAR = 'supabase/migrations/003_bar.sql'
const CO = 'Co-Authored-By: A <a@b.c>'
const waiver = (slug = 'students', reason = GOOD_REASON) => `Docs-unchanged: ${slug} — ${reason}`

const FOO_GLOB = 'supabase/migrations/*foo*'
const writeManifest = (r, mutate) => {
  const m = structuredClone(BASE_MANIFEST)
  mutate(m)
  r.write(MANIFEST_PATH, JSON.stringify(m, null, 2))
}
const withFooGlob = (m) => m.pages[0].covers.push(FOO_GLOB)
const dropFooGlob = (m) => {
  m.pages[0].covers = m.pages[0].covers.filter((c) => c !== FOO_GLOB)
}

// GROUP: waiver-outside-trailer-silent
test('E1 waiver in its own paragraph before Co-Authored-By exits 1 saying trailer paragraph', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: x\n\n${waiver()}\n\n${CO}`)
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /trailer paragraph/)
    assert.match(res.stderr, /students/)
  }))

// GROUP: superseded-waiver-problem-kept
test('E2 unusable waiver in an early commit is dropped when a later commit waives the same slug', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: a\n\n${waiver('students', 'too short')}`)
    r.write('README.md', 'later\n')
    commit(r, `fix: b\n\n${waiver()}`)
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('E3 malformed waiver in an early commit still fails after a later valid waiver', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: a\n\nDocs-unchanged: students – ${GOOD_REASON}`)
    r.write('README.md', 'later\n')
    commit(r, `fix: b\n\n${waiver()}`)
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
  }))

// GROUP: migrations-demand-ignores-base-pages
test('E4 migration covered at base, glob removed, page .md changed, exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withFooGlob })
    writeManifest(r, dropFooGlob)
    r.write(FOO, 'select 2;\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'drop glob, add migration')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('E5 migration covered at base, glob removed, page .md unchanged, exits 1 naming the page', () =>
  withRepo((r) => {
    baseline(r, { mutate: withFooGlob })
    writeManifest(r, dropFooGlob)
    r.write(FOO, 'select 2;\n')
    commit(r, 'drop glob, add migration')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /students/)
  }))

// GROUP: migrations-demand-ignores-base-pages, migrations-demand-slug-level-drop, migrations-from-base-manifest
test('E6 with a second migration no page covers, exits 1 naming migrations and only that path', () =>
  withRepo((r) => {
    baseline(r, { mutate: withFooGlob })
    writeManifest(r, dropFooGlob)
    r.write(FOO, 'select 2;\n')
    r.write(BAR, 'select 3;\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'drop glob, add migrations')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /migrations/)
    assert.ok(res.stderr.includes(BAR), res.stderr)
    assert.ok(!res.stderr.includes(FOO), res.stderr)
  }))

// GROUP: outside-trailer-loose-match
test('E7 prose line mentioning Docs-unchanged outside the trailer paragraph stays silent', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(
      r,
      `fix: x\n\nDocs-unchanged is the trailer agents write for pages\n\n${waiver()}\n${CO}`,
    )
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: outside-trailer-ignores-scissors
test('E8 waiver line after a scissors cut is not reported as outside the paragraph', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(
      r,
      `fix: x\n\n# ------------------------ >8 ------------------------\n${waiver()}\n\n${CO}`,
    )
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('E8 waiver line prefixed with # is not reported as outside the paragraph', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(r, `fix: x\n\n# ${waiver()}\n\n${CO}`)
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))
