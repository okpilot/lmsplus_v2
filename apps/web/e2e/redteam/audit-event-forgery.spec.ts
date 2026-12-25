// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: Audit Event Forgery
 *
 * Vector F (MEDIUM): A student attempts to INSERT a fake event into the
 * audit_events table — e.g., impersonating an admin action or poisoning the
 * audit trail with fabricated records.
 *
 * audit_events is append-only (no UPDATE, no DELETE) and students cannot INSERT.
 *
 * Defense: INSERT is denied by the `audit_no_direct_insert` policy
 * (WITH CHECK false, 20260314000034_audit_events_restrict_insert.sql) and by the
 * REVOKE in 20260925000300_least_privilege_table_grants.sql.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { USER_CONSENTS_FORGED_VERSION } from './helpers/seed-consent'
import {
  E2E_REDTEAM_AUDIT_DELETE_MARKER,
  E2E_REDTEAM_AUDIT_EVENT_TYPE,
  E2E_REDTEAM_AUDIT_UPDATE_MARKER,
} from './helpers/seed-markers'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD, seedRedTeamUsers } from './helpers/seed-users'

test.describe('Red Team: Audit Event Forgery', () => {
  let attackerClient: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let attackerUserId: string
  let adminClient: Awaited<ReturnType<typeof getAdminClient>>
  let victimUserId: string
  let orgId: string

  test.beforeAll(async () => {
    const seed = await seedRedTeamUsers()
    victimUserId = seed.victimUserId
    orgId = seed.orgId
    attackerClient = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    adminClient = getAdminClient()

    const { data: me } = await attackerClient.auth.getUser()
    attackerUserId = me?.user?.id ?? ''
    expect(attackerUserId).not.toBe('')
  })

  test('student cannot INSERT a fake admin event into audit_events', async () => {
    // Attack: forge an admin impersonation audit entry.
    // If this INSERT succeeds, an attacker can poison the audit trail —
    // making it appear that admin actions were taken, or covering their tracks.
    const { error } = await attackerClient.from('audit_events').insert({
      event_type: 'admin.impersonation',
      actor_id: attackerUserId,
      metadata: JSON.stringify({ target: 'admin', note: 'red team test — should be rejected' }),
    })

    // Denied by `audit_no_direct_insert` (WITH CHECK false) and the REVOKE in
    // 20260925000300_least_privilege_table_grants.sql. The test failing means the exploit works.
    expect(error).not.toBeNull()
  })

  test('student cannot INSERT a self-serving result event into audit_events', async () => {
    // Attack: forge a quiz completion event with a perfect score.
    // If students can write to audit_events, they can fabricate their own learning history.
    const { error } = await attackerClient.from('audit_events').insert({
      event_type: 'quiz.completed',
      actor_id: attackerUserId,
      metadata: JSON.stringify({
        score: 100,
        questions: 100,
        correct: 100,
        note: 'red team test — fabricated score',
      }),
    })

    expect(error).not.toBeNull()
  })

  // Seeds (idempotent; audit_events is append-only and never cleaned) an audit row
  // owned by the attacker, so SELECT visibility is not what stops the attack.
  async function seedAttackerAuditEvent(marker: string): Promise<string> {
    const { data: existing, error: existErr } = await adminClient
      .from('audit_events')
      .select('id')
      .eq('actor_id', attackerUserId)
      .eq('event_type', E2E_REDTEAM_AUDIT_EVENT_TYPE)
      .contains('metadata', { marker })
      .limit(1)
    if (existErr) throw new Error(`seedAttackerAuditEvent: lookup failed: ${existErr.message}`)
    let id = existing?.[0]?.id
    if (!id) {
      const { data: inserted, error: insErr } = await adminClient
        .from('audit_events')
        .insert({
          organization_id: orgId,
          actor_id: attackerUserId,
          actor_role: 'student',
          event_type: E2E_REDTEAM_AUDIT_EVENT_TYPE,
          resource_type: 'user',
          resource_id: attackerUserId,
          metadata: { marker },
        })
        .select('id')
        .single()
      if (insErr) throw new Error(`seedAttackerAuditEvent: insert failed: ${insErr.message}`)
      id = inserted?.id
    }
    if (!id) throw new Error('seedAttackerAuditEvent: no audit event id')
    return id
  }

  // Control: the attacker can read the row, so only the write denial can stop the attack.
  async function expectAttackerCanRead(id: string): Promise<void> {
    const { data, error } = await attackerClient
      .from('audit_events')
      .select('id')
      .eq('id', id)
      .single()
    expect(error).toBeNull()
    expect(data?.id).toBe(id)
  }

  test('student cannot UPDATE an existing audit event (append-only enforcement)', async () => {
    const targetEventId = await seedAttackerAuditEvent(E2E_REDTEAM_AUDIT_UPDATE_MARKER)
    const { data: before, error: beforeErr } = await adminClient
      .from('audit_events')
      .select('metadata')
      .eq('id', targetEventId)
      .single()
    expect(beforeErr).toBeNull()
    const originalMetadata = before?.metadata
    expect(originalMetadata).toEqual({ marker: E2E_REDTEAM_AUDIT_UPDATE_MARKER })
    await expectAttackerCanRead(targetEventId)

    // Denied by the REVOKE (pinned in `authenticated-table-dml-denied.spec.ts`) and by the
    // `audit_no_update` policy (USING false, 20260311000001_initial_schema.sql).
    const { data: updated, error: updateErr } = await attackerClient
      .from('audit_events')
      .update({ metadata: { tampered: true } })
      .eq('id', targetEventId)
      .select('id')
    expect(updated ?? []).toHaveLength(0)
    if (updateErr) expect(updateErr.code).toBe('42501')

    const { data: after, error: afterErr } = await adminClient
      .from('audit_events')
      .select('metadata')
      .eq('id', targetEventId)
      .single()
    expect(afterErr).toBeNull()
    expect(after?.metadata).toEqual(originalMetadata)
  })

  test('student cannot DELETE an audit event', async () => {
    const targetEventId = await seedAttackerAuditEvent(E2E_REDTEAM_AUDIT_DELETE_MARKER)
    await expectAttackerCanRead(targetEventId)

    // Denied by the REVOKE (pinned in `authenticated-table-dml-denied.spec.ts`) and by the
    // `audit_no_delete` policy (USING false, 20260311000001_initial_schema.sql).
    const { data: deleted, error: deleteErr } = await attackerClient
      .from('audit_events')
      .delete()
      .eq('id', targetEventId)
      .select('id')
    expect(deleted ?? []).toHaveLength(0)
    if (deleteErr) expect(deleteErr.code).toBe('42501')

    const { data: after, error: afterErr } = await adminClient
      .from('audit_events')
      .select('id')
      .eq('id', targetEventId)
      .single()
    expect(afterErr).toBeNull()
    expect(after?.id).toBe(targetEventId)
  })

  test('Vector Y (#384): a student is blocked from directly INSERTing into user_consents, bypassing record_consent', async () => {
    // RLS policy user_consents_no_direct_insert: FOR INSERT WITH CHECK (false)
    // (migration 20260327000057_user_consents.sql, line 29)
    // This rejects every PostgREST INSERT regardless of the caller's user_id,
    // forcing all consent writes through the record_consent() SECURITY DEFINER RPC.
    const { error } = await attackerClient.from('user_consents').insert({
      user_id: attackerUserId,
      document_type: 'terms_of_service',
      document_version: USER_CONSENTS_FORGED_VERSION,
      accepted: true,
    })
    // WITH CHECK (false) produces a 42501 permission-denied from PostgREST.
    expect(error).not.toBeNull()
    expect(error?.code).toBe('42501')

    // Non-vacuous: confirm no forged row landed via the service-role client.
    const { data: forged, error: checkErr } = await adminClient
      .from('user_consents')
      .select('id')
      .eq('user_id', attackerUserId)
      .eq('document_version', USER_CONSENTS_FORGED_VERSION)
    expect(checkErr).toBeNull()
    expect(forged?.length ?? -1).toBe(0)
  })

  test('AA: a student cannot read another student audit events via actor_id probe', async () => {
    // audit_read_own is `USING (actor_id = auth.uid())`, so a student must only
    // see their own audit rows. Seed a victim-owned audit row (idempotent;
    // audit_events is append-only and never cleaned), then probe as the attacker.
    const AA_MARKER = '[E2E_REDTEAM] audit-read-isolation'
    const { data: existing, error: existErr } = await adminClient
      .from('audit_events')
      .select('id')
      .eq('actor_id', victimUserId)
      .eq('event_type', 'student.login')
      .contains('metadata', { marker: AA_MARKER })
      .limit(1)
    expect(existErr).toBeNull()
    let victimEventId = existing?.[0]?.id
    if (!victimEventId) {
      const { data: inserted, error: insErr } = await adminClient
        .from('audit_events')
        .insert({
          organization_id: orgId,
          actor_id: victimUserId,
          actor_role: 'student',
          event_type: 'student.login',
          resource_type: 'user',
          resource_id: victimUserId,
          metadata: { marker: AA_MARKER },
        })
        .select('id')
        .single()
      expect(insErr).toBeNull()
      victimEventId = inserted?.id
    }
    expect(victimEventId).toBeTruthy()

    // The attacker probes for the victim's rows by actor_id → RLS filters them
    // out silently (0 rows), never leaking another student's audit trail.
    const { data: leaked, error: probeErr } = await attackerClient
      .from('audit_events')
      .select('id')
      .eq('actor_id', victimUserId)
    expect(probeErr).toBeNull()
    expect(leaked ?? []).toHaveLength(0)

    // Non-vacuous: the victim's row genuinely exists (admin can read it).
    const { data: confirm, error: confirmErr } = await adminClient
      .from('audit_events')
      .select('id')
      .eq('id', victimEventId)
      .single()
    expect(confirmErr).toBeNull()
    expect(confirm?.id).toBe(victimEventId)
  })
})
