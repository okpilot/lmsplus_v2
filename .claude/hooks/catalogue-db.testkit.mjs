// Fixture rows, migrations and programs for the suites of the database catalogue. Not a suite.
//
// The contract the suite expects from catalogue-db.mjs:
//   buildDatabase(rows, migrations) -> { tables, functions, errors: string[] }
//   rows       = { tables, rowRules, functions, checked, outsideTriggers, outsideRowRules }, as below; the `uses`
//                of a row holds the ids of the links that PostgreSQL stores
//   migrations = [{ file, sql }], oldest first
//   checked    = plpgsql_check links [{ from, to }]; a trigger function has the rows of every
//                (function, trigger table) pair, so a link can appear more than one time
//   outsideTriggers = [{ table, name, function, uses, definition, state }], the triggers of another schema: `function`
//                is the item that the trigger runs, `uses` an item in its condition
//   outsideRowRules = [{ table, name }], the row rules that use an item and that no item shows
//   tables[]   = items of tables.json; functions[] = items of functions.json
//   uses       = [{ id }] or [{ id, by: 'name' }]

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DB_CLI = join(dirname(fileURLToPath(import.meta.url)), 'catalogue-db.mjs')

export const table = (name, over = {}) => ({
  schema: 'public',
  name,
  kind: 'table',
  rowSecurity: 'forced',
  description: null,
  columns: [{ name: 'id', type: 'uuid', nullable: false, default: null }],
  constraints: [],
  indexes: [],
  triggers: [],
  rights: [],
  uses: [],
  ...over,
})

export const fn = (name, body, over = {}) => ({
  id: `${over.schema ?? 'public'}.${name}`,
  schema: 'public',
  name,
  arguments: '',
  result: 'void',
  language: 'plpgsql',
  securityDefiner: false,
  settings: [],
  grants: [],
  description: null,
  body,
  uses: [],
  ...over,
})

export const rule = (tableName, name, over = {}) => ({
  schema: 'public',
  table: tableName,
  name,
  restrictive: false,
  command: 'SELECT',
  roles: ['authenticated'],
  using: 'true',
  check: null,
  description: null,
  uses: [],
  ...over,
})

export const createSql = {
  table: (t) =>
    t.kind === 'view'
      ? `CREATE VIEW ${t.schema}.${t.name} AS SELECT 1;`
      : `CREATE TABLE ${t.schema}.${t.name} (id uuid);`,
  fn: (f) =>
    `CREATE OR REPLACE FUNCTION ${f.schema}.${f.name}(${f.arguments}) RETURNS ${f.result}\nLANGUAGE ${f.language} AS $$${f.body}$$;`,
  rule: (r) => `CREATE POLICY ${r.name} ON ${r.schema}.${r.table} FOR SELECT USING (true);`,
}

/** Rows plus one migration that creates each of them. */
export function fixture({
  tables = [],
  functions = [],
  rowRules = [],
  checked = [],
  outsideTriggers = [],
  outsideRowRules = [],
}) {
  const sql = [
    ...tables.map(createSql.table),
    ...functions.map(createSql.fn),
    ...rowRules.map(createSql.rule),
  ].join('\n')
  return {
    rows: { tables, functions, rowRules, checked, outsideTriggers, outsideRowRules },
    migrations: [{ file: 'supabase/migrations/1_a.sql', sql }],
  }
}

/**
 * Calls `run(env)` with fake programs first in the path. `programs` is `{ name: answer }`: the
 * program prints the answer as JSON, or fails with exit 1 when the answer is null. It writes its
 * arguments to `<name>.args` next to itself.
 */
export function withPrograms(programs, run) {
  const bin = mkdtempSync(join(tmpdir(), 'catalogue-db-bin-'))
  try {
    for (const [name, answer] of Object.entries(programs)) {
      const file = join(bin, `${name}.json`)
      writeFileSync(file, JSON.stringify(answer))
      const last = answer === null ? 'exit 1' : `/bin/cat '${file}'`
      writeFileSync(
        join(bin, name),
        `#!/bin/sh\necho "$*" >'${bin}/${name}.args'\n/bin/cat >/dev/null\n${last}\n`,
      )
      chmodSync(join(bin, name), 0o755)
    }
    return run({ ...process.env, PATH: `${bin}:${process.env.PATH}` })
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
}
