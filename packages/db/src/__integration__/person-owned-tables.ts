import { quoted } from './catalog-lines'

/** A column with one of these names holds the owner. */
export const OWNER_COLUMNS = ['student_id', 'user_id', 'actor_id', 'author_id']

/** Person-owned tables that no owner column and no link shows. */
export const NAMED_TABLES = ['users']

/** A foreign key to the `id` of one of these tables shows an owner column. */
export const USER_TABLES = ['public.users', 'auth.users']

export const quotedList = (values: string[]) => values.map(quoted).join(', ')

/** A column whose name ends in `_by` names who did an action, not the owner. */
const NOT_BY = "own.attname NOT LIKE '%\\_by'"

const ownerKeySql = (users: string) => `
      SELECT FROM pg_constraint k CROSS JOIN LATERAL unnest(k.conkey, k.confkey) pair(col, ref)
      JOIN pg_attribute own ON own.attrelid = k.conrelid AND own.attnum = pair.col
      JOIN pg_attribute target ON target.attrelid = k.confrelid AND target.attnum = pair.ref
      WHERE k.conrelid = c.oid AND k.contype = 'f' AND target.attname = 'id'
        AND k.confrelid IN (${users}) AND ${NOT_BY}`

/**
 * The table expression `person(oid, name)`: the person-owned tables of `public`. It needs
 * `WITH RECURSIVE`, because a link to a person-owned table makes a table person-owned too.
 */
export const personOwnedSql = (namedTables: string[], userTables: string[]) => {
  const users = userTables.map((name) => `${quoted(name)}::regclass`).join(', ')
  return `
person(oid, name) AS (
  SELECT c.oid, c.relname::text FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND (c.relname IN (${quotedList(namedTables)}) OR EXISTS (
      SELECT FROM pg_attribute a WHERE a.attrelid = c.oid
        AND a.attname IN (${quotedList(OWNER_COLUMNS)})) OR EXISTS (${ownerKeySql(users)}))
  UNION
  SELECT c.oid, c.relname::text FROM person parent
  JOIN pg_constraint k ON k.confrelid = parent.oid AND k.contype = 'f'
  JOIN pg_class c ON c.oid = k.conrelid AND c.relnamespace = 'public'::regnamespace
  WHERE parent.oid NOT IN (${users}) AND EXISTS (
    SELECT FROM pg_attribute own
    WHERE own.attrelid = k.conrelid AND own.attnum = ANY (k.conkey)
      AND ${NOT_BY} AND own.attname <> 'organization_id')
)`
}
