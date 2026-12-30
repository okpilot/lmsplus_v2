import type { SupabaseClient } from '@supabase/supabase-js'
import { psql } from './psql'

type Answer = { data: unknown; error: { code: string; message: string } | null }

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

/** An argument as SQL: a list of plain values is an array, any other object is JSON. */
function argument(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object'))
    return literal(`{${value.map((v) => JSON.stringify(String(v))).join(',')}}`)
  return literal(typeof value === 'object' ? JSON.stringify(value) : String(value))
}

function run(userId: string, sql: string): Answer {
  const claims = JSON.stringify({ role: 'authenticated', sub: userId })
  const { out, err } = psql(`\\set VERBOSITY verbose
BEGIN;
DO $$ BEGIN PERFORM set_config('request.jwt.claims', ${literal(claims)}, true); END $$;
SET LOCAL ROLE authenticated;
${sql};
COMMIT;`)
  if (err === '') return { data: out === '' ? null : JSON.parse(out), error: null }
  const [, code, message] = /ERROR:\s+(\w{5}): (.*)/.exec(err) ?? []
  if (!code || message === undefined) throw new Error(`asPerson: ${err}`)
  return { data: null, error: { code, message } }
}

/**
 * Calls the database with the rights and the id of a person, past the request check of the API. The
 * API gives a deactivated person only `sign_in_ended`, so this proves the check behind it.
 */
export function asPerson(userId: string) {
  const rows = async (sql: string) =>
    run(userId, `WITH answer AS (${sql}) SELECT coalesce(json_agg(answer), '[]') FROM answer`)
  return {
    /** The rows of one statement; a statement that writes needs RETURNING. */
    rows,
    /** One statement that gives no rows. RETURNING would also ask for the right to read. */
    write: async (sql: string) => run(userId, sql),
    /** The answer is always a list of rows. */
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const list = Object.entries(args).map(([key, value]) => `${key} => ${argument(value)}`)
      return rows(`SELECT * FROM public.${name}(${list.join(', ')})`)
    },
  }
}

/** A deactivation and a restore end each sign-in, so a restored person signs in again. */
export async function signInAgain(client: SupabaseClient, password = 'test-pass-123') {
  const { data } = await client.auth.getSession()
  const { error } = await client.auth.signInWithPassword({
    email: data.session?.user.email ?? '',
    password,
  })
  if (error) throw new Error(`sign in again: ${error.message}`)
}
