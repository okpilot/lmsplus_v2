import { loadModule } from '@libpg-query/parser'
import { beforeAll, describe, expect, it } from 'vitest'
import { type Body, readFunction, readSql } from './deleted-row-reads'

beforeAll(loadModule)

const TABLES = new Set(['users', 'questions'])

const usesOf = ({ uses }: Body, wanted: string) =>
  uses.filter(({ use }) => use === wanted).map(({ table }) => table)
const shown = (sql: string) => usesOf(readSql(sql, TABLES), 'shows deleted')
const hidden = (sql: string) => usesOf(readSql(sql, TABLES), 'hides deleted')

const plpgsql = (body: string, declarations = '', returns = 'void') =>
  readFunction(
    `CREATE FUNCTION f(p int) RETURNS ${returns} LANGUAGE plpgsql AS $zz$
     DECLARE ${declarations} BEGIN ${body} END $zz$;`,
    TABLES,
  )
const FILTER = 'u.deleted_at IS NULL'

describe('a read that hides deleted rows', () => {
  it.each([
    ['a filter with an alias', `SELECT 1 FROM users u WHERE u.id = 1 AND (${FILTER} AND true)`],
    ['a filter with the table name', 'SELECT 1 FROM users WHERE users.deleted_at IS NULL'],
    ['a filter without an alias', 'SELECT 1 FROM public.users WHERE deleted_at IS NULL'],
    [
      'a filter with the schema of the table',
      'SELECT 1 FROM public.users WHERE public.users.deleted_at IS NULL',
    ],
    [
      'a filter with a schema on a table without one',
      'SELECT 1 FROM users WHERE public.users.deleted_at IS NULL',
    ],
    ['a filter in an inner join', `SELECT 1 FROM users u JOIN courses c ON ${FILTER}`],
    [
      'a filter on the right table of a left join',
      `SELECT 1 FROM courses c LEFT JOIN users u ON ${FILTER}`,
    ],
    [
      'a filter on the left table of a right join',
      `SELECT 1 FROM users u RIGHT JOIN courses c ON ${FILTER}`,
    ],
    [
      'a filter in the WHERE behind a full join',
      `SELECT 1 FROM users u FULL JOIN courses c ON true WHERE ${FILTER}`,
    ],
    [
      'a filter in an UPDATE with FROM',
      `UPDATE courses SET name = 'a' FROM users u WHERE ${FILTER}`,
    ],
    ['a filter in a DELETE with USING', `DELETE FROM courses USING users u WHERE ${FILTER}`],
    [
      'a filter in the WHERE behind two joins',
      `SELECT 1 FROM users u JOIN courses c ON true JOIN lessons l ON true WHERE ${FILTER}`,
    ],
    [
      'a filter in the WHERE for the right table of a full join',
      `SELECT 1 FROM courses c FULL JOIN users u ON true WHERE ${FILTER}`,
    ],
  ])('is not reported: %s', (_form, sql) => {
    expect(shown(sql)).toEqual([])
    expect(hidden(sql)).toEqual(['users'])
  })

  it('is not reported: an assignment with a filter', () => {
    const body = plpgsql(`v := (SELECT u.id FROM users u WHERE ${FILTER});`, 'v uuid;')
    expect(body.uses).toEqual([{ table: 'users', use: 'hides deleted' }])
  })
})

describe('a name that is not a read of the table', () => {
  it.each([
    ['a WITH query', 'WITH users AS (SELECT 1) SELECT 1 FROM users'],
    [
      'an earlier WITH query',
      'WITH users AS (SELECT 1), b AS (SELECT 1 FROM users) SELECT 1 FROM b',
    ],
    [
      'a recursive WITH query',
      'WITH RECURSIVE users AS (SELECT 1 UNION SELECT 1 FROM users) SELECT 1 FROM users',
    ],
    ['a table of another schema', 'SELECT 1 FROM auth.users'],
    ['a table that has no deleted rows', 'SELECT 1 FROM courses'],
    ['a string', `SELECT 'FROM users'`],
  ])('is not reported: %s', (_form, sql) => {
    expect(readSql(sql, TABLES).uses).toEqual([])
  })

  it.each([
    ['INSERT', 'INSERT INTO users DEFAULT VALUES'],
    ['UPDATE', 'UPDATE users SET id = 1'],
    ['DELETE', 'DELETE FROM users'],
    [
      'MERGE',
      'MERGE INTO users u USING courses c ON u.id = c.id WHEN NOT MATCHED THEN INSERT DEFAULT VALUES',
    ],
  ])('is a write: the target of %s', (_form, sql) => {
    expect(readSql(sql, TABLES).uses).toEqual([{ table: 'users', use: 'write' }])
  })

  it('is not reported a second time: a table behind FOR UPDATE OF', () => {
    expect(shown('SELECT 1 FROM users FOR UPDATE OF users')).toEqual(['users'])
  })
})

describe('a read that shows deleted rows', () => {
  it.each([
    ['no filter', 'SELECT 1 FROM users'],
    ['a filter inside OR', `SELECT 1 FROM users u WHERE ${FILTER} OR u.id = 1`],
    ['a filter inside NOT', `SELECT 1 FROM users u WHERE NOT (${FILTER})`],
    ['a filter inside CASE', `SELECT 1 FROM users u WHERE CASE WHEN true THEN ${FILTER} END`],
    ['IS NOT NULL', 'SELECT 1 FROM users u WHERE u.deleted_at IS NOT NULL'],
    ['a filter on another column', 'SELECT 1 FROM users u WHERE u.voided_at IS NULL'],
    ['a filter on another alias', `SELECT 1 FROM users a, courses u WHERE ${FILTER}`],
    [
      'a filter on a table with the same name in another schema',
      'SELECT 1 FROM public.users JOIN auth.users ON true WHERE auth.users.deleted_at IS NULL',
    ],
    [
      'a filter on the left table of a left join',
      `SELECT 1 FROM users u LEFT JOIN courses c ON ${FILTER}`,
    ],
    [
      'a filter on the right table of a right join',
      `SELECT 1 FROM courses c RIGHT JOIN users u ON ${FILTER}`,
    ],
    ['a filter in a full join', `SELECT 1 FROM users u FULL JOIN courses c ON ${FILTER}`],
    [
      'a filter in a full join for the right table',
      `SELECT 1 FROM courses c FULL JOIN users u ON ${FILTER}`,
    ],
    [
      'a filter in another query',
      `SELECT 1 FROM users u WHERE EXISTS (SELECT 1 FROM courses WHERE ${FILTER})`,
    ],
    ['the second half of a UNION', 'SELECT 1 UNION SELECT 1 FROM users'],
    [
      'a WITH query that reads the table of its own name',
      'WITH users AS (SELECT 1 FROM users) SELECT 1 FROM users',
    ],
    [
      'a table with its schema beside a WITH query',
      'WITH users AS (SELECT 1) SELECT 1 FROM public.users',
    ],
    ['a subquery in FROM', 'SELECT 1 FROM (SELECT 1 FROM users) x'],
    ['a subquery in a join', 'SELECT 1 FROM a JOIN b ON EXISTS (SELECT 1 FROM users)'],
    ['a subquery in a WHERE', 'SELECT 1 FROM courses WHERE id IN (SELECT id FROM users)'],
    ['a subquery in an INSERT', 'INSERT INTO courses (id) VALUES ((SELECT id FROM users))'],
    ['a subquery in RETURNING', 'DELETE FROM courses RETURNING (SELECT id FROM users)'],
    ['UPDATE with FROM', 'UPDATE courses c SET id = 1 FROM users u WHERE u.id = c.id'],
    ['DELETE with USING', 'DELETE FROM courses c USING users u WHERE u.id = c.id'],
    ['MERGE', `MERGE INTO courses c USING users u ON ${FILTER} WHEN MATCHED THEN DELETE`],
    ['a place that the reader does not know', 'COPY users TO STDOUT'],
    [
      'a WITH query that reads the table, one time',
      'WITH a AS (SELECT 1 FROM users) SELECT 1 FROM a',
    ],
    ['a table of the private schema', 'SELECT 1 FROM private.users'],
    [
      'a filter with a schema on a table with an alias',
      'SELECT 1 FROM public.users users WHERE public.users.deleted_at IS NULL',
    ],
  ])('is reported: %s', (_form, sql) => {
    expect(shown(sql)).toEqual(['users'])
  })

  const READ = 'SELECT u.id FROM users u'
  it.each([
    ['an assignment', () => plpgsql(`v := (${READ});`, 'v uuid;')],
    ['an assignment with =', () => plpgsql(`v = (${READ});`, 'v uuid;')],
    ['an assignment to a field', () => plpgsql(`v.id := (${READ});`, 'v record;')],
    ['an assignment to a field of a field', () => plpgsql(`v.a.b := (${READ});`, 'v record;')],
    ['an assignment to an element', () => plpgsql(`v[1] := (${READ});`, 'v uuid[];')],
    ['IF EXISTS', () => plpgsql(`IF EXISTS (${READ}) THEN RETURN; END IF;`)],
    ['a FOR loop', () => plpgsql(`FOR v IN ${READ} LOOP NULL; END LOOP;`, 'v record;')],
    ['a cursor', () => plpgsql('OPEN c;', `c CURSOR FOR ${READ};`)],
    ['a cursor that is opened for a query', () => plpgsql(`OPEN c FOR ${READ};`, 'c refcursor;')],
    ['the default of a declaration', () => plpgsql('', `v uuid := (${READ});`)],
    ['the default of a row declaration', () => plpgsql('', `v users%ROWTYPE := (${READ});`)],
    ['RETURN QUERY', () => plpgsql(`RETURN QUERY ${READ};`, '', 'SETOF uuid')],
    ['an argument with a name', () => plpgsql(`PERFORM g(a := (${READ}));`)],
    [
      'a condition with a named argument',
      () => plpgsql(`IF g(a := (${READ})) THEN RETURN; END IF;`),
    ],
    ['PERFORM', () => plpgsql('PERFORM u.id FROM users u;')],
    ['SELECT with INTO', () => plpgsql('SELECT u.id INTO v FROM users u;', 'v uuid;')],
    ['an exception handler', () => plpgsql(`EXCEPTION WHEN OTHERS THEN PERFORM (${READ});`)],
  ])('is reported in PL/pgSQL: %s', (_form, read) => {
    expect(usesOf(read(), 'shows deleted')).toEqual(['users'])
  })

  it('is counted each time', () => {
    expect(shown('SELECT 1 FROM users a, users b, questions')).toEqual([
      'users',
      'users',
      'questions',
    ])
  })
})

describe('a function in SQL', () => {
  it('is read from its string and from BEGIN ATOMIC', () => {
    const create = 'CREATE FUNCTION f() RETURNS bigint LANGUAGE sql'
    const uses = [{ table: 'users', use: 'shows deleted' }]
    expect(readFunction(`${create} AS 'SELECT count(*) FROM users'`, TABLES).uses).toEqual(uses)
    expect(
      readFunction(`${create} BEGIN ATOMIC SELECT count(*) FROM users; END`, TABLES).uses,
    ).toEqual(uses)
  })
})

describe('SQL that is built at run time', () => {
  it.each([
    ['EXECUTE', () => plpgsql(`EXECUTE 'SELECT 1';`)],
    ['a FOR loop', () => plpgsql(`FOR v IN EXECUTE 'SELECT 1' LOOP NULL; END LOOP;`, 'v record;')],
    ['a cursor', () => plpgsql(`OPEN c FOR EXECUTE 'SELECT 1';`, 'c refcursor;')],
    ['RETURN QUERY', () => plpgsql(`RETURN QUERY EXECUTE 'SELECT 1';`, '', 'SETOF int')],
  ])('is reported: %s', (_form, read) => {
    expect(read().buildsSql).toBe(true)
  })

  it('is not reported for a query that stands in the body', () => {
    expect(plpgsql('PERFORM 1;').buildsSql).toBe(false)
  })
})

describe('a body that cannot be read', () => {
  it.each([
    [':=', 'v record := (SELECT u FROM users u);'],
    ['=', 'v RECORD = (SELECT u FROM users u);'],
    ['DEFAULT', 'v record DEFAULT (SELECT u FROM users u);'],
    ['NOT NULL and a comment', 'v record NOT NULL /* a */ := (SELECT u FROM users u);'],
  ])('is an error: a record with a default after %s', (_form, declaration) => {
    expect(() => plpgsql('', declaration)).toThrow('a record declaration has a default')
  })

  it('is no error: a record without a default', () => {
    const body = `v := NULL; RAISE NOTICE 'a record = %', 1;`
    expect(plpgsql(body, 'v record; w int := 1;').uses).toEqual([])
  })

  it.each([
    ['a fault in the SQL', () => shown('SELECT FROM FROM users')],
    ['a fault in the PL/pgSQL', () => plpgsql('IF true THEN')],
    ['a fault in a query of the PL/pgSQL', () => plpgsql('PERFORM 1 FROM FROM users;')],
    [
      'another language',
      () => readFunction(`CREATE FUNCTION f() RETURNS int LANGUAGE c AS 'a', 'b'`, TABLES),
    ],
  ])('is an error: %s', (_form, read) => {
    expect(read).toThrow()
  })
})
