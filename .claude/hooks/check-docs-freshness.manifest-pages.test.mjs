// Run: node --test .claude/hooks/check-docs-freshness.manifest-pages.test.mjs
// Manifest page slug format and removed pages.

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

const page = (slug, covers) => ({
  slug,
  title: slug,
  section: 'admin',
  status: 'live',
  issues: [],
  covers,
})
const STUB = 'export default function P() { return null }\n'
const LIST = 'apps/web/app/app/admin/students/list.ts'

// GROUP: slug-manifest-trailer-split
test('manifest page slug with a trailing hyphen exits 1', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) => {
        m.pages.push(page('foo-', ['apps/web/app/app/admin/foo/**']))
      },
      extra: {
        'apps/web/content/docs/foo-.md': '# Foo\n',
        'apps/web/app/app/admin/foo/page.tsx': STUB,
      },
    })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /foo-/)
  }))

// GROUP: removed-page-remedy-offers-trailer
test('removed page with kept .md exits 1 telling to delete the .md, not to add a trailer', () =>
  withRepo((r) => {
    baseline(r)
    const m = structuredClone(BASE_MANIFEST)
    m.pages = []
    r.write(MANIFEST_PATH, JSON.stringify(m, null, 2))
    r.write(LIST, 'export const x = 2\n')
    commit(r, 'drop students page')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('delete `students.md`'), res.stderr)
    assert.ok(!res.stderr.includes('Docs-unchanged: students'), res.stderr)
  }))
