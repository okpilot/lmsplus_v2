import { describe, expect, it } from 'vitest'
import { psql } from './psql'

/**
 * Our own functions that a CHECK constraint in `public` or `private` uses (R-FN-09). `pg_depend` has
 * no row for a built-in function.
 */
const CHECK_FUNCTIONS_SQL = `
SELECT DISTINCT p.oid::regprocedure
FROM pg_constraint c
JOIN pg_depend d ON d.objid = c.oid AND d.classid = 'pg_constraint'::regclass
                AND d.refclassid = 'pg_proc'::regclass
JOIN pg_proc p ON p.oid = d.refobjid
WHERE c.contype = 'c'
  AND c.connamespace IN ('public'::regnamespace, 'private'::regnamespace)`

const NOT_IMMUTABLE_SQL = `${CHECK_FUNCTIONS_SQL}
  AND p.provolatile <> 'i';`

const LONG_NUMBER = '9'.repeat(400)
const ZONES = '[{"id":"z","x":0.1,"y":0.1,"w":0.1,"h":0.1}]'
const LABELS = '[{"id":"l","text":"a"}]'
const ANSWER = '[{"zone_id":"z","label_id":"l"}]'

function diagram(part: { image?: string; zones?: string; labels?: string; answer?: string }) {
  const { image = '"a.png"', zones = ZONES, labels = LABELS, answer = ANSWER } = part
  return `{"image_ref":${image},"zones":${zones},"labels":${labels},"answer":${answer}}`
}

const WRONG_JSON_VALUES = [
  'null',
  'true',
  '1',
  '"x"',
  '[]',
  '{}',
  '[null]',
  '[1]',
  '["a"]',
  '[[]]',
  '[{}]',
  LONG_NUMBER,
  // Blanks of a dialog
  '[{"canonical":1,"synonyms":"a"}]',
  '[{"canonical":{},"synonyms":{"a":1}}]',
  '[{"canonical":null,"synonyms":[1,null,{},[]]}]',
  // Items to put in order
  '[{"id":1,"text":2}]',
  '[{"id":null,"text":[]}]',
  '[{"id":{},"text":null}]',
  // Diagram
  diagram({ image: '1' }),
  diagram({ image: '{}' }),
  diagram({ zones: '{}' }),
  diagram({ zones: '[1]' }),
  diagram({ zones: '[{"id":1,"x":"a","y":[],"w":null,"h":{}}]' }),
  diagram({ zones: `[{"id":"z","x":${LONG_NUMBER},"y":0,"w":${LONG_NUMBER},"h":1}]` }),
  diagram({ labels: '"a"' }),
  diagram({ labels: '[null]' }),
  diagram({ labels: '[{"id":1,"text":[]}]' }),
  diagram({ answer: '1' }),
  diagram({ answer: '[[]]' }),
  diagram({ answer: '[{"zone_id":1,"label_id":{}}]' }),
]

/**
 * The NULL answers that let a row pass on purpose, as `<function> on <value>: answers NULL`. Each line
 * has a comment that says why.
 */
const NULL_ON_PURPOSE: string[] = []

/**
 * One line for each error, for each NULL answer to a JSON value, and for each function that the list of
 * values does not fit. SQL NULL may give NULL: NOT NULL is the guard for an empty column.
 */
const WRONG_ANSWERS_SQL = `
CREATE FUNCTION pg_temp.wrong_answers() RETURNS SETOF text LANGUAGE plpgsql AS $fn$
DECLARE
  f record;
  v jsonb;
  answer boolean;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS signature, p.pronamespace::regnamespace AS schema, p.proname,
           p.pronargs = 1 AND p.proargtypes[0] = 'jsonb'::regtype AS takes_one_jsonb
    FROM pg_proc p WHERE p.oid IN (${CHECK_FUNCTIONS_SQL})
  LOOP
    IF NOT f.takes_one_jsonb THEN
      RETURN NEXT format('add wrong values for %s', f.signature);
      CONTINUE;
    END IF;
    FOR v IN
      SELECT x FROM (VALUES (NULL::jsonb), ${WRONG_JSON_VALUES.map((v) => `('${v}')`).join(', ')}) t(x)
    LOOP
      BEGIN
        EXECUTE format('SELECT %s.%I($1)', f.schema, f.proname) INTO answer USING v;
        IF v IS NOT NULL AND answer IS NULL THEN
          RETURN NEXT format('%s on %s: answers NULL', f.signature, v);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RETURN NEXT format('%s on %s: %s', f.signature, COALESCE(v::text, 'SQL NULL'), SQLERRM);
      END;
    END LOOP;
  END LOOP;
END $fn$;
SELECT * FROM pg_temp.wrong_answers();`

const CONTROLS_SQL = `
CREATE FUNCTION private.zz_raises(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'not a list'; END IF;
  RETURN true;
END $$;
CREATE FUNCTION private.zz_stable(p jsonb) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true';
CREATE FUNCTION private.zz_text(p text) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT true';
CREATE FUNCTION private.zz_null(p jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT NULL::boolean';
CREATE TABLE private.zz_check_probe (
  j jsonb CHECK (private.zz_raises(j)) CHECK (private.zz_stable(j)) CHECK (private.zz_null(j)),
  t text CHECK (private.zz_text(t))
);`

const SEPARATOR = '=== wrong answers ==='

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('functions that a CHECK constraint uses', () => {
  it('are immutable', () => {
    expect(linesFrom(NOT_IMMUTABLE_SQL)).toEqual([])
  })

  it('answer each wrong value without an error, and with NULL only on purpose', () => {
    expect(linesFrom(WRONG_ANSWERS_SQL)).toEqual(NULL_ON_PURPOSE)
  })

  it('are reported when they are not immutable, raise an error, answer NULL or take another kind of value', () => {
    const lines = linesFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${NOT_IMMUTABLE_SQL}
SELECT '${SEPARATOR}';
${WRONG_ANSWERS_SQL}
ROLLBACK;`)
    const split = lines.indexOf(SEPARATOR)
    expect(lines.slice(0, split)).toEqual(['private.zz_stable(jsonb)'])
    const wrongAnswers = lines.slice(split + 1)
    expect(wrongAnswers).toEqual(
      expect.arrayContaining([
        'private.zz_raises(jsonb) on SQL NULL: not a list',
        'private.zz_raises(jsonb) on {}: not a list',
        'private.zz_null(jsonb) on {}: answers NULL',
        'add wrong values for private.zz_text(text)',
      ]),
    )
    expect(wrongAnswers).not.toContain('private.zz_raises(jsonb) on []: not a list')
    expect(wrongAnswers).not.toContain('private.zz_null(jsonb) on SQL NULL: answers NULL')
  })

  it('include the known functions for blanks, ordering items and diagrams', () => {
    expect(linesFrom(`${CHECK_FUNCTIONS_SQL};`)).toEqual(
      expect.arrayContaining([
        'dialog_fill_blanks_delimiter_free(jsonb)',
        'is_valid_ordering_items(jsonb)',
        'is_valid_diagram_config(jsonb)',
      ]),
    )
  })
})
