import { describe, expect, it } from 'vitest'
import { linesOf, linesOfEach, listMismatches } from './catalog-lines'

/** A new line needs a function that R-PRIV-01 permits. Only `record_consent` writes. */
const CONSENT_FUNCTIONS = [
  // Reads the own rows of the caller.
  'check_consent_status(text,text): reads',
  // Adds one row for the caller. A repeated "yes" to the same version adds none.
  'record_consent(text,text,boolean,text,text): INSERT',
]

/** Each function refuses a caller who is not staff. A new line needs a reader that R-PRIV-05 permits. */
const NOTE_FUNCTIONS = [
  // Add: an admin, or the invigilator of the exam session.
  'add_attempt_note(uuid,text)',
  'add_sitting_incident(uuid,text,text)',
  // Edit and soft delete: an admin, or the writer who is the invigilator of the exam session.
  'delete_attempt_note(uuid)',
  'delete_sitting_incident(uuid)',
  'edit_attempt_note(uuid,text)',
  'edit_sitting_incident(uuid,text,text)',
  // Give the texts to an admin, or to the invigilator of the exam session.
  'list_attempt_notes(uuid)',
  'list_sitting_incidents(uuid)',
  // Gives the number of notes only, to an admin or to the invigilator of the exam session.
  'list_invigilation_roster(uuid,integer,integer)',
]

const NOTE_TABLES = ['public.exam_attempt_notes', 'public.exam_sitting_incidents']

/** Each function outside the system schemas. A BEGIN ATOMIC function has an empty prosrc. */
const FUNCTION_BODIES = `
pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL (SELECT coalesce(pg_get_function_sqlbody(p.oid), p.prosrc) AS body) b
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`

/** A verb counts when it stands before the name in the same statement. */
const CONSENT_FUNCTIONS_SQL = String.raw`
SELECT format('%s: %s', p.oid::regprocedure, coalesce((
  SELECT string_agg(verb, ', ' ORDER BY verb)
  FROM unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE']) verb
  WHERE b.body ~* format('\m%s\M[^;]*\muser_consents\M', verb)
    OR (verb = 'UPDATE' AND b.body ~* '\mdo\s+update\M'
        AND b.body ~* '\minsert\M[^;]*\muser_consents\M')), 'reads'))
FROM ${FUNCTION_BODIES} AND b.body ~* '\muser_consents\M';`

const NOTE_FUNCTIONS_SQL = String.raw`
SELECT p.oid::regprocedure
FROM ${FUNCTION_BODIES} AND b.body ~* '\m(exam_attempt_notes|exam_sitting_incidents)\M';`

/** Both functions also count a grant to PUBLIC. The column function also counts a grant on the whole table. */
const rightsSql = (tables: string[]) => `
SELECT format('%s holds %s on %s', r.role, p.privilege, t.name)
FROM unnest(ARRAY[${tables.map((table) => `'${table}'`).join(', ')}]) t(name)
CROSS JOIN unnest(ARRAY['anon', 'authenticated']) r(role)
CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES',
                        'DELETE', 'TRUNCATE', 'TRIGGER', 'MAINTAIN']) p(privilege)
WHERE CASE WHEN p.privilege IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
        THEN has_any_column_privilege(r.role, t.name::regclass, p.privilege)
        ELSE has_table_privilege(r.role, t.name::regclass, p.privilege) END;`

/**
 * A trigger function can read or change NEW and not name the table, so the function lists miss it.
 * The cast to regclass gives an error for a table that does not exist.
 */
const triggersSql = (tables: string[]) => `
SELECT format('%s on %s', tgname, tgrelid::regclass)
FROM pg_trigger
WHERE tgrelid = ANY (ARRAY[${tables.map((table) => `'${table}'`).join(', ')}]::regclass[])
  AND NOT tgisinternal;`

/** PostgreSQL does not look for the tables of a plpgsql body when it creates the function. */
const zzFunction = (name: string, body: string) => `
CREATE OR REPLACE FUNCTION ${name}() RETURNS void LANGUAGE plpgsql AS $zz$ BEGIN ${body} END $zz$;`

const ADD_CONSENT =
  "INSERT INTO user_consents (document_type, user_agent) VALUES ('terms_of_service', 'a;b')"

describe('functions that name the consents', () => {
  it('are one writer and one reader (R-PRIV-01)', () => {
    expect(listMismatches(linesOf(CONSENT_FUNCTIONS_SQL), CONSENT_FUNCTIONS)).toEqual([])
  })

  it('are reported in each schema, with what they do', () => {
    const lines = linesOf(`
CREATE SCHEMA zz_new;
${zzFunction('public.zz_consent_add', `${ADD_CONSENT};`)}
${zzFunction('public.zz_consent_add_or_change', `${ADD_CONSENT} ON CONFLICT (id) DO UPDATE SET accepted = true;`)}
${zzFunction('private.zz_consent_change', 'update public.USER_CONSENTS set accepted = true;')}
${zzFunction('private.zz_consent_quoted', 'UPDATE ONLY "public"."user_consents" SET accepted = true;')}
${zzFunction('zz_new.zz_remove', 'DELETE FROM public.user_consents;')}
${zzFunction('zz_new.zz_empty', 'TRUNCATE public.zz_first, public.user_consents;')}
${zzFunction('zz_new.zz_merge', 'MERGE INTO public.user_consents c USING zz_a ON true WHEN MATCHED THEN DO NOTHING;')}
${zzFunction('zz_new.zz_read', 'PERFORM 1 FROM public.user_consents;')}
${zzFunction('zz_new.zz_comment', '-- user_consents\n NULL;')}
CREATE FUNCTION private.zz_consent_atomic() RETURNS void LANGUAGE sql
  BEGIN ATOMIC DELETE FROM public.user_consents; END;
${zzFunction('public.zz_consent_other', 'DELETE FROM public.user_consents_other;')}
${CONSENT_FUNCTIONS_SQL}`)

    expect(listMismatches(lines, CONSENT_FUNCTIONS)).toEqual([
      'not on the list: private.zz_consent_atomic(): DELETE',
      'not on the list: private.zz_consent_change(): UPDATE',
      'not on the list: private.zz_consent_quoted(): UPDATE',
      'not on the list: zz_consent_add(): INSERT',
      'not on the list: zz_consent_add_or_change(): INSERT, UPDATE',
      'not on the list: zz_new.zz_comment(): reads',
      'not on the list: zz_new.zz_empty(): TRUNCATE',
      'not on the list: zz_new.zz_merge(): MERGE',
      'not on the list: zz_new.zz_read(): reads',
      'not on the list: zz_new.zz_remove(): DELETE',
    ])
  })

  it('are reported when a listed reader starts to write', () => {
    const [before, after] = linesOfEach(
      `${zzFunction('public.zz_consent_state', 'PERFORM 1 FROM user_consents;')} ${CONSENT_FUNCTIONS_SQL}`,
      `${zzFunction('public.zz_consent_state', 'UPDATE user_consents SET accepted = true;')} ${CONSENT_FUNCTIONS_SQL}`,
    )
    const listed = [...CONSENT_FUNCTIONS, 'zz_consent_state(): reads']

    expect(listMismatches(before, listed)).toEqual([])
    expect(listMismatches(after, listed)).toEqual([
      'not on the list: zz_consent_state(): UPDATE',
      'on the list, but gone: zz_consent_state(): reads',
    ])
  })
})

describe('triggers on the consents, the staff notes and the incidents', () => {
  it('do not exist (R-PRIV-01, R-PRIV-05)', () => {
    expect(linesOf(triggersSql(['public.user_consents', ...NOTE_TABLES]))).toEqual([])
  })

  it('are reported when the function does not name the table', () => {
    const lines = linesOf(`
CREATE TABLE private.zz_consent_watched (id int, accepted boolean);
CREATE FUNCTION private.zz_consent_accept() RETURNS trigger LANGUAGE plpgsql AS
  $zz$ BEGIN NEW.accepted := true; RETURN NEW; END $zz$;
CREATE TRIGGER zz_consent_trigger BEFORE INSERT ON private.zz_consent_watched
  FOR EACH ROW EXECUTE FUNCTION private.zz_consent_accept();
${triggersSql(['private.zz_consent_watched'])}`)

    expect(lines).toEqual(['zz_consent_trigger on private.zz_consent_watched'])
  })
})

describe('rights of client roles on the staff notes and incidents', () => {
  it('do not exist (R-PRIV-05)', () => {
    expect(linesOf(rightsSql(NOTE_TABLES))).toEqual([])
  })

  it('are reported for one column, for everyone and for the whole table', () => {
    const tables = [
      'private.zz_consent_closed',
      'private.zz_consent_column',
      'private.zz_consent_public',
      'private.zz_consent_all',
    ]
    const lines = linesOf(`
${tables.map((table) => `CREATE TABLE ${table} (id int, note text);`).join('\n')}
REVOKE ALL ON ${tables.join(', ')} FROM PUBLIC, anon, authenticated;
GRANT SELECT (note) ON private.zz_consent_column TO authenticated;
GRANT INSERT ON private.zz_consent_column TO anon;
GRANT SELECT ON private.zz_consent_public TO PUBLIC;
GRANT ALL ON private.zz_consent_all TO authenticated;
${rightsSql(tables)}`)

    expect(lines).toEqual([
      'anon holds INSERT on private.zz_consent_column',
      'anon holds SELECT on private.zz_consent_public',
      'authenticated holds DELETE on private.zz_consent_all',
      'authenticated holds INSERT on private.zz_consent_all',
      'authenticated holds MAINTAIN on private.zz_consent_all',
      'authenticated holds REFERENCES on private.zz_consent_all',
      'authenticated holds SELECT on private.zz_consent_all',
      'authenticated holds SELECT on private.zz_consent_column',
      'authenticated holds SELECT on private.zz_consent_public',
      'authenticated holds TRIGGER on private.zz_consent_all',
      'authenticated holds TRUNCATE on private.zz_consent_all',
      'authenticated holds UPDATE on private.zz_consent_all',
    ])
  })
})

describe('functions that name the staff notes or incidents', () => {
  it('are only the listed ones (R-PRIV-05)', () => {
    expect(listMismatches(linesOf(NOTE_FUNCTIONS_SQL), NOTE_FUNCTIONS)).toEqual([])
  })

  it('are reported in each schema, also for a name in a comment', () => {
    const lines = linesOf(`
CREATE SCHEMA zz_new;
${zzFunction('public.zz_consent_notes', 'PERFORM note FROM EXAM_ATTEMPT_NOTES;')}
${zzFunction('private.zz_consent_incidents', 'PERFORM 1 FROM "public"."exam_sitting_incidents";')}
${zzFunction('zz_new.zz_notes', 'PERFORM note FROM public.exam_attempt_notes;')}
${zzFunction('zz_new.zz_comment', '/* exam_sitting_incidents */ NULL;')}
CREATE FUNCTION private.zz_consent_atomic() RETURNS bigint LANGUAGE sql
  BEGIN ATOMIC SELECT count(*) FROM public.exam_attempt_notes; END;
${zzFunction('public.zz_consent_other', 'PERFORM 1 FROM exam_attempt_notes_other;')}
${NOTE_FUNCTIONS_SQL}`)

    expect(listMismatches(lines, NOTE_FUNCTIONS)).toEqual([
      'not on the list: private.zz_consent_atomic()',
      'not on the list: private.zz_consent_incidents()',
      'not on the list: zz_consent_notes()',
      'not on the list: zz_new.zz_comment()',
      'not on the list: zz_new.zz_notes()',
    ])
  })
})
