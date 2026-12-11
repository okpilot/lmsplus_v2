// Run: node --test .claude/hooks/check-docs-freshness.review-fixes.test.mjs
// Review fixes (#2023 fixup 2). Acceptance criteria J1-J3 in the test names.

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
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

// GROUP: check-docs-freshness-always-passes, change-check-dropped, base-manifest-demand-dropped, base-field-error-demand-dropped
test('J1 base manifest with a field error keeps its demand: LIST edited, covers narrowed, students.md unchanged exits 1 naming students', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) => {
        m.pages.push(structuredClone(m.pages[0]))
      },
    })
    const head = structuredClone(BASE_MANIFEST)
    head.pages[0].covers = [STUDENTS_PAGE]
    r.write(MANIFEST_PATH, JSON.stringify(head, null, 2))
    r.write(LIST, 'export const x = 2\n')
    commit(r, 'edit list, narrow covers')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('students'), res.stderr)
  }))

// GROUP: check-docs-freshness-always-passes, coverage-check-dropped, use-server-prologue-first-line-only
test('J2 a use-server file with a use-strict prologue first and no cover exits 1 naming the file', () =>
  withRepo((r) => {
    baseline(r, {
      extra: {
        'apps/web/lib/x-actions.ts': "'use strict'\n'use server'\nexport const a = 1\n",
      },
    })
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('apps/web/lib/x-actions.ts'), res.stderr)
  }))

// GROUP: check-docs-freshness-always-blocks, waiver-crlf-not-normalised
test('J3 a CRLF commit message with a valid Docs-unchanged trailer exits 0', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    r.git('add', '-A')
    const file = join(r.dir, '.git', 'crlf-msg.txt')
    writeFileSync(
      file,
      `branch change\r\n\r\nbody line\r\n\r\nDocs-unchanged: students — ${GOOD_REASON}\r\n\r\n`,
    )
    r.git('commit', '-q', '--cleanup=verbatim', '-F', file)
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
    assert.ok(!res.stderr.includes('not in the trailer paragraph'), res.stderr)
  }))
