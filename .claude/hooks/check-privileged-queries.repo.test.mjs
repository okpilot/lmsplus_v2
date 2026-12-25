// Run: node --test .claude/hooks/check-privileged-queries.repo.test.mjs
//
// The real tree, the imports of test code that Biome refuses, the key, and the runs that exit 2.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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
  TYPES,
  tsconfig,
  typesSource,
  withRepo,
} from './check-privileged-queries.testkit.mjs'
import { assertUsable, runNode } from './spawn.testkit.mjs'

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

const CODES = `${A}/internal-exams/queries.ts`
const ATTEMPTS = `${A}/internal-exams/attempts-queries.ts`
const STUDENTS = `${A}/students/queries.ts`
const GROUP_FILTER = 'student_group_members!student_group_members_user_id_fkey!inner'
const ENTRY = 'exam_sitting_entries!internal_exam_codes_sitting_entry_fkey'
const SITTING = 'exam_sittings!exam_sitting_entries_sitting_id_organization_id_fkey'
const SESSION = ['quiz_sessions!consumed_session_id', 'quiz_sessions!consumed_session_id!inner']
// The column list of both attempt queries comes from one function: each line has all its embeds.
const ATTEMPT_EMBEDS = [
  'easa_subjects!subject_id',
  'users!student_id',
  'users!student_id!inner',
  GROUP_FILTER,
  'internal_exam_codes!consumed_session_id',
  'internal_exam_codes!consumed_session_id!inner',
  ENTRY,
  `${ENTRY}!inner`,
  SITTING,
]
const BUILT = [
  [
    STUDENTS,
    'fetchPage',
    [
      'course_enrolments!course_enrolments_user_id_fkey',
      'student_group_members!student_group_members_user_id_fkey',
      GROUP_FILTER,
    ],
  ],
  [STUDENTS, 'countAll', [GROUP_FILTER]],
  [CODES, 'listInternalExamCodes', SESSION],
  [
    CODES,
    'listInternalExamCodes',
    [ENTRY, SITTING, 'easa_subjects!subject_id', 'users!student_id', ...SESSION],
  ],
  [ATTEMPTS, 'selectAttemptsPage', ATTEMPT_EMBEDS],
  [ATTEMPTS, 'listInternalExamAttempts', ATTEMPT_EMBEDS],
]

test('the committed list has the embeds of each query with a built column list', () => {
  const { lines } = JSON.parse(readFileSync(join(ROOT, LIST), 'utf8'))
  const files = [STUDENTS, CODES, ATTEMPTS]
  const built = lines.filter((l) => files.includes(l.file) && l.columns && l.columns !== '*')
  const sorted = (rows) =>
    rows.map(([f, name, e]) => JSON.stringify([f, name, [...e].sort()])).sort()
  assert.deepEqual(sorted(built.map((l) => [l.file, l.function, l.embeds ?? []])), sorted(BUILT))
})

// ---------------------------------------------------------------- the imports of test code

/** The files of `files` that `noRestrictedImports` of the committed biome.json refuses. */
function refusedImports(files) {
  const dir = mkdtempSync(join(tmpdir(), 'privileged-queries-biome-'))
  try {
    for (const name of ['biome.json', 'biome-plugins'])
      cpSync(join(ROOT, name), join(dir, name), { recursive: true })
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    const rule = 'lint/style/noRestrictedImports'
    const args = [
      'lint',
      `--only=${rule.slice(5)}`,
      '--vcs-enabled=false',
      '--reporter=github',
      '.',
    ]
    const biome = join(ROOT, 'node_modules/.bin/biome')
    const r = spawnSync(biome, args, { cwd: dir, encoding: 'utf8', timeout: 60_000 })
    assertUsable('biome', r, 60_000)
    const refused = `${r.stdout}\n${r.stderr}`
      .split('\n')
      .filter((l) => l.includes(`title=${rule},`))
    assert.equal(r.status, refused.length ? 1 : 0, r.stderr)
    return refused
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const TEST_CODE = {
  'the e2e folder': '../e2e/helper',
  'integration support': './integration-support/seed',
  'an __integration__ folder': '../../../packages/db/src/__integration__/setup',
  'a test file': './a.test',
  'a spec file': './a.spec',
  'the test helpers of the database package': '../../../packages/db/src/test-helpers',
}

for (const [label, path] of Object.entries(TEST_CODE)) {
  // GROUP: e2e-import-accepted, integration-support-import-accepted,
  // integration-folder-import-accepted, test-file-import-accepted, spec-file-import-accepted,
  // test-helpers-import-accepted
  test(`Biome refuses an import of ${label} in an app file and in a package file`, () => {
    const files = {
      [NEW]: `import { a } from '${path}'\nexport const b = a\n`,
      'apps/web/lib/later.ts': `export const b = () => import('${path}')\n`,
      'packages/ui/src/new.ts': `import { a } from '${path}'\nexport const b = a\n`,
    }
    const refused = refusedImports(files)
    assert.equal(refused.length, 3, refused.join('\n'))
    for (const file of Object.keys(files))
      assert.ok(
        refused.some((r) => r.includes(file)),
        file,
      )
  })
}

// GROUP: test-helpers-exception-dropped
test('Biome accepts test code in a test file and in test-helpers.ts', () => {
  const body = "import { a } from './__integration__/setup'\nexport const b = a\n"
  const files = { 'packages/db/src/test-helpers.ts': body, 'packages/db/src/a.test.ts': body }
  assert.deepEqual(refusedImports(files), [])
})

// ---------------------------------------------------------------- the key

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
  'the key name in a file of another package that nothing imports': [
    'packages/ui/src/other.ts',
    keyRead,
  ],
  'the key name in a package file outside src': ['packages/ui/other.ts', keyRead],
}

for (const [label, [file, body]] of Object.entries(KEY_USES)) {
  // GROUP: key-name-accepted, own-client-accepted, key-name-in-packages-accepted,
  // package-file-outside-src-not-read
  test(`refuses ${label}`, () => {
    withRepo({}, (repo) => {
      assertListed(repo)
      repo.write(file, body)
      assertRefused(repo, file)
    })
  })
}

test('accepts the key name in tests of the app and of the packages', () => {
  withRepo({}, (repo) => {
    assertListed(repo)
    repo.write('apps/web/lib/key.test.ts', keyRead)
    repo.write('apps/web/e2e/key.ts', keyRead)
    repo.write('packages/db/src/key.test.ts', keyRead)
    repo.write('packages/db/src/__integration__/setup.ts', keyRead)
    repo.write('packages/ui/src/key.test.ts', keyRead)
    assertPasses(repo)
  })
})

// ---------------------------------------------------------------- could not run

/** A passing repo exits 2 after `breakIt`, with a message that matches `message`. */
function exits2(breakIt, message = /could not run/) {
  withRepo({}, (repo) => {
    assertListed(repo)
    breakIt(repo)
    const r = run(repo)
    assert.equal(r.status, 2, r.out)
    assert.match(r.stderr, message)
  })
}

// GROUP: could-not-run-passes
test('exits 2 when the list file is absent', () => {
  exits2((repo) => repo.remove(LIST), /cannot read \.claude\/privileged-queries\.json \(ENOENT/)
})

test('exits 2 when the list file is not JSON', () => {
  exits2(
    (repo) => repo.write(LIST, '{ not json'),
    /cannot read \.claude\/privileged-queries\.json \(.*JSON/,
  )
})

test('exits 2 when the types file cannot be read', () => {
  exits2((repo) => repo.remove(TYPES), /cannot read packages\/db\/src\/types\.ts/)
})

test('exits 2 when the client file exports no client', () => {
  exits2((repo) => repo.write(ADMIN, 'export type Client = string\n'), /exports no client/)
})

test('exits 2 outside a git repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'privileged-queries-nogit-'))
  try {
    const r = run({ dir })
    assert.equal(r.status, 2, r.out)
    assert.match(r.stderr, /could not run: .*git rev-parse/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exits 2 when the program cannot be built without its tsconfig', () => {
  exits2((repo) => repo.remove(TSCONFIG))
})

test('exits 2 when the module of the client is absent', () => {
  exits2((repo) => repo.remove(ADMIN))
})

// GROUP: unresolved-import-accepted
test('exits 2 when an import of the client does not resolve', () => {
  exits2((repo) => repo.write(TSCONFIG, tsconfig({ paths: { '@repo/db/admin': ['./none.ts'] } })))
})

// GROUP: client-import-to-another-file-accepted
test('exits 2 when the import of the client leads to another file', () => {
  exits2((repo) => {
    repo.write('apps/web/lib/other-admin.ts', 'export const adminClient = 1\n')
    repo.write(TSCONFIG, tsconfig({ paths: { '@repo/db/admin': ['./lib/other-admin.ts'] } }))
    repo.write('apps/web/lib/user.ts', `${IMPORT}export const a = adminClient\n`)
  }, /the import '@repo\/db\/admin' of .* does not resolve/)
})

// GROUP: outside-program-accepted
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
