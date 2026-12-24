// Run: node --test .claude/hooks/check-privileged-queries.repo.test.mjs
//
// #2303 PR 3a: C5 and the real tree, C8 (the key) and C9 (could not run).
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  ADMIN,
  assertListed,
  assertPasses,
  assertRefused,
  GUARD,
  HOOKS,
  IMPORT,
  KEY,
  LIST,
  run,
  TSCONFIG,
  tsconfig,
  typesSource,
  withRepo,
} from './check-privileged-queries.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const ROOT = join(HOOKS, '..', '..')
const NEW = 'apps/web/lib/new.ts'

// ---------------------------------------------------------------- the real tree

const A = 'apps/web/app/app/admin'
const FILES = [
  `${A}/dashboard/queries.ts`,
  `${A}/dashboard/students/[id]/queries.ts`,
  `${A}/internal-exams/_offset-query.ts`,
  `${A}/internal-exams/attempts-queries.ts`,
  `${A}/internal-exams/email-queries.ts`,
  `${A}/internal-exams/notice-queries.ts`,
  `${A}/internal-exams/queries.ts`,
  `${A}/internal-exams/sittings/invigilator-lookup.ts`,
  `${A}/internal-exams/sittings/invigilator-reads.ts`,
  `${A}/internal-exams/sittings/people-lookup.ts`,
  `${A}/questions/actions/soft-delete-question.ts`,
  `${A}/students/actions/create-student-profile.ts`,
  `${A}/students/actions/create-student.ts`,
  `${A}/students/actions/export-student-data.ts`,
  `${A}/students/actions/toggle-student-status-mutations.ts`,
  `${A}/students/actions/toggle-student-status.ts`,
  `${A}/students/actions/update-student.ts`,
  `${A}/students/login-instructions-recipient.ts`,
  `${A}/students/queries.ts`,
  'apps/web/lib/auth/password-pending-marker.ts',
  'apps/web/lib/auth/recovery-code.ts',
  'apps/web/lib/gdpr/collect-staff-records-query.ts',
  'apps/web/lib/gdpr/collect-user-data-queries.ts',
  'apps/web/lib/gdpr/collect-user-data.ts',
  'apps/web/lib/gdpr/collect-user-progress-query.ts',
  'apps/web/lib/queries/admin-quiz-report.ts',
  'apps/web/lib/queries/admin-report-helpers.ts',
  'apps/web/lib/queries/answered-item-counts.ts',
  'apps/web/lib/queries/resolve-subject-info.ts',
]

test('the committed list names exactly the 29 files that use the client', () => {
  assert.ok(existsSync(join(ROOT, LIST)), `${LIST} does not exist`)
  const { lines } = JSON.parse(readFileSync(join(ROOT, LIST), 'utf8'))
  assert.deepEqual([...new Set(lines.map((l) => l.file))].sort(), [...FILES].sort())
})

test('the app code of this repo passes with the committed list', () => {
  assertPasses({ dir: ROOT })
})

// ---------------------------------------------------------------- C8: the key

const keyRead = `declare const process: { env: Record<string, string> }
export const key = process.env.${KEY}
`
const ownClient = `import { createClient } from '@supabase/supabase-js'
export const own = createClient('http://local', 'k')
`

const KEY_USES = {
  'the key name in an app file': [NEW, keyRead],
  'a client built with createClient in an app file': [NEW, ownClient],
  'the key name in a second file of packages/db/src': ['packages/db/src/other.ts', keyRead],
}

for (const [label, [file, body]] of Object.entries(KEY_USES)) {
  test(`refuses ${label}`, () => {
    withRepo({}, (repo) => {
      assertListed(repo)
      repo.write(file, body)
      assertRefused(repo, file)
    })
  })
}

test('accepts the key name in tests of the app and of packages/db', () => {
  withRepo({}, (repo) => {
    assertListed(repo)
    repo.write('apps/web/lib/key.test.ts', keyRead)
    repo.write('apps/web/e2e/key.ts', keyRead)
    repo.write('packages/db/src/key.test.ts', keyRead)
    repo.write('packages/db/src/__integration__/setup.ts', keyRead)
    assertPasses(repo)
  })
})

// ---------------------------------------------------------------- C9: could not run

/** A passing repo exits 2 after `breakIt`. */
function exits2(breakIt, files = {}) {
  withRepo(files, (repo) => {
    assertListed(repo)
    breakIt(repo)
    const r = run(repo)
    assert.equal(r.status, 2, r.out)
  })
}

test('exits 2 when the program cannot be built without its tsconfig', () => {
  exits2((repo) => repo.remove(TSCONFIG))
})

test('exits 2 when the module of the client is absent', () => {
  exits2((repo) => repo.remove(ADMIN))
})

test('exits 2 when an import of the client does not resolve', () => {
  exits2((repo) => repo.write(TSCONFIG, tsconfig({ paths: { '@repo/db/admin': ['./none.ts'] } })))
})

test('exits 2 when an app file of git is not in the program', () => {
  exits2((repo) => {
    repo.write(TSCONFIG, tsconfig({ exclude: ['legacy'] }))
    repo.write('apps/web/legacy/old.ts', 'export const old = 1\n')
  })
})

test('accepts the three config files that stand outside the program', () => {
  withRepo(
    {
      'apps/web/playwright.config.ts': 'export default {}\n',
      'apps/web/postcss.config.mjs': 'export default {}\n',
      'apps/web/vitest.integration.setup.ts': 'export default {}\n',
    },
    (repo) => {
      assertListed(repo)
    },
  )
})

test('exits 2 when typescript cannot be loaded', () => {
  assert.ok(existsSync(GUARD), 'the guard does not exist')
  const dir = mkdtempSync(join(tmpdir(), 'privileged-queries-nots-'))
  try {
    const hooks = join(dir, '.claude', 'hooks')
    mkdirSync(hooks, { recursive: true })
    for (const name of readdirSync(HOOKS))
      if (name.endsWith('.mjs') && !/\.(test|testkit)\.mjs$/.test(name))
        copyFileSync(join(HOOKS, name), join(hooks, name))
    mkdirSync(join(dir, 'packages/db/src'), { recursive: true })
    writeFileSync(join(dir, 'packages/db/src/types.ts'), typesSource())
    withRepo({ [NEW]: `${IMPORT}export const a = 1\n` }, (repo) => {
      const copy = join(hooks, 'check-privileged-queries.mjs')
      const r = runNode('check-privileged-queries', [copy], { cwd: repo.dir })
      assert.equal(r.status, 2, r.stderr)
      assert.match(r.stderr, /typescript/i)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
