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

// typbasetype is the type under a domain, typelem the type of the values in an array.
const ADDRESS_COLUMNS_SQL = `
SELECT format('%s.%s.%s', c.relnamespace::regnamespace, c.relname, a.attname) COLLATE "C"
FROM pg_class c
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
JOIN pg_type t ON t.oid = a.atttypid
WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND (COALESCE(NULLIF(t.typbasetype, 0), NULLIF(t.typelem, 0), t.oid)
         IN ('inet'::regtype, 'cidr'::regtype, 'macaddr'::regtype, 'macaddr8'::regtype)
       OR a.attname ~* '(^|_)(ip(v?[46])?|ua)(_|$)'
       OR a.attname ~* '(^|_)(ip|mac|client|remote|network)_?addr|forwarded|agent|device|finger|browser')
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
CREATE FOREIGN DATA WRAPPER zz_fdw;
CREATE SERVER zz_server FOREIGN DATA WRAPPER zz_fdw;
CREATE FOREIGN TABLE private.zz_foreign (client_ip text) SERVER zz_server;
CREATE DOMAIN private.zz_net AS inet;
CREATE TABLE private.zz_more (
  net cidr,
  mac macaddr,
  mac8 macaddr8,
  "UA" text,
  finger_hash text,
  source private.zz_net,
  client_ipv4 text,
  ip6 text,
  ipaddr text,
  mac_address text,
  client_address text,
  remote_addr text,
  networkaddr text,
  x_forwarded_for text,
  zip text,
  ipsum text,
  email_address text,
  street_address text,
  zip_address text
);`

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('columns for a network address, a browser name or a device id', () => {
  it('are only the permitted five', () => {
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
      'private.zz_foreign.client_ip',
      'private.zz_more.UA',
      'private.zz_more.client_address',
      'private.zz_more.client_ipv4',
      'private.zz_more.finger_hash',
      'private.zz_more.ip6',
      'private.zz_more.ipaddr',
      'private.zz_more.mac',
      'private.zz_more.mac8',
      'private.zz_more.mac_address',
      'private.zz_more.net',
      'private.zz_more.networkaddr',
      'private.zz_more.remote_addr',
      'private.zz_more.source',
      'private.zz_more.x_forwarded_for',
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
