// Run: node --test .claude/hooks/check-docs-freshness.test.mjs
// Pure helpers of the docs-freshness guard (#2023).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { globToRegExp } from './check-docs-freshness.mjs'

const m = (glob, path) => globToRegExp(glob).test(path)

// GROUP: glob-double-star-slash-needs-a-dir
test('globToRegExp: root-level **/page.tsx matches a root file (**/ = zero dirs)', () => {
  assert.equal(m('**/page.tsx', 'page.tsx'), true)
  assert.equal(m('**/page.tsx', 'a/b/page.tsx'), true)
})

test('globToRegExp: [id] and (group) segments match literally', () => {
  const g = 'apps/web/app/quiz/session/[id]/page.tsx'
  assert.equal(m(g, g), true)
  assert.equal(m(g, 'apps/web/app/quiz/session/i/page.tsx'), false)
  assert.equal(m('apps/web/app/(auth)/**', 'apps/web/app/(auth)/login/page.tsx'), true)
  assert.equal(m('apps/web/app/(auth)/**', 'apps/web/app/auth/login/page.tsx'), false)
})

// GROUP: glob-star-crosses-slash
test('globToRegExp: * does not cross /', () => {
  assert.equal(m('apps/web/app/*/page.tsx', 'apps/web/app/a/page.tsx'), true)
  assert.equal(m('apps/web/app/*/page.tsx', 'apps/web/app/a/b/page.tsx'), false)
})

test('globToRegExp: ? is one char except /; ** matches anything; dots literal', () => {
  assert.equal(m('a/?.ts', 'a/x.ts'), true)
  assert.equal(m('a/?.ts', 'a/xy.ts'), false)
  assert.equal(m('a/?.ts', 'a//.ts'), false)
  assert.equal(m('a/**', 'a/b/c/d.ts'), true)
  assert.equal(m('a/b.ts', 'a/bxts'), false)
})
