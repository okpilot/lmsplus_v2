// Run: node --test .claude/hooks/check-docs-freshness.migrations-demand.test.mjs
// Migration page demand from the HEAD and base manifests.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BASE_MANIFEST,
  baseline,
  commit,
  MANIFEST_PATH,
  runGuard,
  withRepo,
} from './check-docs-freshness.testkit.mjs'

const STUDENTS_MD = 'apps/web/content/docs/students.md'
const FOO = 'supabase/migrations/002_foo.sql'
const BAR = 'supabase/migrations/003_bar.sql'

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

test('new migration mapped to a page whose .md changed, no trailer, exits 0', () =>
  withRepo((r) => {
    baseline(r)
    const m = structuredClone(BASE_MANIFEST)
    m.pages[0].covers.push('supabase/migrations/*foo*')
    r.write(MANIFEST_PATH, JSON.stringify(m, null, 2))
    r.write('supabase/migrations/002_foo.sql', 'select 2;\n')
    r.write('apps/web/content/docs/students.md', '# Students\n\nUpdated.\n')
    commit(r, 'add migration')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: migrations-demand-ignores-base-pages
test('migration covered at base, glob removed, page .md changed, exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withFooGlob })
    writeManifest(r, dropFooGlob)
    r.write(FOO, 'select 2;\n')
    r.write(STUDENTS_MD, '# Students\n\nUpdated.\n')
    commit(r, 'drop glob, add migration')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('migration covered at base, glob removed, page .md unchanged, exits 1 naming the page', () =>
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
test('with a second migration no page covers, exits 1 naming migrations and only that path', () =>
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
