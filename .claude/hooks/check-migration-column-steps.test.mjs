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
  'ALTER TABLE t RENAME COLUMN type TO kind;\n',
  'ALTER TABLE t RENAME columns TO c;\n',
]) {
  // GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
  // z-flag-dropped, rename-regex-dropped, rename-column-keyword-required,
  // case-insensitive-flag-dropped, reserved-word-needs-word-end
  test(`fails a migration that renames a column: ${JSON.stringify(sql)}`, () => assertFinding(sql))
}

for (const sql of [
  'ALTER TABLE t ALTER COLUMN a TYPE bigint;\n',
  'ALTER TABLE t ALTER COLUMN a SET DATA TYPE text;\n',
  'ALTER TABLE t ALTER a TYPE int;\n',
  'ALTER TABLE t ALTER COLUMN type TYPE int;\n',
  'ALTER TABLE t ALTER policy TYPE int;\n',
]) {
  // GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
  // z-flag-dropped, retype-regex-dropped, set-data-branch-dropped, alter-column-keyword-required,
  // case-insensitive-flag-dropped
  test(`fails a migration that retypes a column: ${JSON.stringify(sql)}`, () => assertFinding(sql))
}

for (const sql of [
  'ALTER TYPE comp RENAME ATTRIBUTE a TO b;\n',
  'ALTER TYPE comp ALTER ATTRIBUTE a TYPE int;\n',
  'ALTER TYPE comp ALTER ATTRIBUTE a SET DATA TYPE int;\n',
]) {
  // GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
  // z-flag-dropped, rename-regex-dropped, retype-regex-dropped, rename-attribute-dropped,
  // alter-attribute-dropped, set-data-branch-dropped, case-insensitive-flag-dropped
  test(`fails a migration that renames or retypes a composite type attribute: ${JSON.stringify(sql)}`, () =>
    assertFinding(sql))
}

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, set-data-branch-dropped,
// case-insensitive-flag-dropped, whitespace-single-space, line-by-line-scan
test('fails a rename or retype split across lines and tabs', () => {
  assertFinding('ALTER TABLE t\n  ALTER COLUMN a\n    SET DATA\n    TYPE text;\n')
  assertFinding('ALTER TABLE t RENAME\n COLUMN a\n\tTO b;\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped
test('fails a rename of a quoted column name containing a space', () =>
  assertFinding('ALTER TABLE t RENAME COLUMN "my col" TO b;\n'))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped, ident-ascii-only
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
  "ALTER TYPE mood RENAME VALUE 'sad' TO 'unhappy';\n",
  'ALTER TYPE mood RENAME TO mood2;\n',
  'ALTER TABLE t ALTER COLUMN type SET NOT NULL;\n',
  'ALTER TABLE t ALTER COLUMN type DROP DEFAULT;\n',
  'ALTER TABLE type ADD COLUMN c int;\n',
  'ALTER TABLE t ALTER CONSTRAINT type DEFERRABLE;\n',
]) {
  // GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
  // single-quote-strings-blanked, type-word-boundary-dropped, reserved-word-ident-allowed,
  // reserved-table-dropped, reserved-constraint-dropped
  test(`passes a migration with no column rename or retype: ${JSON.stringify(sql)}`, () =>
    assertClean(sql))
}

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// comment-blanking-off, block-comment-nesting-dropped
test('ignores a rename or retype that sits in a comment', () => {
  assertClean('-- ALTER TABLE t RENAME COLUMN a TO b;\nselect 1;\n')
  assertClean('/* ALTER TABLE t ALTER COLUMN a TYPE int */ select 1;\n')
  assertClean('/* /* x */ ALTER TABLE t RENAME COLUMN a TO b; */ select 1;\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// line-comment-ends-at-lf-only
test('fails a rename after a line comment that ends at a carriage return', () =>
  assertFinding('-- note\rALTER TABLE t RENAME COLUMN a TO b;\n'))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, format-placeholders-dropped, positional-placeholder-dropped
test('fails positional format placeholders', () => {
  assertFinding("SELECT format('ALTER TABLE %1$I RENAME COLUMN %2$I TO %3$I', t, a, b);\n")
  assertFinding("SELECT format('ALTER TABLE %I ALTER COLUMN %2$I TYPE %3$s', t, a, ty);\n")
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// u-ampersand-ident-dropped
test('fails a U& escaped identifier', () => {
  assertFinding('ALTER TABLE t RENAME COLUMN U&"d\\0061t" TO b;\n')
  assertFinding('ALTER TABLE t ALTER COLUMN U&"d\\0061t" TYPE int;\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, rename-column-keyword-required,
// case-insensitive-flag-dropped, whitespace-single-space, quoted-ident-needs-whitespace
test('fails a quoted name with no whitespace around it', () => {
  assertFinding('ALTER TABLE t RENAME COLUMN"a"TO b;\n')
  assertFinding('ALTER TABLE t ALTER COLUMN"a"TYPE int;\n')
  assertFinding('ALTER TABLE t RENAME"a"TO"b";\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, retype-regex-dropped, alter-column-keyword-required,
// single-quote-strings-blanked, dollar-quote-bodies-blanked
test('fails RAISE message text that reads like a retype', () =>
  assertFinding("DO $$ BEGIN RAISE EXCEPTION 'cannot alter the type'; END $$;\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, rename-column-keyword-required,
// case-insensitive-flag-dropped, single-quote-strings-blanked
test('fails COMMENT ON text that reads like a rename', () =>
  assertFinding("COMMENT ON COLUMN t.c IS 'Rename foo to bar later';\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// comment-blanking-off, single-quote-strings-blanked, dollar-quote-bodies-blanked,
// dollar-body-comments-kept, estring-escapes-kept, estring-other-char-kept
test('fails dynamic DDL in an E-string with escapes', () => {
  assertFinding("DO $$ BEGIN EXECUTE E'ALTER TABLE t\\nRENAME COLUMN a TO b'; END $$;\n")
  assertFinding("DO $$ BEGIN EXECUTE E'ALTER TABLE t ALTER COLUMN a\\tTYPE int'; END $$;\n")
  assertFinding("DO $$ BEGIN EXECUTE E'ALTER TABLE t RENAME\\ COLUMN a TO b'; END $$;\n")
  assertFinding("DO $$ BEGIN EXECUTE E'ALTER TABLE t\\x0aRENAME COLUMN a TO b'; END $$;\n")
  assertFinding("DO $$ BEGIN EXECUTE E'ALTER TABLE t RENAME COLUMN a \\TO b'; END $$;\n")
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('passes an E-string holding an escaped backslash then n', () =>
  assertClean("SELECT E'\\\\n';\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, dollar-quote-bodies-blanked, format-placeholders-dropped
test('fails DDL in a string after a JOIN comment ON in the same statement', () =>
  assertFinding(
    "DO $$ DECLARE r record; BEGIN FOR r IN SELECT c.x FROM t JOIN comment ON comment.id = t.id LOOP EXECUTE format('ALTER TABLE %I RENAME COLUMN %I TO %I', r.x, 'a', 'b'); END LOOP; END $$;\n",
  ))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, u-ampersand-ident-dropped, uescape-dropped
test('fails a U& identifier with UESCAPE', () =>
  assertFinding('ALTER TABLE t RENAME COLUMN U&"d!0061t" UESCAPE \'!\' TO b;\n'))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, format-placeholders-dropped, placeholder-flag-dropped
test('fails format placeholders with a flag or width', () => {
  assertFinding("SELECT format('ALTER TABLE %I RENAME COLUMN %-I TO %I', t, a, b);\n")
  assertFinding("SELECT format('ALTER TABLE %I ALTER COLUMN %10I TYPE int', t, a);\n")
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// comment-blanking-off, dollar-body-comments-kept
test('ignores a comment inside a dollar-quoted body', () => {
  assertClean(
    'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN -- rename x to y later\n NULL; END $$;\n',
  )
  assertClean(
    'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN /* alter a type b */ NULL; END $$;\n',
  )
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// dollar-body-lexer-error-fatal
test('passes a dollar-quoted text body with an apostrophe', () => assertClean("SELECT $$it's$$;\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, dollar-quote-bodies-blanked
test('fails EXECUTE DDL after a RAISE statement', () =>
  assertFinding(
    "DO $$ BEGIN IF x THEN RAISE NOTICE 'a'; END IF; EXECUTE 'ALTER TABLE t RENAME COLUMN a TO b'; END $$;\n",
  ))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, dollar-quote-bodies-blanked
test('fails EXECUTE DDL after a quoted dash string in a body', () =>
  assertFinding(
    "DO $$ BEGIN EXECUTE '--'; EXECUTE 'ALTER TABLE t RENAME COLUMN a TO b'; END $$;\n",
  ))

// GROUP: import-guard-argv-unchecked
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

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped
test('fails a rename that follows a double dash inside a string, identifier or dollar quote', () => {
  assertFinding("SELECT '--'; ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding('SELECT "--"; ALTER TABLE t RENAME COLUMN a TO b;\n')
  assertFinding('SELECT $$--$$; ALTER TABLE t RENAME COLUMN a TO b;\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, dollar-quote-bodies-blanked
test('fails dynamic DDL inside a string or a DO block', () => {
  assertFinding("EXECUTE 'ALTER TABLE t RENAME COLUMN a TO b';\n")
  assertFinding('DO $$ BEGIN ALTER TABLE t ALTER COLUMN a TYPE int; END $$;\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, format-placeholders-dropped
test('fails format() DDL whose names are placeholders', () =>
  assertFinding("SELECT format('ALTER TABLE t RENAME COLUMN %I TO %I', a, b);\n"))

// GROUP: check-migration-column-steps-always-passes, check-migration-column-steps-always-blocks,
// status-a-dropped, base-is-origin-master, z-flag-dropped, rename-regex-dropped,
// case-insensitive-flag-dropped, comment-blanking-off, backslash-escapes-in-plain-strings,
// dollar-after-identifier-opens-quote
test('lexes $1, a$b$ identifiers, plain backslashes, E strings and U& strings correctly', () => {
  assertFinding('SELECT $1; ALTER TABLE t RENAME COLUMN a TO b;\n')
  assertFinding('SELECT a$b$ FROM t; -- c\nALTER TABLE t RENAME COLUMN a TO b;\n')
  assertClean("SELECT '\\'; -- ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding("SELECT E'\\''; ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding("SELECT U&'d\\0061t'; ALTER TABLE t RENAME COLUMN a TO b;\n")
})

// GROUP: status-a-dropped, git-failure-swallowed, comment-blanking-off,
// unterminated-string-passes, unterminated-block-comment-passes
test('exits 2 on an unterminated block comment or string', () => {
  for (const sql of ['/* never closed\nselect 1;\n', "select 'never closed;\n"]) {
    const res = gradeAdded(sql)
    assert.equal(res.status, 2, res.stderr)
  }
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// block-comment-newlines-not-kept
test('reports the line of the match after comments are blanked', () => {
  const res = gradeAdded('-- one\n/* two\nthree */\nALTER TABLE t RENAME COLUMN a TO b;\n')
  assert.equal(res.status, 1, res.stderr)
  assert.match(res.stderr, new RegExp(`${ADDED}:4\\b`))
})
