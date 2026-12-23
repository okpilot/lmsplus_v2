import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/** psql as postgres: host psql, else the supabase db container. */
function psql(sql: string): { out: string; err: string } {
  const args = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
  let r = spawnSync('psql', ['-h', 'localhost', '-p', '54322', ...args], {
    input: sql,
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: 'postgres' },
  })
  if (r.error) {
    r = spawnSync('docker', ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...args], {
      input: sql,
      encoding: 'utf8',
    })
  }
  if (r.error) throw new Error(`psql unavailable: ${r.error.message}`)
  const err = (r.stderr ?? '').trim()
  return { out: (r.stdout ?? '').trim(), err: err || (r.status ? `psql exit ${r.status}` : '') }
}

/** AC-48: privileges, security definer settings and volatility of the new functions. */
describe('exam sitting function privileges', () => {
  // Derive: grep -hoiE 'CREATE (OR REPLACE )?FUNCTION public\.[a-z_]+' supabase/migrations/2026111[678]*.sql | sort -u
  const PUBLIC_RPCS = [
    'create_exam_sitting',
    'update_exam_sitting',
    'start_exam_sitting',
    'close_exam_sitting',
    'cancel_exam_sitting',
    'add_exam_sitting_candidates',
    'remove_exam_sitting_candidates',
    'remove_exam_sitting_entries',
    'list_exam_sittings',
    'get_exam_sitting_summary',
    'get_pending_removal_notices',
    'list_exam_sitting_people',
    'get_exam_sitting_group_add_counts',
    'get_exam_sitting_same_day_people',
    'record_exam_sitting_notice',
    'add_exam_sitting_entries',
    'issue_sitting_exam_codes',
    'get_exam_sitting_issue_preview',
    'get_exam_sitting_subject_eligibility',
    'list_exam_sitting_roster',
    'list_exam_sitting_removed_entries',
    'void_sitting_code',
    'list_my_invigilation_sittings',
    'get_invigilation_sitting',
    'list_invigilation_roster',
    'admit_sitting_entry',
    'add_attempt_note',
    'add_sitting_incident',
    'edit_attempt_note',
    'delete_attempt_note',
    'list_attempt_notes',
    'list_sitting_incidents',
    'edit_sitting_incident',
    'delete_sitting_incident',
    'end_finished_attempt_misconduct',
  ]
  const PRIVATE_FNS = [
    'sitting_day_end',
    'sitting_day_ended',
    'sitting_code_expiry',
    'sitting_admin_guard',
    'sitting_lock',
    'resolve_sitting_students',
    'sitting_resolve_user_ids',
    'sitting_pass_gate',
    'sitting_issue_plan',
    'void_unused_sitting_codes',
    'prune_passed_entries',
    'close_exam_sitting_core',
    'sitting_running_count',
    'close_expired_sittings',
    'trg_exam_config_sitting_block',
    'insert_internal_exam_code',
    'draw_exam_code',
    'sitting_pair_state',
    'add_sitting_entries_core',
    'sitting_redeem_gate',
    'pending_notice_rows',
    'sitting_staff_guard',
    'sitting_invigilator_check',
    'sitting_live_counts',
    'invigilated_attempt',
    'lock_open_sitting',
    'settle_overdue_internal_attempts',
  ]
  const list = (names: string[]) => names.map((n) => `'${n}'`).join(',')

  it('AC-48: authenticated cannot EXECUTE any new private function', () => {
    const { out, err } = psql(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname IN (${list(PRIVATE_FNS)}) AND has_function_privilege('authenticated', p.oid, 'EXECUTE') ORDER BY 1;`,
    )
    expect(err).toBe('')
    expect(out).toBe('')
    const present = psql(
      `SELECT count(DISTINCT p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname IN (${list(PRIVATE_FNS)});`,
    )
    expect(Number(present.out)).toBe(PRIVATE_FNS.length)
  })

  it('AC-48: private.pending_notice_rows is not SECURITY DEFINER', () => {
    const { out, err } = psql(
      "SELECT p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'pending_notice_rows';",
    )
    expect(err).toBe('')
    expect(out).toBe('f')
  })

  it('AC-48: anon cannot and authenticated can EXECUTE every new public RPC', () => {
    const { out } = psql(
      `SELECT p.proname || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN (${list(PUBLIC_RPCS)}) ORDER BY 1;`,
    )
    const lines = out.split('\n').filter(Boolean)
    expect(lines).toHaveLength(PUBLIC_RPCS.length)
    for (const l of lines) expect(l.endsWith(':false:true'), l).toBe(true)
  })

  it('AC-48: every new public RPC is SECURITY DEFINER with search_path = public, pg_temp', () => {
    const { out } = psql(
      `SELECT p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), '') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN (${list([...PUBLIC_RPCS, 'list_my_active_internal_exam_codes'])}) ORDER BY 1;`,
    )
    const lines = out.split('\n').filter(Boolean)
    expect(lines).toHaveLength(PUBLIC_RPCS.length + 1)
    for (const l of lines) expect(l, l).toMatch(/:true:search_path="?public"?, "?pg_temp"?$/)
  })

  it('AC-48: volatility is STABLE or VOLATILE as specified', () => {
    const stable = [
      'list_exam_sitting_people',
      'get_exam_sitting_group_add_counts',
      'get_exam_sitting_same_day_people',
      'get_pending_removal_notices',
      'sitting_issue_plan',
      'get_exam_sitting_subject_eligibility',
      'list_exam_sitting_roster',
      'list_exam_sitting_removed_entries',
      'get_exam_sitting_issue_preview',
      'sitting_pair_state',
    ]
    const volatile = [
      'list_exam_sittings',
      'get_exam_sitting_summary',
      'start_exam_sitting',
      'close_exam_sitting',
      'list_my_active_internal_exam_codes',
      'add_exam_sitting_entries',
      'issue_sitting_exam_codes',
      'void_sitting_code',
      'list_my_invigilation_sittings',
      'get_invigilation_sitting',
      'list_invigilation_roster',
      'admit_sitting_entry',
      'list_attempt_notes',
      'list_sitting_incidents',
      'edit_sitting_incident',
      'delete_sitting_incident',
      'end_internal_attempt',
      'end_finished_attempt_misconduct',
    ]
    const q = (names: string[]) =>
      psql(`SELECT DISTINCT p.provolatile FROM pg_proc p WHERE p.proname IN (${list(names)});`).out
    expect(q(stable)).toBe('s')
    expect(q(volatile)).toBe('v')
    const counts = psql(
      `SELECT count(*) FROM pg_proc WHERE proname IN (${list([...stable, ...volatile])});`,
    )
    expect(Number(counts.out)).toBe(stable.length + volatile.length)
  })

  const STAFF_RPCS = [
    'list_my_invigilation_sittings',
    'get_invigilation_sitting',
    'list_invigilation_roster',
    'admit_sitting_entry',
    'add_attempt_note',
    'add_sitting_incident',
    'edit_attempt_note',
    'delete_attempt_note',
    'list_attempt_notes',
    'list_sitting_incidents',
    'edit_sitting_incident',
    'delete_sitting_incident',
    'end_internal_attempt',
  ]
  const STAFF_PRIVATE = [
    'sitting_staff_guard',
    'sitting_invigilator_check',
    'sitting_live_counts',
    'invigilated_attempt',
    'lock_open_sitting',
  ]

  it('invigilation staff RPCs are not executable by PUBLIC and have exactly one overload each', () => {
    const { out, err } = psql(
      `SELECT p.proname || ':' || has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN (${list(STAFF_RPCS)}) ORDER BY 1;`,
    )
    expect(err).toBe('')
    const lines = out.split('\n').filter(Boolean).sort()
    expect(lines).toEqual(STAFF_RPCS.map((n) => `${n}:false:false:true`).sort())
  })

  it('invigilation staff private helpers are not executable by PUBLIC, anon or authenticated and have one overload each', () => {
    const { out, err } = psql(
      `SELECT p.proname || ':' || has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname IN (${list(STAFF_PRIVATE)}) ORDER BY 1;`,
    )
    expect(err).toBe('')
    const lines = out.split('\n').filter(Boolean).sort()
    expect(lines).toEqual(STAFF_PRIVATE.map((n) => `${n}:false:false:false`).sort())
  })

  it('invigilation staff RPCs are SECURITY DEFINER with search_path = public, pg_temp and a single definition', () => {
    for (const name of STAFF_RPCS) {
      const { out } = psql(
        `SELECT count(*) || ':' || bool_and(p.prosecdef) || ':' || bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${name}';`,
      )
      expect(out, name).toBe('1:true:true')
    }
  })

  it('start_exam_sitting and close_exam_sitting are not executable by PUBLIC or anon, are SECURITY DEFINER with one definition, and the close core stays private', () => {
    const names = ['start_exam_sitting', 'close_exam_sitting']
    const { out, err } = psql(
      `SELECT p.proname || ':' || has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || ':' || p.prosecdef || ':' || (p.proconfig @> ARRAY['search_path=public, pg_temp']) || ':' || p.provolatile::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN (${list(names)}) ORDER BY 1;`,
    )
    expect(err).toBe('')
    expect(out.split('\n').filter(Boolean)).toEqual([
      'close_exam_sitting:false:false:true:true:true:v',
      'start_exam_sitting:false:false:true:true:true:v',
    ])
    const core = psql(
      "SELECT has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'close_exam_sitting_core';",
    )
    expect(core.out).toBe('false:false:false')
  })
  it('private.overdue_internal_session and session_deadline are not executable by PUBLIC, anon or authenticated and have one overload each', () => {
    const names = ['overdue_internal_session', 'session_deadline']
    const { out, err } = psql(
      `SELECT p.proname || ':' || has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname IN (${list(names)}) ORDER BY 1;`,
    )
    expect(err).toBe('')
    expect(out.split('\n').filter(Boolean)).toEqual(
      names.sort().map((n) => `${n}:false:false:false`),
    )
  })

  it('3.16a AC4: void_internal_exam_code and void_sitting_code keep ACL, one overload each, and reserve attempt_ended_technical', () => {
    const names = ['void_internal_exam_code', 'void_sitting_code']
    const { out, err } = psql(
      `SELECT p.proname || ':' || has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || ':' || (p.prosrc LIKE '%attempt_ended_technical%') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN (${list(names)}) ORDER BY 1;`,
    )
    expect(err).toBe('')
    expect(out.split('\n').filter(Boolean).sort()).toEqual(
      names.map((n) => `${n}:false:false:true:true`).sort(),
    )
  })

  it('3.16c: list_exam_sitting_roster keeps ACL, one overload, SECURITY DEFINER, and returns end_reason per entry', () => {
    const { out, err } = psql(
      `SELECT p.proname || ':' || has_function_privilege('public', p.oid, 'EXECUTE') || ':' || has_function_privilege('anon', p.oid, 'EXECUTE') || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || ':' || p.prosecdef || ':' || (p.prosrc LIKE '%end_reason%') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'list_exam_sitting_roster';`,
    )
    expect(err).toBe('')
    expect(out.split('\n').filter(Boolean)).toEqual([
      'list_exam_sitting_roster:false:false:true:true:true',
    ])
  })
})
