/**
 * Red Team Spec: Audit Event Forgery
 *
 * Vector F (MEDIUM): A student attempts to INSERT a fake event into the
 * audit_events table — e.g., impersonating an admin action or poisoning the
 * audit trail with fabricated records.
 *
 * audit_events is declared append-only (no UPDATE, no DELETE) but the question
 * is whether students can INSERT arbitrary rows at all.
 *
 * Status: CONFIRMED GAP (to be verified) — students may be able to INSERT.
 * The fixme test documents the secure expectation. Once an INSERT RLS policy
 * restricting inserts to service-role/RPCs only is applied, remove test.fixme.
 */

import { expect, test } from '@playwright/test'
import { must } from '../helpers/narrow'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { USER_CONSENTS_FORGED_VERSION } from './helpers/seed-consent'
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

    // DESIRED: RLS should block this INSERT — students must not write audit events.
    // Currently this may succeed (gap). The test failing means the exploit works.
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

  test('student cannot UPDATE an existing audit event (append-only enforcement)', async () => {
    // Even if a student somehow knows an event ID, they must not be able to modify it.
    const { data: events, error: eventsErr } = await adminClient
      .from('audit_events')
      .select('id, metadata')
      .limit(1)
    expect(eventsErr).toBeNull()

    if (!events || events.length === 0) {
      // No events to target — skip (not a test failure, just no data)
      return
    }

    const target = must(events[0], 'audit event')
    const targetEventId = target.id
    const originalMetadata = target.metadata

    await attackerClient
      .from('audit_events')
      .update({ metadata: JSON.stringify({ tampered: true }) })
      .eq('id', targetEventId)

    // RLS USING(false) silently filters rows — PostgREST returns null error
    // but 0 rows affected. Verify the data was NOT actually modified.
    const { data: after, error: afterErr } = await adminClient
      .from('audit_events')
      .select('metadata')
      .eq('id', targetEventId)
      .single()
    expect(afterErr).toBeNull()
    expect(after?.metadata).toEqual(originalMetadata)
  })

  test('student cannot DELETE an audit event', async () => {
    const { data: events, error: eventsErr } = await adminClient
      .from('audit_events')
      .select('id')
      .limit(1)
    expect(eventsErr).toBeNull()

    if (!events || events.length === 0) {
      return
    }

    const targetEventId = must(events[0], 'audit event').id

    await attackerClient.from('audit_events').delete().eq('id', targetEventId)

    // RLS USING(false) silently filters rows — verify the row still exists
    const { data: after, error: afterErr } = await adminClient
      .from('audit_events')
      .select('id')
      .eq('id', targetEventId)
      .single()
    expect(afterErr).toBeNull()
    expect(after).not.toBeNull()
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
