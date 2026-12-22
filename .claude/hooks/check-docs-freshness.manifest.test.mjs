// Run: node --test .claude/hooks/check-docs-freshness.manifest.test.mjs
// A10a: requiredPages over the REAL manifest. Assumed signature: requiredPages(manifest, paths)
// returns an iterable of slugs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { requiredPages } from './check-docs-freshness.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const load = () => JSON.parse(readFileSync(join(ROOT, 'apps/web/content/docs/pages.json'), 'utf8'))
const slugsFor = (p) => [...requiredPages(load(), [p])].sort()

const CASES = [
  ['apps/web/app/app/admin/students/page.tsx', 'students'],
  ['apps/web/app/app/settings/actions.ts', 'my-settings'],
  ['apps/web/app/api/invigilation/attempt-notes/route.ts', 'invigilation'],
  ['apps/web/app/app/quiz/session/[id]/page.tsx', 'quiz'],
]
for (const [path, slug] of CASES) {
  test(`A10a real manifest: ${path} requires ${slug}`, () => {
    assert.ok(slugsFor(path).includes(slug), `got ${JSON.stringify(slugsFor(path))}`)
  })
}
