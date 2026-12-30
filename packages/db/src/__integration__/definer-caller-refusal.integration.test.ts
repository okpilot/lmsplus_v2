import { describe, expect, it } from 'vitest'
import { GUARD_GROUPS } from './definer-guards.known'
import { psql } from './psql'

/**
 * Every SECURITY DEFINER function in schema `public` or `private` that `authenticated` can call
 * refuses a caller with no sign-in and a deactivated caller (#2251), each with the exact text of its
 * group in `GUARD_GROUPS` (R-FN-04). Trigger and extension functions are excluded.
 * Limits: one set of arguments for each function, NULL unless ARGS names it. This proves no
 * organisation scope, owner scope or result.
 */

type Caller = 'nobody' | 'deactivated' | 'active'
type Outcome = { raised: boolean; text: string }
type Fn = { sig: string; schema: string; name: string; outcomes: Record<Caller, Outcome> }

/**
 * Real values for functions that check their input before the caller. `$caller` = the caller's id.
 * Each key in the exception lists of this file is `schema.name`.
 */
const ARGS: Record<string, Record<string, string>> = {
  'public.claim_quiz_session': { p_device_id: '11111111-1111-4111-8111-111111111111' },
  'public.resume_saved_quiz': { p_device_id: '11111111-1111-4111-8111-111111111111' },
  'public.get_daily_activity': { p_student_id: '$caller' },
  'public.get_subject_scores': { p_student_id: '$caller' },
  'public.start_quiz_session': { p_mode: 'smart_review' },
}

/**
 * Functions that answer false and do not raise. The sign-in check answers false for a caller with no
 * sign-in session; the probe gives each caller with an id a session.
 */
const SIGN_IN_CHECK = 'private.sign_in_is_live'
const ANSWERS_FALSE = ['public.is_admin', SIGN_IN_CHECK]

/**
 * Check functions that answer no row or an empty text and do not raise. The active caller gets a
 * row: the probe has a subject, and an open exam during the calls of `LIVE_EXAM`.
 */
const LIVE_EXAM = 'private.live_exam_mode'
const ANSWERS_NOTHING = ['private.accessible_subject_ids', LIVE_EXAM]

/**
 * Each answers a deactivated caller: the exam check with that caller's own open exam, which only
 * closes data; the sign-in check with true, because nobody ended that sign-in, and a true answer
 * opens nothing by itself. The test fails when such a function no longer answers that caller: then
 * remove the name from this list.
 */
const ANSWERS_DEACTIVATED = [LIVE_EXAM, SIGN_IN_CHECK]

type Refusal = { nobody: string; deactivated: string }

const REFUSALS = new Map(
  GUARD_GROUPS.flatMap(({ refusal, members }) =>
    refusal ? members.map((key): [string, Refusal] => [key, refusal]) : [],
  ),
)

const MARKER = 'caller-refusal-probe'
const CONTROL = 'caller_refusal_control_'

/** Planted control that the evaluation reads as a function that answers a deactivated caller. */
const ANSWERS_DEACTIVATED_CONTROLS = [
  `private.${CONTROL}private_answers_deactivated`,
  `private.${CONTROL}private_false_to_listed_deactivated`,
]

const LOGIN_CHECK = `IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;`
const IS_ACTIVE = 'EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL)'
const ACTIVE_CHECK = `IF NOT ${IS_ACTIVE} THEN RAISE EXCEPTION 'user_not_found_or_inactive'; END IF;`

const PUBLIC_CONTROLS: Record<string, string> = {
  green: `${LOGIN_CHECK} ${ACTIVE_CHECK}`,
  no_login_check: ACTIVE_CHECK,
  no_active_check: LOGIN_CHECK,
  no_active_check_echoes_id: `${LOGIN_CHECK} RAISE EXCEPTION 'user % not found', auth.uid();`,
  refuses_active_too: `${LOGIN_CHECK} RAISE EXCEPTION 'forbidden';`,
  other_spelling: `${LOGIN_CHECK} IF NOT ${IS_ACTIVE} THEN RAISE EXCEPTION 'user not found or inactive'; END IF;`,
  other_login_spelling: `IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF; ${ACTIVE_CHECK}`,
  unlisted: `${LOGIN_CHECK} ${ACTIVE_CHECK}`,
}

const PRIVATE_CONTROLS: Record<string, string> = {
  private_green: `${LOGIN_CHECK} ${ACTIVE_CHECK}`,
  private_no_login_check: ACTIVE_CHECK,
}

/**
 * The texts that the raising controls must give. `forbidden` leaves only the active caller to report.
 * `unlisted` has no entry, as a function that is in no group.
 */
const CONTROL_REFUSAL = {
  nobody: 'not_authenticated',
  deactivated: 'user_not_found_or_inactive',
}
const CONTROL_REFUSALS = new Map<string, Refusal>([
  ...Object.keys(PUBLIC_CONTROLS)
    .filter((name) => name !== 'unlisted')
    .map((name): [string, Refusal] => [`public.${CONTROL}${name}`, CONTROL_REFUSAL]),
  ...Object.keys(PRIVATE_CONTROLS).map((name): [string, Refusal] => [
    `private.${CONTROL}${name}`,
    CONTROL_REFUSAL,
  ]),
  [
    `public.${CONTROL}refuses_active_too`,
    { nobody: 'not_authenticated', deactivated: 'forbidden' },
  ],
])

/** The caller's own `users` row, with no filter on deleted rows: answers active and deactivated callers. */
const ANSWERS_ITS_OWN_ROW = 'RETURN QUERY SELECT u.id FROM users u WHERE u.id = auth.uid();'

/** Controls for the `ANSWERS_NOTHING` branch; each returns SETOF uuid. */
const ANSWER_CONTROLS: Record<string, string> = {
  private_answers_nothing:
    'RETURN QUERY SELECT u.id FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL;',
  private_answers_everybody: 'RETURN NEXT gen_random_uuid();',
  private_answers_to_nobody: 'RETURN;',
  private_answers_deactivated: ANSWERS_ITS_OWN_ROW,
  private_answers_deactivated_unlisted: ANSWERS_ITS_OWN_ROW,
}

const ANSWERS_NOTHING_CONTROLS = Object.keys(ANSWER_CONTROLS).map(
  (name) => `private.${CONTROL}${name}`,
)

/** Control for a name in `ANSWERS_FALSE` and in the list above: it answers only an active caller. */
const FALSE_CONTROLS: Record<string, string> = {
  private_false_to_listed_deactivated: `RETURN ${IS_ACTIVE};`,
}

const ANSWERS_FALSE_CONTROLS = Object.keys(FALSE_CONTROLS).map(
  (name) => `private.${CONTROL}${name}`,
)

const controlsSql = (schema: string, bodies: Record<string, string>, returns = 'void') =>
  Object.entries(bodies)
    .map(
      ([name, body]) => `
CREATE FUNCTION ${schema}.${CONTROL}${name}() RETURNS ${returns} LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $control$ BEGIN ${body} END $control$;
GRANT EXECUTE ON FUNCTION ${schema}.${CONTROL}${name}() TO authenticated;`,
    )
    .join('\n')

const CALLERS_SQL = `
CREATE TEMP TABLE probe_caller (caller text, id uuid) ON COMMIT DROP;
INSERT INTO probe_caller
VALUES ('nobody', NULL), ('deactivated', gen_random_uuid()), ('active', gen_random_uuid());
INSERT INTO auth.users (id, email)
SELECT id, id || '@${MARKER}.invalid' FROM probe_caller WHERE id IS NOT NULL;
ALTER TABLE probe_caller ADD COLUMN session_id uuid;
UPDATE probe_caller SET session_id = gen_random_uuid() WHERE id IS NOT NULL;
INSERT INTO auth.sessions (id, user_id)
SELECT session_id, id FROM probe_caller WHERE id IS NOT NULL;
WITH org AS (
  INSERT INTO public.organizations (name, slug)
  VALUES ('${MARKER}', '${MARKER}-' || gen_random_uuid()) RETURNING id)
INSERT INTO public.users (id, organization_id, email, full_name, role, deleted_at)
SELECT c.id, org.id, c.id || '@${MARKER}.invalid', '${MARKER}', 'admin',
       CASE WHEN c.caller = 'deactivated' THEN now() END
FROM probe_caller c, org WHERE c.id IS NOT NULL;
INSERT INTO public.easa_subjects (code, name, short, sort_order)
VALUES ('${MARKER}-' || gen_random_uuid(), '${MARKER}', '${MARKER}', 0);`

const FUNCTIONS_SQL = `
CREATE TEMP TABLE probe_fn ON COMMIT DROP AS
SELECT p.oid, p.oid::regprocedure::text AS sig, p.pronamespace::regnamespace::text AS schema,
       p.proname::text AS name,
       p.proargtypes AS types, p.proargnames AS names
FROM pg_proc p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND p.prosecdef
  AND p.prorettype <> 'trigger'::regtype
  AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_depend d
                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');`

/** Each call ends in an exception (ZZ001 when the function returned), so its sub-transaction is undone. */
const CALLS_SQL = `
CREATE TEMP TABLE probe_result (sig text, schema text, name text, caller text, raised boolean, message text)
ON COMMIT DROP;
DO $probe$
DECLARE r record; v_state text; v_text text;
BEGIN
  FOR r IN
    SELECT f.sig, f.schema, f.name, c.caller, c.id, c.session_id,
      format('SELECT format(''%%s'', r) FROM %I.%I(%s) r', f.schema, f.name, (
        SELECT string_agg(format('%L::%s', CASE v.value WHEN '$caller' THEN c.id::text ELSE v.value END,
                                 format_type(a.t, NULL)), ', ' ORDER BY a.n)
        FROM unnest(f.types) WITH ORDINALITY a(t, n),
             LATERAL (SELECT $args$${JSON.stringify(ARGS)}$args$::jsonb
                             -> (f.schema || '.' || f.name) ->> f.names[a.n] AS value) v)) AS call
    FROM probe_fn f CROSS JOIN probe_caller c
  LOOP
    BEGIN
      IF r.schema || '.' || r.name = '${LIVE_EXAM}' THEN
        INSERT INTO public.quiz_sessions (organization_id, student_id, mode)
        SELECT u.organization_id, u.id, 'mock_exam' FROM public.users u JOIN probe_caller c ON c.id = u.id;
      END IF;
      PERFORM set_config('request.jwt.claims', jsonb_strip_nulls(
        jsonb_build_object('role', 'authenticated', 'sub', r.id, 'session_id', r.session_id))::text,
        true);
      SET LOCAL ROLE authenticated;
      EXECUTE r.call INTO v_text;
      RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = coalesce(v_text, 'no row');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_text = MESSAGE_TEXT;
    END;
    INSERT INTO probe_result VALUES (r.sig, r.schema, r.name, r.caller, v_state <> 'ZZ001', v_text);
  END LOOP;
END $probe$;`

const REPORT_SQL = `
SELECT json_agg(f) FROM (
  SELECT sig, schema, name,
         json_object_agg(caller, json_build_object('raised', raised, 'text', message)) AS outcomes
  FROM probe_result GROUP BY sig, schema, name ORDER BY sig) f;`

const PROBE_SQL = `
BEGIN;
SET LOCAL client_min_messages = error;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CALLERS_SQL}
${controlsSql('public', PUBLIC_CONTROLS)}
${controlsSql('private', PRIVATE_CONTROLS)}
${controlsSql('private', ANSWER_CONTROLS, 'SETOF uuid')}
${controlsSql('private', FALSE_CONTROLS, 'boolean')}
${FUNCTIONS_SQL}
${CALLS_SQL}
${REPORT_SQL}
ROLLBACK;`

function probe(): Fn[] {
  const { out, err } = psql(PROBE_SQL)
  if (err) throw new Error(`probe failed: ${err}`)
  return JSON.parse(out)
}

const keyOf = ({ schema, name }: Fn) => `${schema}.${name}`

/** The callers that get a wrong answer: not refused with the text of `refusals`, or no answer for the active caller. */
function admitted(fn: Fn, refusals = REFUSALS): Caller[] {
  const { outcomes } = fn
  const key = keyOf(fn)
  const { nobody, deactivated, active } = outcomes
  const answers = (o: Outcome, value: string) => !o.raised && o.text === value
  const mayAnswer = [...ANSWERS_DEACTIVATED, ...ANSWERS_DEACTIVATED_CONTROLS].includes(key)
  if ([...ANSWERS_FALSE, ...ANSWERS_FALSE_CONTROLS].includes(key)) {
    const callers: Caller[] = []
    if (!answers(nobody, 'f')) callers.push('nobody')
    if (!answers(deactivated, mayAnswer ? 't' : 'f')) callers.push('deactivated')
    if (!answers(active, 't')) callers.push('active')
    return callers
  }
  if ([...ANSWERS_NOTHING, ...ANSWERS_NOTHING_CONTROLS].includes(key)) {
    const empty = (o: Outcome) => ['', 'no row'].includes(o.text)
    const answersNothing = (o: Outcome) => !o.raised && empty(o)
    const callers: Caller[] = []
    if (!answersNothing(nobody)) callers.push('nobody')
    if (mayAnswer ? deactivated.raised || empty(deactivated) : !answersNothing(deactivated))
      callers.push('deactivated')
    if (active.raised || empty(active)) callers.push('active')
    return callers
  }
  const expected = refusals.get(key)
  const callers: Caller[] = []
  if (!nobody.raised || nobody.text !== expected?.nobody) callers.push('nobody')
  const sameAsActive = active.raised && active.text === deactivated.text
  if (!deactivated.raised || deactivated.text !== expected?.deactivated || sameAsActive) {
    callers.push('deactivated')
  }
  return callers
}

function describeFailures(fn: Fn): string[] {
  return admitted(fn).map((caller) => {
    const { raised, text } = fn.outcomes[caller]
    return `${fn.sig} | ${caller} | ${raised ? 'raised' : 'returned'}: ${text}`
  })
}

describe('SECURITY DEFINER functions in public and private that authenticated can call', () => {
  const all = probe()
  const controls = all.filter((fn) => fn.name.startsWith(CONTROL))
  const live = all.filter((fn) => !fn.name.startsWith(CONTROL))

  it('refuse a caller with no sign-in and a deactivated caller, each with the listed text', () => {
    expect(live.length).toBeGreaterThan(0)
    expect(live.flatMap(describeFailures)).toEqual([])
  })

  it('are reported for the right caller when a check is missing or its text differs', () => {
    const reported = controls.map((fn) => [
      fn.name.slice(CONTROL.length),
      admitted(fn, CONTROL_REFUSALS),
    ])
    expect(Object.fromEntries(reported)).toEqual({
      green: [],
      no_login_check: ['nobody'],
      no_active_check: ['deactivated'],
      no_active_check_echoes_id: ['deactivated'],
      refuses_active_too: ['deactivated'],
      other_spelling: ['deactivated'],
      other_login_spelling: ['nobody'],
      unlisted: ['nobody', 'deactivated'],
      private_green: [],
      private_no_login_check: ['nobody'],
      private_answers_nothing: [],
      private_answers_everybody: ['nobody', 'deactivated'],
      private_answers_to_nobody: ['active'],
      private_answers_deactivated: [],
      private_answers_deactivated_unlisted: ['deactivated'],
      private_false_to_listed_deactivated: ['deactivated'],
    })
  })

  it('include each function that has an exception in this file or a listed text', () => {
    const keys = new Set(live.map(keyOf))
    const listed = [
      ...Object.keys(ARGS),
      ...ANSWERS_FALSE,
      ...ANSWERS_NOTHING,
      ...ANSWERS_DEACTIVATED,
      ...REFUSALS.keys(),
    ]
    expect(listed.filter((key) => !keys.has(key))).toEqual([])
  })

  it('leave no probe user, organisation, subject or control function in public and private', () => {
    const planted = Object.keys({
      ...PUBLIC_CONTROLS,
      ...PRIVATE_CONTROLS,
      ...ANSWER_CONTROLS,
      ...FALSE_CONTROLS,
    })
    expect(controls).toHaveLength(planted.length)
    const left = psql(`
SELECT (SELECT count(*) FROM auth.users WHERE email LIKE '%@${MARKER}.invalid')
     + (SELECT count(*) FROM public.users WHERE email LIKE '%@${MARKER}.invalid')
     + (SELECT count(*) FROM public.organizations WHERE slug LIKE '${MARKER}-%')
     + (SELECT count(*) FROM public.easa_subjects WHERE code LIKE '${MARKER}-%')
     + (SELECT count(*) FROM pg_proc WHERE starts_with(proname, '${CONTROL}'));`)
    expect(left).toEqual({ out: '0', err: '' })
  })
})
