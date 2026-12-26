import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CODE, linesOf, listMismatches, quoted, stored } from './catalog-lines'
import { CAP_INSIDE, FINAL_LIMIT, WITHOUT_NUMBER } from './unpaged-functions.known'

/**
 * The set-returning functions of `public` without an input argument `p_limit` are exactly the lists of
 * `unpaged-functions.known.ts` (R-FN-08). A result column with that name does not count. The test reads
 * the number of each final LIMIT, and finds the text of each other cap in its function. It compares each
 * number with `max_rows` of `supabase/config.toml`.
 * Not covered:
 * - That a function uses its `p_limit` and caps it.
 * - The sort key, and its unique last key (#2293).
 * - A list inside a JSON value or an array of one row.
 * - That the caller reads page by page.
 * - A new line on a list, also under `open`. The diff shows it.
 * - A reason without a number that is not true.
 * - That the text of a cap inside the function caps all the rows.
 * - A query that returns rows before the last one of a function with a final LIMIT.
 */
const HAS_PAGE_SIZE = `EXISTS (
  SELECT 1 FROM unnest(p.proargnames, p.proargmodes) a(name, mode)
  WHERE a.name = 'p_limit' AND coalesce(a.mode, 'i') IN ('i', 'b'))`

const SET_RETURNING = `
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.proretset`

/** A name with more than one set-returning function gets the number of them. */
const UNPAGED = `
SELECT p.proname || CASE WHEN count(*) > 1 THEN ': ' || count(*) || ' forms' ELSE '' END
${SET_RETURNING}
GROUP BY p.proname HAVING NOT bool_and(${HAS_PAGE_SIZE});`

const LISTED = [
  ...Object.keys(FINAL_LIMIT),
  ...Object.keys(CAP_INSIDE),
  ...Object.values(WITHOUT_NUMBER).flat(),
]

const mismatches = (...setup: string[]) =>
  listMismatches(linesOf(`${setup.join('\n')}${UNPAGED}`), LISTED)

const LAST_LIMIT = String.raw`LIMIT\s+(\d+)\s*;\s*END;\s*$`

const limitLines = (limits: Record<string, number>) =>
  Object.entries(limits).map(([name, limit]) => `${name}: ${limit}`)

/** The differences between the last LIMIT of each named function and its number. */
function limitMismatches(limits: Record<string, number>, ...setup: string[]) {
  const found = linesOf(`${setup.join('\n')}
SELECT p.proname || ': ' ||
  coalesce((regexp_match(${CODE}, ${quoted(LAST_LIMIT)}))[1], 'no final limit')
${SET_RETURNING} AND p.proname IN (${Object.keys(limits).map(quoted).join(', ')});`)
  return listMismatches(found, limitLines(limits))
}

/** The caps whose text is not in the function or its helper, and the helpers that are not called. */
function capFaults(caps: typeof CAP_INSIDE, ...setup: string[]) {
  const rows = Object.entries(caps).map(([name, { text, helper }]) => {
    const own = `public.${name}`
    return `(${[own, helper ?? own, text].map(quoted).join(', ')})`
  })
  const eachHolds = (name: string, text: string) => `coalesce((
    SELECT bool_and(strpos(${stored(CODE)}, ${text}) > 0) FROM pg_proc p
    WHERE p.pronamespace::regnamespace || '.' || p.proname = ${name}), false)`
  return linesOf(`${setup.join('\n')}
CREATE TEMP TABLE cap ON COMMIT DROP AS
SELECT * FROM (VALUES ${rows.join(', ')}) c(name, holder, cap_text);
SELECT name || ': no such text in ' || holder FROM cap WHERE NOT ${eachHolds('holder', 'cap_text')}
UNION ALL
SELECT name || ': does not call ' || holder FROM cap
WHERE holder <> name AND NOT ${eachHolds('name', "holder || '('")};`)
}

/** The last number of each text. It is NaN when nothing follows the number. */
const capNumbers = (caps: typeof CAP_INSIDE) =>
  Object.fromEntries(
    Object.entries(caps).map(([name, { text }]) => [name, Number(text.match(/(\d+)\D+$/)?.[1])]),
  )

const CONFIG = join(__dirname, '../../../../supabase/config.toml')

/** Without a row cap in the file, each number is reported. */
function aboveRowCap(limits: Record<string, number>, toml: string) {
  const rowCap = Number(toml.match(/^max_rows = (\d+)/m)?.[1])
  return limitLines(
    Object.fromEntries(Object.entries(limits).filter(([, limit]) => !(limit <= rowCap))),
  )
}

const planted = (name: string, result: string, body = '') => `
CREATE FUNCTION ${name} RETURNS ${result} LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} END; $zz$;`

const plantedList = (name: string, query: string) =>
  planted(`public.${name}()`, 'SETOF uuid', `RETURN QUERY ${query};`)

describe('functions that return a list and take no page size', () => {
  it('are exactly the listed ones', () => {
    expect(mismatches()).toEqual([])
  })

  it('stand on the lists one time', () => {
    expect(LISTED.filter((name, index) => LISTED.indexOf(name) !== index)).toEqual([])
  })

  it('are reported when they are new', () => {
    const found = mismatches(
      planted('public.zz_unpaged_table()', 'TABLE (id uuid)'),
      planted('public.zz_unpaged_setof(p_count int)', 'SETOF uuid'),
      planted('public.zz_unpaged_column(p_count int)', 'TABLE (p_limit int)'),
      planted('public.zz_unpaged_other_name(p_time_limit int)', 'SETOF uuid'),
      planted('public.zz_unpaged_definer()', 'SETOF uuid'),
      'ALTER FUNCTION public.zz_unpaged_definer() SECURITY DEFINER;',
    )
    expect(found).toEqual([
      'not on the list: zz_unpaged_column',
      'not on the list: zz_unpaged_definer',
      'not on the list: zz_unpaged_other_name',
      'not on the list: zz_unpaged_setof',
      'not on the list: zz_unpaged_table',
    ])
  })

  it('are reported when a listed one is gone', () => {
    expect(mismatches('DROP FUNCTION public.get_student_streak();')).toEqual([
      'on the list, but gone: get_student_streak',
    ])
  })

  it('are reported when a listed name has a second form, also one with a page size', () => {
    const found = mismatches(
      planted('public.get_student_streak(p_zz int)', 'SETOF uuid'),
      planted('public.get_question_counts(p_limit int)', 'SETOF uuid'),
    )
    expect(found).toEqual([
      'not on the list: get_question_counts: 2 forms',
      'not on the list: get_student_streak: 2 forms',
      'on the list, but gone: get_student_streak',
      'on the list, but gone: get_question_counts',
    ])
  })

  it('are not reported with a page size, with a single value, or in another schema', () => {
    const found = mismatches(
      planted('public.zz_unpaged_setof_limit(p_limit int)', 'SETOF uuid'),
      planted('public.zz_unpaged_table_limit(p_limit int)', 'TABLE (id uuid)'),
      planted('public.zz_unpaged_inout(INOUT p_limit int)', 'SETOF int'),
      planted('public.zz_unpaged_value()', 'uuid', 'RETURN NULL;'),
      planted('private.zz_unpaged_private()', 'SETOF uuid'),
    )
    expect(found).toEqual([])
  })
})

describe('the numbers on the lists', () => {
  it('are the last LIMIT of each function with a final limit', () => {
    expect(limitMismatches(FINAL_LIMIT)).toEqual([])
  })

  it('are reported when the function ends in another LIMIT or in none', () => {
    const found = limitMismatches(
      {
        zz_limit_same: 10,
        zz_limit_other: 10,
        zz_limit_none: 10,
        zz_limit_offset: 10,
        zz_limit_subquery: 10,
        zz_limit_first: 10,
        zz_limit_block: 10,
      },
      plantedList('zz_limit_same', 'SELECT id FROM users LIMIT 10 -- the cap\n'),
      plantedList('zz_limit_other', 'SELECT id FROM users LIMIT 20'),
      plantedList('zz_limit_none', 'SELECT id FROM users -- LIMIT 10\n'),
      plantedList('zz_limit_offset', 'SELECT id FROM users OFFSET 10'),
      plantedList('zz_limit_subquery', 'SELECT u.id FROM (SELECT id FROM users LIMIT 10) u'),
      plantedList(
        'zz_limit_first',
        'SELECT id FROM users LIMIT 10; RETURN QUERY SELECT id FROM users',
      ),
      planted(
        'public.zz_limit_block()',
        'SETOF uuid',
        `BEGIN RETURN QUERY SELECT id FROM users LIMIT 10; END;
         RETURN QUERY SELECT id FROM users;`,
      ),
    )
    expect(found).toEqual([
      'not on the list: zz_limit_block: no final limit',
      'not on the list: zz_limit_first: no final limit',
      'not on the list: zz_limit_none: no final limit',
      'not on the list: zz_limit_offset: no final limit',
      'not on the list: zz_limit_other: 20',
      'not on the list: zz_limit_subquery: no final limit',
      'on the list, but gone: zz_limit_other: 10',
      'on the list, but gone: zz_limit_none: 10',
      'on the list, but gone: zz_limit_offset: 10',
      'on the list, but gone: zz_limit_subquery: 10',
      'on the list, but gone: zz_limit_first: 10',
      'on the list, but gone: zz_limit_block: 10',
    ])
  })

  it('stand in the text of each function with a cap inside', () => {
    expect(capFaults(CAP_INSIDE)).toEqual([])
  })

  it('are reported when the function, or the helper that it calls, does not have the text', () => {
    const text = 'LIMIT 200)'
    const query = (limit: number) => `SELECT u.id FROM (SELECT id FROM users LIMIT ${limit}) u`
    const found = capFaults(
      {
        zz_cap_same: { text },
        zz_cap_other: { text },
        zz_cap_comment: { text },
        zz_cap_calls: { text, helper: 'private.zz_cap_helper' },
        zz_cap_no_call: { text, helper: 'private.zz_cap_helper' },
        zz_cap_empty_helper: { text, helper: 'private.zz_cap_empty' },
        zz_cap_gone_helper: { text, helper: 'private.zz_cap_gone' },
        zz_cap_two_forms: { text, helper: 'private.zz_cap_forms' },
        zz_cap_like_name: { text, helper: 'private.zz_cap_helper' },
      },
      plantedList('zz_cap_same', query(200)),
      plantedList('zz_cap_other', query(2000)),
      plantedList('zz_cap_comment', 'SELECT id FROM users /* LIMIT 200) */'),
      planted('private.zz_cap_helper()', 'SETOF uuid', `RETURN QUERY ${query(200)};`),
      planted('private.zz_cap_empty()', 'SETOF uuid'),
      plantedList('zz_cap_calls', 'SELECT * FROM private.zz_cap_helper()'),
      plantedList('zz_cap_no_call', query(200)),
      plantedList('zz_cap_empty_helper', 'SELECT * FROM private.zz_cap_empty()'),
      plantedList('zz_cap_gone', query(200)),
      plantedList('zz_cap_gone_helper', 'SELECT * FROM private.zz_cap_gone()'),
      planted('private.zz_cap_forms()', 'SETOF uuid', `RETURN QUERY ${query(200)};`),
      planted('private.zz_cap_forms(p_zz int)', 'SETOF uuid'),
      plantedList('zz_cap_two_forms', 'SELECT * FROM private.zz_cap_forms(1)'),
      plantedList('zz_cap_like_name', 'SELECT * FROM private.zz_cap_helper_more()'),
    )
    expect(found).toEqual([
      'public.zz_cap_comment: no such text in public.zz_cap_comment',
      'public.zz_cap_empty_helper: no such text in private.zz_cap_empty',
      'public.zz_cap_gone_helper: no such text in private.zz_cap_gone',
      'public.zz_cap_like_name: does not call private.zz_cap_helper',
      'public.zz_cap_no_call: does not call private.zz_cap_helper',
      'public.zz_cap_other: no such text in public.zz_cap_other',
      'public.zz_cap_two_forms: no such text in private.zz_cap_forms',
    ])
  })

  it('are not above the row cap of the API', () => {
    const toml = readFileSync(CONFIG, 'utf8')
    expect(aboveRowCap({ ...FINAL_LIMIT, ...capNumbers(CAP_INSIDE) }, toml)).toEqual([])
  })

  it('are reported above the row cap, and when the file has no row cap', () => {
    const limits = { zz_on_cap: 200, zz_above_cap: 201 }
    expect(aboveRowCap(limits, '[api]\nport = 54321\nmax_rows = 200\n')).toEqual([
      'zz_above_cap: 201',
    ])
    expect(aboveRowCap(limits, '[api]\n# max_rows = 200\n')).toEqual([
      'zz_on_cap: 200',
      'zz_above_cap: 201',
    ])
  })

  it('are reported when the text of a cap has a number above the row cap, or no whole number', () => {
    const numbers = capNumbers({
      zz_text_on_cap: { text: 'LIMIT 200)' },
      zz_text_above_cap: { text: 'LIMIT 1001)' },
      zz_text_two_numbers: { text: 'LEAST(GREATEST(p, 0), 1001)' },
      zz_text_cut: { text: 'LIMIT 200' },
      zz_text_no_number: { text: 'LIMIT v_count)' },
    })
    expect(aboveRowCap(numbers, 'max_rows = 1000\n')).toEqual([
      'zz_text_above_cap: 1001',
      'zz_text_two_numbers: 1001',
      'zz_text_cut: NaN',
      'zz_text_no_number: NaN',
    ])
  })
})
