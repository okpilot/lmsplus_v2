// Run: node --test .claude/hooks/check-docs-freshness.waiver-grammar.test.mjs
// Docs-unchanged trailer separator, key case, slug grammar.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  baseline,
  commit,
  GOOD_REASON,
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

// GROUP: slug-backtracks-on-hyphen
test('trailer with no separator exits 1 saying malformed and does not waive roles', () =>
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
test('trailer with an en dash separator exits 1 saying malformed', () =>
  withRepo((r) => {
    baseline(r, { mutate: withRoles, extra: rolesFiles })
    r.write(ROLES_PERMS, `${STUB}// edit\n`)
    commit(r, msg(`roles-permissions – ${GOOD_REASON}`))
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
  }))

// GROUP: spaced-hyphen-separator-rejected
test('trailer with a spaced hyphen separator waives roles-permissions and exits 0', () =>
  withRepo((r) => {
    baseline(r, { mutate: withRoles, extra: rolesFiles })
    r.write(ROLES_PERMS, `${STUB}// edit\n`)
    commit(r, msg(`roles-permissions - ${GOOD_REASON}`))
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('lowercase trailer key exits 1 with malformed and the expected form', () =>
  withRepo((r) => {
    baseline(r)
    r.write('apps/web/app/app/admin/students/list.ts', 'export const x = 2\n')
    commit(r, `branch change\n\ndocs-unchanged: quiz — ${GOOD_REASON}`)
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
    assert.ok(res.stderr.includes('Docs-unchanged: <slug> — <reason>'), res.stderr)
  }))
