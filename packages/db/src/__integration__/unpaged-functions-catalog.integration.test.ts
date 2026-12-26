import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CODE, linesOf, listMismatches, OUR_FUNCTIONS, quoted } from './catalog-lines'
import { CAP_INSIDE, FINAL_LIMIT, WITHOUT_NUMBER } from './unpaged-functions.known'

/**
 * The set-returning functions of `public` without an input argument `p_limit` are exactly the lists of
 * `unpaged-functions.known.ts` (R-FN-08). A result column with that name does not count. The test reads
 * the number of each final LIMIT, and compares each number with `max_rows` of `supabase/config.toml`.
 * Not covered:
 * - That a function uses its `p_limit` and caps it.
 * - The sort key, and its unique last key (#2293).
 * - A list inside a JSON value or an array of one row.
 * - That the caller reads page by page.
 * - A new line on a list, also under `open`. The diff shows it.
 * - A reason without a number that is not true, and the place of a cap inside the body.
 * - A query that returns rows before the last one of a function with a final LIMIT.
 */
const HAS_PAGE_SIZE = `EXISTS (
  SELECT 1 FROM unnest(p.proargnames, p.proargmodes) a(name, mode)
  WHERE a.name = 'p_limit' AND coalesce(a.mode, 'i') IN ('i', 'b', 'v'))`

const SET_RETURNING = `
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.proretset AND ${OUR_FUNCTIONS}`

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

const LAST_LIMIT = String.raw`\mLIMIT\s+(\d+)\s*;\s*END\s*;?\s*$`

const limitLines = (limits: Record<string, number>) =>
  Object.entries(limits).map(([name, limit]) => `${name}: ${limit}`)

/** The differences between the last LIMIT of each named function and its number. */
function limitMismatches(limits: Record<string, number>, ...setup: string[]) {
  const found = linesOf(`${setup.join('\n')}
SELECT p.proname || ': ' ||
  coalesce((regexp_match(${CODE}, ${quoted(LAST_LIMIT)}, 'i'))[1], 'no final limit')
${SET_RETURNING} AND p.proname IN (${Object.keys(limits).map(quoted).join(', ')});`)
  return listMismatches(found, limitLines(limits))
}

const CONFIG = join(__dirname, '../../../../supabase/config.toml')

/** Without a row cap in the file, each number is reported. */
function aboveRowCap(limits: Record<string, number>, toml: string) {
  const rowCap = Number(toml.match(/^max_rows = (\d+)$/m)?.[1])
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
      planted('public.zz_unpaged_definer()', 'SETOF uuid'),
      'ALTER FUNCTION public.zz_unpaged_definer() SECURITY DEFINER;',
    )
    expect(found).toEqual([
      'not on the list: zz_unpaged_column',
      'not on the list: zz_unpaged_definer',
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
      { zz_limit_same: 10, zz_limit_other: 10, zz_limit_none: 10, zz_limit_subquery: 10 },
      plantedList('zz_limit_same', 'SELECT id FROM users LIMIT 10 -- the cap\n'),
      plantedList('zz_limit_other', 'SELECT id FROM users LIMIT 20'),
      plantedList('zz_limit_none', 'SELECT id FROM users /* LIMIT 10; END; */'),
      plantedList('zz_limit_subquery', 'SELECT u.id FROM (SELECT id FROM users LIMIT 10) u'),
    )
    expect(found).toEqual([
      'not on the list: zz_limit_none: no final limit',
      'not on the list: zz_limit_other: 20',
      'not on the list: zz_limit_subquery: no final limit',
      'on the list, but gone: zz_limit_other: 10',
      'on the list, but gone: zz_limit_none: 10',
      'on the list, but gone: zz_limit_subquery: 10',
    ])
  })

  it('are not above the row cap of the API', () => {
    const toml = readFileSync(CONFIG, 'utf8')
    expect(aboveRowCap({ ...FINAL_LIMIT, ...CAP_INSIDE }, toml)).toEqual([])
  })

  it('are reported above the row cap, and when the file has no row cap', () => {
    const limits = { zz_on_cap: 200, zz_above_cap: 201 }
    expect(aboveRowCap(limits, '[api]\nmax_rows = 200\n')).toEqual(['zz_above_cap: 201'])
    expect(aboveRowCap(limits, '[api]\n# max_rows = 200\n')).toEqual([
      'zz_on_cap: 200',
      'zz_above_cap: 201',
    ])
  })
})
