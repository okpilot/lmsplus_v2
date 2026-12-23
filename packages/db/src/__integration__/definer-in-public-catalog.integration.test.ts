import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KNOWN_PUBLIC_DEFINER_FUNCTIONS } from './definer-in-public.known'
import { psql } from './psql'

const MIG_DIR = join(__dirname, '../../../../supabase/migrations')

/** The newest migration when the list was made. Nobody moves it: a later function is new. */
const LAST_MIGRATION_BEFORE_LIST = '20261217000100'

const PUBLIC_DEFINER_SQL = `
SELECT p.proname FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.prosecdef
  AND p.prokind IN ('f', 'p')
  AND NOT EXISTS (SELECT 1 FROM pg_depend d
                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');`

const CONTROLS_SQL = `
CREATE FUNCTION public.zz_definer_new() RETURNS int LANGUAGE sql
  SECURITY DEFINER SET search_path = public, pg_temp AS 'SELECT 1';
CREATE FUNCTION public.zz_invoker_new() RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION private.zz_definer_private() RETURNS int LANGUAGE sql
  SECURITY DEFINER SET search_path = public, pg_temp AS 'SELECT 1';`

/** The definer functions in `public`, after `setup`. Everything is rolled back. */
function publicDefinerFunctions(setup = ''): string[] {
  const { out, err } = psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${setup}
${PUBLIC_DEFINER_SQL}
ROLLBACK;`)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

/** One line for each difference between the database and the known list. */
function differences(actual: string[], known: string[]): string[] {
  return [
    ...actual
      .filter((name) => !known.includes(name))
      .map((name) => `${name} is new: move it to \`private\` behind a wrapper`),
    ...known
      .filter((name) => !actual.includes(name))
      .map((name) => `${name} is gone: delete it from the list`),
  ].sort()
}

type Migration = { version: string; sql: string }

function migrationsOnDisk(): Migration[] {
  return readdirSync(MIG_DIR)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => ({
      version: file.split('_')[0] as string,
      sql: readFileSync(join(MIG_DIR, file), 'utf8'),
    }))
}

/**
 * One line for each name that no migration of before the list has as `FUNCTION name(` or
 * `FUNCTION public.name(`. A quoted name is not found.
 */
function namesNewerThanList(names: string[], migrations: Migration[]): string[] {
  const oldSql = migrations
    .filter(({ version }) => version <= LAST_MIGRATION_BEFORE_LIST)
    .map(({ sql }) => sql.replace(/^\s*--.*$/gm, ''))
    .join('\n')
  return names
    .filter((name) => !new RegExp(`\\bFUNCTION\\s+(public\\.)?${name}\\s*\\(`, 'i').test(oldSql))
    .map(
      (name) => `${name}: no function of before the list; move it to \`private\` behind a wrapper`,
    )
}

describe('definer functions in the public schema', () => {
  it('are exactly the functions on the known list', () => {
    expect(differences(publicDefinerFunctions(), KNOWN_PUBLIC_DEFINER_FUNCTIONS)).toEqual([])
  })

  it('are reported when one is new or when a listed one no longer exists', () => {
    const actual = publicDefinerFunctions(CONTROLS_SQL)
    expect(differences(actual, [...KNOWN_PUBLIC_DEFINER_FUNCTIONS, 'zz_gone'])).toEqual([
      'zz_definer_new is new: move it to `private` behind a wrapper',
      'zz_gone is gone: delete it from the list',
    ])
  })

  it('were all in the database before the list was made', () => {
    const migrations = migrationsOnDisk()
    expect(namesNewerThanList(KNOWN_PUBLIC_DEFINER_FUNCTIONS, migrations)).toEqual([])

    const controls = [
      {
        version: '20261217000100',
        sql: `create function zz_old ()
-- CREATE FUNCTION public.zz_comment()
CREATE FUNCTION private.zz_private()`,
      },
      { version: '20261217000101', sql: 'CREATE FUNCTION public.zz_new()' },
    ]
    expect(
      namesNewerThanList(
        [...KNOWN_PUBLIC_DEFINER_FUNCTIONS, 'zz_old', 'zz_comment', 'zz_private', 'zz_new'],
        [...migrations, ...controls],
      ),
    ).toEqual([
      'zz_comment: no function of before the list; move it to `private` behind a wrapper',
      'zz_private: no function of before the list; move it to `private` behind a wrapper',
      'zz_new: no function of before the list; move it to `private` behind a wrapper',
    ])
  })
})
