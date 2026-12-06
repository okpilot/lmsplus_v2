import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = resolve(__dirname, '../../../supabase/migrations')
const file = readdirSync(dir).find((f) => f.startsWith('20261205000100_'))
const sql = file ? readFileSync(resolve(dir, file), 'utf8') : ''
const FN = 'public\\.list_invigilation_report_extensions'

describe('#1951 migration 20261205000100 (staff report time extensions)', () => {
  it('exists as the 20261205000100 migration', () => {
    expect(file, 'migration 20261205000100_*.sql').toBeDefined()
  })

  it('defines the RPC as SECURITY DEFINER with search_path = public, pg_temp', () => {
    expect(sql).toMatch(
      new RegExp(`CREATE\\s+FUNCTION\\s+${FN}\\s*\\(\\s*p_session_id\\s+uuid`, 'i'),
    )
    expect(sql).toMatch(/SECURITY\s+DEFINER/i)
    expect(sql).toMatch(/SET\s+search_path\s*=\s*public,\s*pg_temp/i)
  })

  it('goes through the shared report guard', () => {
    expect(sql).toMatch(/private\.invigilation_report_guard\s*\(/)
  })

  it('revokes from PUBLIC and anon and grants EXECUTE to authenticated', () => {
    expect(sql).toMatch(new RegExp(`REVOKE[^;]*ON\\s+FUNCTION\\s+${FN}[^;]*PUBLIC[^;]*anon`, 'is'))
    expect(sql).toMatch(
      new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${FN}[^;]*TO\\s+authenticated`, 'is'),
    )
  })

  it('orders by grant time with the id as tie-break', () => {
    expect(sql).toMatch(/ORDER\s+BY\s+ae\.created_at,\s*ae\.id/i)
  })

  it('names the granter through the exception (f) join without a deleted_at filter', () => {
    expect(sql).toMatch(/exception\s*\(f\)/i)
    expect(sql).toMatch(/JOIN\s+public\.users\s+a\s+ON\s+a\.id\s*=\s*ae\.actor_id/i)
    expect(sql).not.toMatch(/a\.deleted_at/i)
  })

  it('reads only time_extended events of the session in the guarded organization', () => {
    expect(sql).toMatch(/ae\.event_type\s*=\s*'internal_exam\.time_extended'/)
    expect(sql).toMatch(/ae\.resource_id\s*=\s*p_session_id/)
    expect(sql).toMatch(/ae\.organization_id\s*=\s*v_g\.org_id/)
  })

  it('indexes time_extended events by resource_id with a partial index', () => {
    expect(sql).toMatch(
      /CREATE\s+INDEX\s+idx_audit_events_time_extended\s+ON\s+public\.audit_events\s*\(\s*resource_id\s*\)\s+WHERE\s+event_type\s*=\s*'internal_exam\.time_extended'/i,
    )
  })
})
