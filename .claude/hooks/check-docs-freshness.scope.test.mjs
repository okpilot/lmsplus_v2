// Run: node --test .claude/hooks/check-docs-freshness.scope.test.mjs
// Scope: every tracked non-test apps/web file (docs content excluded) is covered or exempt (#2029).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { baseline, GOOD_REASON, runGuard, withRepo } from './check-docs-freshness.testkit.mjs'

const HELPER = 'apps/web/lib/helper.ts'
const PLAIN = 'export const helper = 1\n'

// CONTROL: red
// GROUP: check-docs-freshness-always-passes, coverage-check-dropped
test('K1 uncovered plain code file under apps/web exits 1 and is named', () =>
  withRepo((r) => {
    baseline(r, { extra: { [HELPER]: PLAIN } })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes(HELPER), res.stderr)
  }))

// GROUP: scope-narrowed-to-code, coverage-check-dropped
test('K2 uncovered non-code file under apps/web exits 1 and is named', () =>
  withRepo((r) => {
    const svg = 'apps/web/public/logo.svg'
    baseline(r, { extra: { [svg]: '<svg/>\n' } })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes(svg), res.stderr)
  }))

// CONTROL: green
// GROUP: check-docs-freshness-always-blocks
test('K3 plain code file matched by an exempt entry exits 0', () =>
  withRepo((r) => {
    baseline(r, {
      extra: { [HELPER]: PLAIN },
      mutate: (m) => {
        m.exempt.push({ path: 'apps/web/lib/**', reason: GOOD_REASON })
      },
    })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: scope-docs-dir-included
test('K4 docs content under apps/web/content/docs needs no cover', () =>
  withRepo((r) => {
    baseline(r, { extra: { 'apps/web/content/docs/extra.json': '{}\n' } })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: scope-test-files-not-ignored
test('K5 test files and _test fixtures under apps/web need no cover', () =>
  withRepo((r) => {
    baseline(r, {
      extra: {
        'apps/web/lib/helper.test.ts': 'export {}\n',
        'apps/web/lib/_test/fx.ts': 'export {}\n',
      },
    })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: scope-outside-apps-web-included
test('K6 uncovered file outside apps/web needs no cover', () =>
  withRepo((r) => {
    baseline(r, { extra: { 'scripts/x.ts': PLAIN } })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: e2e-dir-not-ignored
test('K7 non-spec e2e helper under apps/web/e2e needs no cover', () =>
  withRepo((r) => {
    baseline(r, { extra: { 'apps/web/e2e/helpers/x.ts': PLAIN } })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))
