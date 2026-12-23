import { describe, expect, it } from 'vitest'
import { psql } from './psql'

const PERMITTED = [
  // The event log and the consent log.
  'public.audit_events.ip_address',
  'public.user_consents.ip_address',
  'public.user_consents.user_agent',
  // Random ids, new for each page load. Not fingerprints (R-PRIV-02).
  'public.quiz_session_progress.answer_device_id',
  'public.quiz_sessions.active_device_id',
]

// typelem is the type of the values in an array, and 0 for a type that is not an array.
const ADDRESS_COLUMNS_SQL = `
SELECT format('%s.%s.%s', c.relnamespace::regnamespace, c.relname, a.attname) COLLATE "C"
FROM pg_class c
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
JOIN pg_type t ON t.oid = a.atttypid
WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND c.relkind IN ('r', 'p', 'v', 'm')
  AND (COALESCE(NULLIF(t.typelem, 0), t.oid)
         IN ('inet'::regtype, 'cidr'::regtype, 'macaddr'::regtype, 'macaddr8'::regtype)
       OR a.attname ~* '(^|_)(ip|ua)(_|$)'
       OR a.attname ~* 'agent|device|finger|browser')
ORDER BY 1;`

const CONTROLS_SQL = `
CREATE TABLE private.zz_visit (
  origin inet,
  origins inet[],
  client_ip text,
  browser_name text,
  device_fingerprint text,
  "Browser" text,
  description text,
  recipient text
);
CREATE VIEW private.zz_view AS SELECT * FROM private.zz_visit;
CREATE MATERIALIZED VIEW private.zz_stored AS SELECT client_ip FROM private.zz_visit;
CREATE TABLE private.zz_parts (client_ip text) PARTITION BY LIST (client_ip);
CREATE TABLE private.zz_more (
  net cidr,
  mac macaddr,
  mac8 macaddr8,
  "UA" text,
  finger_hash text,
  zip text,
  ipsum text
);`

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('columns for a network address, a browser name or a device id', () => {
  it('stand only in the event log and the consent log', () => {
    expect(linesFrom(ADDRESS_COLUMNS_SQL)).toEqual([...PERMITTED].sort())
  })

  it('are reported in a new table or view, and a column with another meaning is not', () => {
    const lines = linesFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${ADDRESS_COLUMNS_SQL}
ROLLBACK;`)
    expect(lines.filter((line) => line.includes('zz_'))).toEqual([
      'private.zz_more.UA',
      'private.zz_more.finger_hash',
      'private.zz_more.mac',
      'private.zz_more.mac8',
      'private.zz_more.net',
      'private.zz_parts.client_ip',
      'private.zz_stored.client_ip',
      'private.zz_view.Browser',
      'private.zz_view.browser_name',
      'private.zz_view.client_ip',
      'private.zz_view.device_fingerprint',
      'private.zz_view.origin',
      'private.zz_view.origins',
      'private.zz_visit.Browser',
      'private.zz_visit.browser_name',
      'private.zz_visit.client_ip',
      'private.zz_visit.device_fingerprint',
      'private.zz_visit.origin',
      'private.zz_visit.origins',
    ])
  })
})
