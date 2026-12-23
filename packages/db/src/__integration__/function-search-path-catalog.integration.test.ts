import { describe, expect, it } from 'vitest'
import { psql } from './psql'

/**
 * Trigger functions and internal functions in `public` and `private` (R-FN-03). An internal function
 * is one that neither `anon` nor `authenticated` can run.
 */
const TRIGGER_AND_INTERNAL_SQL = `
SELECT p.oid::regprocedure FROM pg_proc p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND p.prokind IN ('f', 'p')
  AND NOT EXISTS (SELECT 1 FROM pg_depend d
                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  AND (
    p.prorettype IN ('trigger'::regtype, 'event_trigger'::regtype)
    OR NOT (has_function_privilege('anon', p.oid, 'EXECUTE')
            OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  )`

const WITHOUT_PATH_SQL = `${TRIGGER_AND_INTERNAL_SQL}
  AND NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) s WHERE starts_with(s, 'search_path='));`

/** A client role can run each trigger control, so only its return type selects it. */
const CONTROLS_SQL = `
CREATE FUNCTION private.zz_trigger_no_path() RETURNS trigger LANGUAGE plpgsql
  AS $$ BEGIN RETURN NEW; END $$;
CREATE FUNCTION private.zz_trigger_with_path() RETURNS trigger LANGUAGE plpgsql
  SET search_path = public, pg_temp AS $$ BEGIN RETURN NEW; END $$;
CREATE FUNCTION private.zz_event_trigger_no_path() RETURNS event_trigger LANGUAGE plpgsql
  AS $$ BEGIN END $$;
CREATE FUNCTION private.zz_internal_no_path() RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION private.zz_internal_other_setting() RETURNS int LANGUAGE sql
  SET statement_timeout = '1s' AS 'SELECT 1';
CREATE FUNCTION private.zz_internal_with_path() RETURNS int LANGUAGE sql
  SET search_path = public, pg_temp AS 'SELECT 1';
CREATE FUNCTION private.zz_authenticated_no_path() RETURNS int LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION private.zz_anon_no_path() RETURNS int LANGUAGE sql AS 'SELECT 1';
REVOKE EXECUTE ON FUNCTION private.zz_internal_no_path(), private.zz_internal_with_path(),
  private.zz_internal_other_setting(), private.zz_authenticated_no_path(), private.zz_anon_no_path()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.zz_trigger_no_path(), private.zz_trigger_with_path(),
  private.zz_event_trigger_no_path(), private.zz_authenticated_no_path() TO authenticated;
GRANT EXECUTE ON FUNCTION private.zz_anon_no_path() TO anon;`

function functionsFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('trigger functions and internal functions in public and private', () => {
  it('each set a fixed search path', () => {
    expect(functionsFrom(WITHOUT_PATH_SQL)).toEqual([])
  })

  it('are reported when they set no search path', () => {
    const reported = functionsFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${WITHOUT_PATH_SQL}
ROLLBACK;`)
    expect(reported.sort()).toEqual([
      'private.zz_event_trigger_no_path()',
      'private.zz_internal_no_path()',
      'private.zz_internal_other_setting()',
      'private.zz_trigger_no_path()',
    ])
  })

  it('include a known trigger function and a known internal function', () => {
    expect(functionsFrom(`${TRIGGER_AND_INTERNAL_SQL};`)).toEqual(
      expect.arrayContaining([
        'protect_users_sensitive_columns()',
        'private.close_expired_sittings(uuid)',
      ]),
    )
  })
})
