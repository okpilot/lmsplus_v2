// Run: node --test .claude/hooks/check-migration-name.test.mjs
//
// R-MIG-04: every name in supabase/migrations/ matches ^[0-9]{14}_[a-z0-9_]+\.sql$ (CHK-DB-08).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { GUARD_URL, runGuard, withDir } from './check-migration-name.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const GOOD = '20260101000000_a.sql'

// CONTROL: red
// GROUP: check-migration-name-always-passes
test('exits 1 and names the file and the rule when a migration name has no timestamp', () => {
  withDir(['bad.sql'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /bad\.sql/)
    assert.match(r.stderr, /R-MIG-04/)
  })
})

// CONTROL: green
// GROUP: check-migration-name-always-blocks, count-off-by-one
test('exits 0 and counts the names when every migration name is well formed', () => {
  withDir([GOOD, '20260102000000_b_2.sql'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 0)
    assert.match(r.stdout, /2 names OK/)
  })
})

const ACCEPT = ['20260101000000_x.sql', '20260101000000_x_1.sql']
const REJECT = {
  '13 digits': '2026010100000_x.sql',
  '15 digits': '202601010000000_x.sql',
  'uppercase description': '20260101000000_X.sql',
  hyphen: '20260101000000_a-b.sql',
  space: '20260101000000_a b.sql',
  'uppercase extension': '20260101000000_x.SQL',
  'backup extension': '20260101000000_x.sql.bak',
  'no description': '20260101000000.sql',
  'empty description': '20260101000000_.sql',
  'no timestamp': 'add_x.sql',
  'trailing newline': '20260101000000_x.sql\n',
  'non-ascii letter': '20260101000000_é.sql',
}

test('accepts a timestamp, an underscore and a lower-case description ending in .sql', async () => {
  const { isMigrationName } = await import(GUARD_URL)
  for (const name of ACCEPT) assert.equal(isMigrationName(name), true, name)
})

for (const [label, name] of Object.entries(REJECT)) {
  // GROUP: anchor-start-dropped, anchor-end-dropped, digits-13-allowed, digits-15-allowed, desc-uppercase-allowed, desc-empty-allowed, sql-case-insensitive, multiline-flag
  test(`rejects a migration name with ${label}`, async () => {
    const { isMigrationName } = await import(GUARD_URL)
    assert.equal(isMigrationName(name), false)
  })
}

// GROUP: check-migration-name-always-passes
test('fails a folder holding a non-sql file', () => {
  withDir([GOOD, 'README.md'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /README\.md/)
  })
})

// GROUP: check-migration-name-always-passes, dotfiles-skipped
test('fails a folder holding a dotfile', () => {
  withDir([GOOD, '.gitkeep'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /\.gitkeep/)
  })
})

// GROUP: check-migration-name-always-passes
test('fails a folder holding a subfolder', () => {
  withDir([GOOD, 'sub/'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /sub/)
  })
})

// GROUP: check-migration-name-always-passes, only-first-finding
test('reports every bad name, not only the first', () => {
  withDir([GOOD, 'bad_one.sql', 'bad_two.sql'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /bad_one\.sql/)
    assert.match(r.stderr, /bad_two\.sql/)
  })
})

// GROUP: check-migration-name-always-passes
test('finds one bad name among fifty good ones', () => {
  const good = Array.from({ length: 50 }, (_, i) => `2026010100${String(i).padStart(4, '0')}_m.sql`)
  withDir([...good, 'oops.sql'], (dir) => {
    const r = runGuard(['--dir', dir])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /oops\.sql/)
  })
})

// GROUP: missing-dir-passes
test('exits 2 when the --dir path does not exist', () => {
  withDir([], (dir) => {
    assert.equal(runGuard(['--dir', join(dir, 'missing')]).status, 2)
  })
})

// GROUP: usage-unchecked
test('exits 2 when --dir has no value', () => {
  assert.equal(runGuard(['--dir']).status, 2)
})

// GROUP: usage-unchecked
test('exits 2 on an unknown flag', () => {
  withDir([GOOD], (dir) => {
    assert.equal(runGuard(['--dir', dir, '--nope']).status, 2)
  })
})

// GROUP: usage-unchecked
test('exits 2 on an extra argument', () => {
  withDir([GOOD], (dir) => {
    assert.equal(runGuard(['--dir', dir, 'extra']).status, 2)
  })
})

// GROUP: missing-dir-passes
test('exits 2 when --dir names a file', () => {
  withDir([GOOD], (dir) => {
    assert.equal(runGuard(['--dir', join(dir, GOOD)]).status, 2)
  })
})

// GROUP: empty-dir-passes
test('exits 2 when the folder is empty', () => {
  withDir([], (dir) => {
    assert.equal(runGuard(['--dir', dir]).status, 2)
  })
})

// GROUP: main-guard-argv-dropped, main-guard-always-true
test('importing the module prints nothing and runs no check', () => {
  const r = runNode('import-guard', [
    '--input-type=module',
    '-e',
    `await import(${JSON.stringify(GUARD_URL)})`,
  ])
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})
