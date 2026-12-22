// Run: node --test .claude/hooks/check-docs-freshness.status.test.mjs
// Page status `building` (#2023 PR 2a). Acceptance criteria G1-G4 in the test names.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { baseline, runGuard, withRepo } from './check-docs-freshness.testkit.mjs'

const withStatus = (status, covers) => (m) => {
  m.pages.push({
    slug: 'overview',
    title: 'Overview',
    section: 'admin',
    status,
    issues: [],
    covers,
  })
}
const X = { 'apps/web/x.ts': 'export const x = 1\n' }
const EXTRA = {
  'apps/web/content/docs/overview.md': '# Overview\n',
}

// GROUP: status-building-dropped
test('G1 building page with a covers glob exits 0', () =>
  withRepo((r) => {
    baseline(r, { extra: { ...EXTRA, ...X }, mutate: withStatus('building', ['apps/web/x.ts']) })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: building-covers-not-required
test('G2 building page with empty covers exits 1 naming building and covers', () =>
  withRepo((r) => {
    baseline(r, { extra: EXTRA, mutate: withStatus('building', []) })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /building and needs at least one covers/)
  }))

// CONTROL: green
// GROUP: check-docs-freshness-always-blocks
test('G3 planned page with empty covers exits 0', () =>
  withRepo((r) => {
    baseline(r, { extra: EXTRA, mutate: withStatus('planned', []) })
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('G4 unknown status exits 1 with "not live, building or planned"', () =>
  withRepo((r) => {
    baseline(r, { extra: { ...EXTRA, ...X }, mutate: withStatus('bogus', ['apps/web/x.ts']) })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /not live, building or planned/)
  }))
