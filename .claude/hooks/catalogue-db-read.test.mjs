// Run: node --test .claude/hooks/catalogue-db-read.test.mjs
//
// How `catalogue-db.mjs build` reads the database, spawned with a fake `psql` and `docker`.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { withRepo } from './catalogue.testkit.mjs'
import { DB_CLI, fixture, fn, table, withPrograms } from './catalogue-db.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

// MUTATION: a failed psql is taken as an answer, or the container is not tried, or an empty
// list from the database is not read as empty
// GROUP: psql-status-ignored, container-not-tried, empty-tables-not-read, empty-row-rules-not-read,
// empty-functions-not-read, empty-checked-not-read
test('build asks the container when psql fails, and names an empty database', () => {
  const empty = {
    tables: null,
    rowRules: null,
    functions: null,
    checked: null,
    outsideTriggers: [],
    outsideRowRules: [],
  }
  withPrograms({ psql: null, docker: empty }, (env) =>
    withRepo((r) => {
      r.write('supabase/migrations/1_a.sql', 'SELECT 1;')
      const res = runNode('catalogue-db build', [DB_CLI, 'build'], { cwd: r.dir, env })
      assert.equal(res.status, 1, res.stderr)
      assert.match(res.stderr, /the query returned no table/)
      assert.match(res.stderr, /the query returned no function/)
    }),
  )
})

// MUTATION: psql reads the start-up file of the user, or a failed psql is taken as an answer, or the
// container is not tried
// GROUP: start-up-file-read, psql-status-ignored, container-not-tried
test('psql runs without a start-up file, on the host and in the container', () => {
  withPrograms({ psql: null, docker: null }, (env) =>
    withRepo((r) => {
      const res = runNode('catalogue-db build', [DB_CLI, 'build'], { cwd: r.dir, env })
      assert.equal(res.status, 2, res.stderr)
      const bin = env.PATH.split(':')[0]
      for (const name of ['psql', 'docker']) {
        assert.match(readFileSync(join(bin, `${name}.args`), 'utf8'), /(^| )-X( |$)/m, name)
      }
    }),
  )
})

// MUTATION: the triggers or the row rules that no item shows are not passed on
// GROUP: outside-triggers-not-read, outside-row-rules-not-read
test('build exits 1 and names a trigger and a row rule of another schema that use an item', () => {
  const { rows, migrations } = fixture({
    tables: [table('orders')],
    functions: [fn('stamp', 'BEGIN END', { uses: ['public.orders'] })],
    outsideTriggers: [
      { table: 'storage.objects', name: 'trg_run', function: 'public.stamp', uses: null },
      { table: 'storage.objects', name: 'trg', function: null, uses: 'public.orders' },
    ],
    outsideRowRules: [{ table: 'auth.users', name: 'own' }],
  })
  withPrograms({ psql: rows }, (env) =>
    withRepo((r) => {
      for (const m of migrations) r.write(m.file, m.sql)
      const res = runNode('catalogue-db build', [DB_CLI, 'build'], { cwd: r.dir, env })
      assert.equal(res.status, 1, res.stderr)
      assert.match(
        res.stderr,
        /storage\.objects: trigger trg has a condition with public\.orders; extend the reader/,
      )
      assert.doesNotMatch(res.stderr, /trg_run/)
      assert.match(res.stderr, /auth\.users: row rule own uses an item; extend the reader/)
    }),
  )
})
