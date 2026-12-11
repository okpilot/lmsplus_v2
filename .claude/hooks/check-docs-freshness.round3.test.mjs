// Run: node --test .claude/hooks/check-docs-freshness.round3.test.mjs
// Migration demand from HEAD manifest, trailer slug/separator grammar, manifest slug format (#2023 round 3). Acceptance criteria D1-D6 in the test names.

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

const page = (slug, covers) => ({
  slug,
  title: slug,
  section: 'admin',
  status: 'live',
  issues: [],
  covers,
})
const ROLES = 'apps/web/app/app/admin/roles/page.tsx'
const ROLES_PERMS = 'apps/web/app/app/admin/roles-permissions/page.tsx'
const STUB = 'export default function P() { return null }\n'
const rolesFiles = {
  [ROLES]: STUB,
  [ROLES_PERMS]: STUB,
  'apps/web/content/docs/roles.md': '# Roles\n',
  'apps/web/content/docs/roles-permissions.md': '# Roles permissions\n',
}
const withRoles = (m) => {
  m.pages.push(page('roles', ['apps/web/app/app/admin/roles/**']))
  m.pages.push(page('roles-permissions', ['apps/web/app/app/admin/roles-permissions/**']))
}
const msg = (line) => `branch change\n\nDocs-unchanged: ${line}`

test('D1 new migration mapped to a page whose .md changed, no trailer, exits 0', () =>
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

// GROUP: slug-backtracks-on-hyphen
test('D2 trailer with no separator exits 1 saying malformed and does not waive roles', () =>
  withRepo((r) => {
    baseline(r, { mutate: withRoles, extra: rolesFiles })
    r.write(ROLES, `${STUB}// edit\n`)
    commit(r, msg('roles-permissions page text still matches the new code'))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
    assert.ok(res.stderr.includes(ROLES), res.stderr)
  }))

// GROUP: slug-backtracks-on-hyphen
test('D3 trailer with an en dash separator exits 1 saying malformed', () =>
  withRepo((r) => {
    baseline(r, { mutate: withRoles, extra: rolesFiles })
    r.write(ROLES_PERMS, `${STUB}// edit\n`)
    commit(r, msg(`roles-permissions – ${GOOD_REASON}`))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
  }))

// GROUP: spaced-hyphen-separator-rejected
test('D4 trailer with a spaced hyphen separator waives roles-permissions and exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withRoles, extra: rolesFiles })
    r.write(ROLES_PERMS, `${STUB}// edit\n`)
    commit(r, msg(`roles-permissions - ${GOOD_REASON}`))
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('D5 lowercase trailer key exits 1 with malformed and the expected form', () =>
  withRepo((r) => {
    baseline(r)
    r.write('apps/web/app/app/admin/students/list.ts', 'export const x = 2\n')
    commit(r, `branch change\n\ndocs-unchanged: quiz — ${GOOD_REASON}`)
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
    assert.ok(res.stderr.includes('Docs-unchanged: <slug> — <reason>'), res.stderr)
  }))

// GROUP: slug-manifest-trailer-split
test('D6 manifest page slug with a trailing hyphen exits 1', () =>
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
