// Run: node --test .claude/hooks/check-migration-column-steps.test.mjs
//
// R-MIG-02 matcher, lexer and flag handling, driven through the spawned guard.
// Git-facing cases: check-migration-column-steps.repo.test.mjs.

import './git-env.testkit.mjs'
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
test('lexes $1, a$b$ identifiers, plain backslashes and E strings correctly', () => {
  assertFinding('SELECT $1; ALTER TABLE t RENAME COLUMN a TO b;\n')
  assertFinding('SELECT a$b$ FROM t; -- c\nALTER TABLE t RENAME COLUMN a TO b;\n')
  assertClean("SELECT '\\'; -- ALTER TABLE t RENAME COLUMN a TO b;\n")
  assertFinding("SELECT E'\\''; ALTER TABLE t RENAME COLUMN a TO b;\n")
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

function assertUngradable(sql) {
  const res = gradeAdded(sql)
  assert.equal(res.status, 2, `${sql}\n${res.stderr}`)
  assert.ok(res.stderr.includes("U&'…'"), res.stderr)
}

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// comment-blanking-off, single-quote-strings-blanked, estring-escapes-kept,
// continuation-not-joined
test('fails a rename or retype in a literal continued on the next line', () => {
  assertFinding("EXECUTE 'ALTER TABLE t RENAME'\n' COLUMN a TO b';\n")
  assertFinding("EXECUTE 'ALTER TABLE t RENAME'\r' COLUMN a TO b';\n")
  assertFinding("EXECUTE E'ALTER TABLE t RENAME'\n'\\x20COLUMN a TO b';\n")
  assertFinding("EXECUTE 'ALTER TABLE t ALTER COLUMN a' -- note\n  ' TYPE int';\n")
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// continuation-not-joined, continuation-mode-lost
test('reads a continued E string with its escapes', () =>
  assertClean("COMMENT ON TABLE t IS E'line one\\n'\n'the pilot\\'s log';\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, continuation-lines-dropped
test('reports the line after a continued literal', () => {
  const res = gradeAdded("SELECT 'a'\n'b';\nALTER TABLE t RENAME COLUMN a TO b;\n")
  assert.equal(res.status, 1, res.stderr)
  assert.match(res.stderr, new RegExp(`${ADDED}:3\\b`))
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// continuation-newline-optional
test('does not join literals on one line or across a block comment', () => {
  assertClean("SELECT 'rename a ' 'to b';\n")
  assertClean("SELECT 'rename a ' /* x */\n'to b';\n")
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// whitespace-single-space, line-by-line-scan, comment-blanking-off, single-quote-strings-blanked,
// dollar-quote-bodies-blanked, estring-escapes-kept, gap-line-comment-dropped,
// gap-block-comment-dropped, escaped-newline-reads-as-space
test('fails a rename or retype split by a comment inside a quoted string', () => {
  assertFinding("DO $$ BEGIN EXECUTE 'ALTER TABLE t RENAME COLUMN a /* old */ TO b'; END $$;\n")
  assertFinding("DO $$ BEGIN EXECUTE 'ALTER TABLE t RENAME COLUMN a -- note\n TO b'; END $$;\n")
  assertFinding("EXECUTE E'ALTER TABLE t RENAME COLUMN a /* old */ TO b';\n")
  assertFinding(
    "EXECUTE 'ALTER TABLE t ALTER COLUMN a SET DEFAULT ''x'', ALTER COLUMN b /* n */ TYPE int';\n",
  )
  assertFinding("EXECUTE E'ALTER TABLE t RENAME COLUMN a -- note\\n TO b';\n")
  assertFinding(
    "EXECUTE E'ALTER TABLE t ALTER COLUMN a SET DEFAULT \\'\\', ALTER COLUMN b /* n */ TYPE int';\n",
  )
  assertFinding("EXECUTE 'ALTER TABLE t ALTER COLUMN b /* n */ TYPE text USING ''' || v || '''';\n")
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, set-data-branch-dropped,
// alter-column-keyword-required, case-insensitive-flag-dropped, whitespace-single-space,
// line-by-line-scan, single-quote-strings-blanked, gap-line-comment-dropped,
// gap-block-comment-dropped
test('fails a rename or retype whose words are joined by comments inside a quoted string', () => {
  assertFinding("EXECUTE 'ALTER TABLE t RENAME/**/COLUMN/**/a/**/TO b';\n")
  assertFinding("EXECUTE 'ALTER TABLE t ALTER b SET /* x */ DATA -- y\n TYPE int';\n")
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped, whitespace-single-space,
// single-quote-strings-blanked, gap-block-comment-dropped, gap-nesting-dropped
test('reads nested block comments inside a quoted string to depth 3', () =>
  assertFinding("EXECUTE 'ALTER TABLE t RENAME COLUMN a /* 1 /* 2 /* 3 */ */ */ TO b';\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// ident-ascii-only, ident-letters-and-digits-only
test('fails a name with any non-ASCII character', () => {
  assertFinding('ALTER TABLE t RENAME COLUMN gro\u0308ße TO x;\n')
  assertFinding('ALTER TABLE t ALTER COLUMN gro\u0308ße TYPE int;\n')
  assertFinding('ALTER TABLE t RENAME COLUMN price_€ TO x;\n')
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped, comment-blanking-off,
// single-quote-strings-blanked, estring-escapes-kept, vertical-tab-escape-dropped
test('fails a rename after a vertical-tab escape', () =>
  assertFinding("EXECUTE E'ALTER TABLE t RENAME\\vCOLUMN a TO b';\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped, whitespace-single-space,
// single-quote-strings-blanked, u-ampersand-ident-dropped, quoted-ident-needs-whitespace,
// uescape-dropped, uescape-whitespace-required
test('fails a U& name with a UESCAPE clause and no whitespace', () =>
  assertFinding('ALTER TABLE t RENAME COLUMN U&"d!0061t"UESCAPE\'!\'TO b;\n'))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, u-ampersand-ident-dropped, uescape-dropped,
// uescape-doubled-quote-dropped
test('fails a U& name with a UESCAPE clause inside a quoted string', () =>
  assertFinding("EXECUTE 'ALTER TABLE t RENAME COLUMN U&\"d!0061t\" UESCAPE ''!'' TO b';\n"))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, case-insensitive-flag-dropped
test('reports the line after an escaped line break', () => {
  const res = gradeAdded("SELECT E'a\\nb';\nALTER TABLE t RENAME COLUMN a TO b;\n")
  assert.equal(res.status, 1, res.stderr)
  assert.match(res.stderr, new RegExp(`${ADDED}:2\\b`))
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, rename-column-keyword-required,
// single-quote-strings-blanked
test('still fails a rename in a string that holds comment marks', () => {
  assertFinding("SELECT '-- rename a to b';\n")
  assertFinding("SELECT '/* rename a to b';\n")
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, retype-regex-dropped, case-insensitive-flag-dropped,
// single-quote-strings-blanked, format-placeholders-dropped, positional-placeholder-dropped,
// reserved-word-needs-word-end, affix-placeholder-dropped, reserved-word-end-ignores-percent
test('fails a format placeholder that is part of a name', () => {
  for (const ddl of [
    'RENAME COLUMN %s_old TO %s',
    'ALTER COLUMN score_%s TYPE numeric',
    'RENAME COLUMN a_%1$s_b TO c',
    'RENAME COLUMN column%s TO c',
  ])
    assertFinding(`EXECUTE format('ALTER TABLE t ${ddl}', c);\n`)
})

// GROUP: status-a-dropped, base-is-origin-master, git-failure-swallowed, z-flag-dropped,
// comment-blanking-off, dollar-body-comments-kept, unicode-string-ungraded,
// unicode-error-swallowed-in-dollar-body
test('exits 2 on a unicode-escape string literal', () => {
  assertUngradable("EXECUTE U&'ALTER TABLE t RENAME\\0020COLUMN a TO b';\n")
  assertUngradable("DO $$ BEGIN EXECUTE U&'ALTER TABLE t RENAME\\0020COLUMN a TO b'; END $$;\n")
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('passes a U& string that sits in a comment', () => assertClean("-- U&'x'\nselect 1;\n"))

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('reads a literal followed by a long comment line in linear time', () => {
  const t = Date.now()
  assertClean(`SELECT 'a' ${'-- '.repeat(2000)}x\nselect 1;\n`)
  assert.ok(Date.now() - t < 10_000, 'scan took 10 s or more')
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('scans long runs of placeholders and names in linear time', () => {
  for (const sql of [
    `SELECT format('${'%s'.repeat(100000)}', c);\n`,
    `SELECT 'rename ${'a'.repeat(200000)}';\n`,
    `SELECT 'rename a ${'-- '.repeat(20000)}';\n`,
    `SELECT 'rename a ${'/* '.repeat(20000)}';\n`,
    `SELECT 'rename a ${'/* x */ '.repeat(20000)}';\n`,
    `SELECT 'rename a${'\u00a0'.repeat(20000)}';\n`,
    `SELECT 'rename a /* ${'rename a /* '.repeat(5000)}';\n`,
  ]) {
    const t = Date.now()
    assertClean(sql)
    assert.ok(Date.now() - t < 10_000, 'scan took 10 s or more')
  }
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// segments-joined-before-decode
test('decodes each continued segment on its own', () =>
  assertClean("SELECT E'\\x2'\n'0rename a to b';\n"))
