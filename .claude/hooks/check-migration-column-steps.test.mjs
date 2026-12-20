// Run: node --test .claude/hooks/check-migration-column-steps.test.mjs
//
// R-MIG-02 matcher, lexer and flag handling, driven through the spawned guard.
// Git-facing cases: check-migration-column-steps.repo.test.mjs.

import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import {
  ADDED,
  cleanEnv,
  GUARD,
  gradeAdded,
  MP,
  runGuard,
  withRepo,
} from './check-migration-column-steps.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

function assertFinding(sql) {
  const res = gradeAdded(sql)
  assert.equal(res.status, 1, `${sql}\n${res.stderr}`)
  assert.ok(res.stderr.includes(ADDED), res.stderr)
  assert.match(res.stderr, /R-MIG-02/)
}

function assertClean(sql) {
  const res = gradeAdded(sql)
  assert.equal(res.status, 0, `${sql}\n${res.stderr}`)
}

function assertUsage(res) {
  assert.equal(res.status, 2, res.stderr)
  assert.match(res.stderr, /usage/i)
}

test('exits 2 with usage when no flag is given', () =>
  withRepo((r) => assertUsage(runGuard(r, []))))

test('exits 2 when --base has no ref', () => withRepo((r) => assertUsage(runGuard(r, ['--base']))))

test('exits 2 on an unknown flag', () => withRepo((r) => assertUsage(runGuard(r, ['--bogus']))))

test('exits 2 when --base-merge-parent is combined with --base', () =>
  withRepo((r) => assertUsage(runGuard(r, [MP, '--base', 'master']))))

for (const sql of [
  'ALTER TABLE t RENAME COLUMN a TO b;\n',
  'alter table t rename column a to b;\n',
  'ALTER TABLE t RENAME a TO b;\n',
]) {
  test(`fails a migration that renames a column: ${JSON.stringify(sql)}`, () => assertFinding(sql))
}

for (const sql of [
  'ALTER TABLE t ALTER COLUMN a TYPE bigint;\n',
  'ALTER TABLE t ALTER COLUMN a SET DATA TYPE text;\n',
  'ALTER TABLE t ALTER a TYPE int;\n',
]) {
  test(`fails a migration that retypes a column: ${JSON.stringify(sql)}`, () => assertFinding(sql))
}

test('fails a rename or retype split across lines and tabs', () => {
  assertFinding('ALTER TABLE t\n  ALTER COLUMN a\n    SET DATA\n    TYPE text;\n')
  assertFinding('ALTER TABLE t RENAME\n COLUMN a\n\tTO b;\n')
})

test('fails a rename of a quoted column name containing a space', () =>
  assertFinding('ALTER TABLE t RENAME COLUMN "my col" TO b;\n'))

test('fails a rename of a non-ASCII column name', () =>
  assertFinding('ALTER TABLE t RENAME COLUMN größe TO x;\n'))

for (const sql of [
  'ALTER TABLE t RENAME TO u;\n',
  'ALTER TABLE t RENAME CONSTRAINT a TO b;\n',
  'ALTER INDEX i RENAME TO j;\n',
  'ALTER TABLE t ALTER COLUMN a DROP NOT NULL;\n',
  'ALTER TABLE t ALTER COLUMN a SET DEFAULT 1;\n',
  'ALTER TABLE t ALTER COLUMN a SET NOT NULL;\n',
  'ALTER TABLE t ADD COLUMN type text;\n',
  "CREATE TYPE mood AS ENUM ('a');\n",
  'ALTER TABLE t ADD COLUMN rename_to int;\n',
  'ALTER TABLE t ALTER COLUMN a TYPE_X;\n',
  'ALTER TABLE t ALTER COLUMN a TYPED;\n',
]) {
  test(`passes a migration with no column rename or retype: ${JSON.stringify(sql)}`, () =>
    assertClean(sql))
}

test('ignores a rename or retype that sits in a comment', () => {
  assertClean('-- ALTER TABLE t RENAME COLUMN a TO b;\nselect 1;\n')
  assertClean('/* ALTER TABLE t ALTER COLUMN a TYPE int */ select 1;\n')
  assertClean('/* /* x */ ALTER TABLE t RENAME COLUMN a TO b; */ select 1;\n')
})

test('fails positional format placeholders', () => {
  assertFinding("SELECT format('ALTER TABLE %1$I RENAME COLUMN %2$I TO %3$I', t, a, b);\n")
  assertFinding("SELECT format('ALTER TABLE %I ALTER COLUMN %2$I TYPE %3$s', t, a, ty);\n")
})

test('fails a U& escaped identifier', () => {
  assertFinding('ALTER TABLE t RENAME COLUMN U&"d\\0061t" TO b;\n')
  assertFinding('ALTER TABLE t ALTER COLUMN U&"d\\0061t" TYPE int;\n')
})

test('fails a quoted name with no whitespace around it', () => {
  assertFinding('ALTER TABLE t RENAME COLUMN"a"TO b;\n')
  assertFinding('ALTER TABLE t ALTER COLUMN"a"TYPE int;\n')
  assertFinding('ALTER TABLE t RENAME"a"TO"b";\n')
})

test('passes RAISE message text', () =>
  assertClean("DO $$ BEGIN RAISE EXCEPTION 'cannot alter the type'; END $$;\n"))

test('passes COMMENT ON text', () =>
  assertClean("COMMENT ON COLUMN t.c IS 'Rename foo to bar later';\n"))

test('ignores a comment inside a dollar-quoted body', () => {
  assertClean(
    'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN -- rename x to y later\n NULL; END $$;\n',
  )
  assertClean(
    'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN /* alter a type b */ NULL; END $$;\n',
  )
})

test('passes a dollar-quoted text body with an apostrophe', () => assertClean("SELECT $$it's$$;\n"))

test('fails EXECUTE DDL after a RAISE statement', () =>
  assertFinding(
    "DO $$ BEGIN IF x THEN RAISE NOTICE 'a'; END IF; EXECUTE 'ALTER TABLE t RENAME COLUMN a TO b'; END $$;\n",
  ))

test('fails EXECUTE DDL after a quoted dash string in a body', () =>
  assertFinding(
    "DO $$ BEGIN EXECUTE '--'; EXECUTE 'ALTER TABLE t RENAME COLUMN a TO b'; END $$;\n",
  ))

test('imports the module with no script path', () => {
  const res = runNode(
    'check-migration-column-steps',
    ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(GUARD).href)})`],
    { env: cleanEnv(tmpdir()) },
  )
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stdout, '')
  assert.equal(res.stderr, '')
})

test('fails a rename that follows a double dash inside a string, identifier or dollar quote', () => {
  assertFinding("SELECT '--'; ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding('SELECT "--"; ALTER TABLE t RENAME COLUMN a TO b;\n')
  assertFinding('SELECT $$--$$; ALTER TABLE t RENAME COLUMN a TO b;\n')
})

test('fails dynamic DDL inside a string or a DO block', () => {
  assertFinding("EXECUTE 'ALTER TABLE t RENAME COLUMN a TO b';\n")
  assertFinding('DO $$ BEGIN ALTER TABLE t ALTER COLUMN a TYPE int; END $$;\n')
})

test('fails format() DDL whose names are placeholders', () =>
  assertFinding("SELECT format('ALTER TABLE t RENAME COLUMN %I TO %I', a, b);\n"))

test('lexes $1, a$b$ identifiers, plain backslashes, E strings and U& strings correctly', () => {
  assertFinding('SELECT $1; ALTER TABLE t RENAME COLUMN a TO b;\n')
  assertFinding('SELECT a$b$ FROM t; -- c\nALTER TABLE t RENAME COLUMN a TO b;\n')
  assertClean("SELECT '\\'; -- ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding("SELECT E'\\''; ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding("SELECT U&'d\\0061t'; ALTER TABLE t RENAME COLUMN a TO b;\n")
})

test('exits 2 on an unterminated block comment or string', () => {
  for (const sql of ['/* never closed\nselect 1;\n', "select 'never closed;\n"]) {
    const res = gradeAdded(sql)
    assert.equal(res.status, 2, res.stderr)
  }
})

test('reports the line of the match after comments are blanked', () => {
  const res = gradeAdded('-- one\n/* two\nthree */\nALTER TABLE t RENAME COLUMN a TO b;\n')
  assert.equal(res.status, 1, res.stderr)
  assert.match(res.stderr, new RegExp(`${ADDED}:4\\b`))
})
