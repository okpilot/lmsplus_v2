// Run: node --test .claude/hooks/check-docs-freshness.base-slug-waiver.test.mjs
// Waiver naming a page present only at base (#2023 round 8). Acceptance criterion H1 in the test name.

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

// GROUP: base-slugs-not-known
test('H1 waiver naming a page that exists only at base is not an unknown page', () =>
  withRepo((r) => {
    baseline(r)
    r.write('apps/web/app/app/admin/students/list.ts', 'export const x = 2\n')
    commit(r, `fix: change\n\nDocs-unchanged: students — ${GOOD_REASON}`)
    const renamed = { ...BASE_MANIFEST.pages[0], slug: 'people', title: 'People' }
    r.write(
      MANIFEST_PATH,
      JSON.stringify({ pages: [renamed], exempt: BASE_MANIFEST.exempt }, null, 2),
    )
    r.write('apps/web/content/docs/people.md', '# People\n\nStub.\n')
    rmSync(join(r.dir, 'apps/web/content/docs/students.md'))
    commit(r, 'docs: rename students page to people')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
    assert.ok(!res.stderr.includes('unknown page'), res.stderr)
  }))
