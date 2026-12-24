// Fixture rows and migrations for catalogue-db.test.mjs. Not a suite.
//
// The contract the suite expects from catalogue-db.mjs:
//   buildDatabase(rows, migrations) -> { tables, functions, errors: string[] }
//   rows       = { tables, rowRules, functions, checked }, as below
//   migrations = [{ file, sql }], oldest first
//   checked    = plpgsql_check links [{ from, to }]; a trigger function has the rows of every
//                (function, trigger table) pair, so a link can appear more than one time
//   tables[]   = items of tables.json; functions[] = items of functions.json
//   uses       = [{ id }] or [{ id, by: 'name' }]

export const table = (name, over = {}) => ({
  schema: 'public',
  name,
  kind: 'table',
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
  ...over,
})

export const rule = (tableName, name, over = {}) => ({
  schema: 'public',
  table: tableName,
  name,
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
export function fixture({ tables = [], functions = [], rowRules = [], checked = [] }) {
  const sql = [
    ...tables.map(createSql.table),
    ...functions.map(createSql.fn),
    ...rowRules.map(createSql.rule),
  ].join('\n')
  return {
    rows: { tables, functions, rowRules, checked },
    migrations: [{ file: 'supabase/migrations/1_a.sql', sql }],
  }
}
