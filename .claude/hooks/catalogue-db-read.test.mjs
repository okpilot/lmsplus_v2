// Run: node --test .claude/hooks/catalogue-db-read.test.mjs
//
// How `catalogue-db.mjs build` reads the database, spawned with a fake `psql` and `docker`.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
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

// MUTATION: the triggers that no item shows are not passed on
// GROUP: outside-triggers-not-read
test('build exits 1 and names a trigger of another schema that runs a listed function', () => {
  const { rows, migrations } = fixture({
    tables: [table('orders')],
    functions: [fn('stamp', 'BEGIN END', { uses: ['public.orders'] })],
    outsideTriggers: [{ table: 'storage.objects', name: 'trg', function: 'public.stamp' }],
  })
  withPrograms({ psql: rows }, (env) =>
    withRepo((r) => {
      for (const m of migrations) r.write(m.file, m.sql)
      const res = runNode('catalogue-db build', [DB_CLI, 'build'], { cwd: r.dir, env })
      assert.equal(res.status, 1, res.stderr)
      assert.match(
        res.stderr,
        /storage\.objects: trigger trg runs public\.stamp; extend the reader/,
      )
    }),
  )
})
