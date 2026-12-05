/**
 * Red Team Vector QA: same-org instructor direct PostgREST reads of quiz_sessions and
 * student_responses (#1925, mig 20261203000100: instructors_read_sessions /
 * instructors_read_students require is_admin()).
 *
 * QA — a same-org instructor reads none of the victim's sessions or responses, filtered by id
 *      or unfiltered. Control: the same-org admin reads both through the same queries.
 * Hermetic: one ended victim session tagged with E2E_REDTEAM_STAFF_READS_MARKER, soft-deleted in afterEach. Victim
 * responses are the append-only seedVictimResponses rows.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_STAFF_READS_MARKER as MARKER } from './helpers/seed-markers'
import { seedVictimResponses } from './helpers/seed-responses'
import { seedRedTeamAdmin, seedRedTeamInstructor } from './helpers/seed-users'

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

async function directReads(client: Client, victimUserId: string, sessionId: string) {
  const byId = await client.from('quiz_sessions').select('id').eq('id', sessionId)
  const byStudent = await client.from('quiz_sessions').select('id').eq('student_id', victimUserId)
  const responses = await client
    .from('student_responses')
    .select('id')
    .eq('student_id', victimUserId)
    .limit(1)
  for (const r of [byId, byStudent, responses]) expect(r.error).toBeNull()
  return {
    byId: byId.data ?? [],
    byStudent: (byStudent.data ?? []).map((r) => r.id),
    responses: responses.data ?? [],
  }
}

test.describe('Red Team: staff direct reads of sessions and responses are admin-only (QA)', () => {
  test.afterEach(async () => {
    const { data, error } = await getAdminClient()
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`[QA] cleanup: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[QA] soft-deleted ${data?.length} session(s)`)
  })

  test('QA: a same-org instructor reads no victim session or response directly', async () => {
    const { victimUserId } = await seedVictimResponses()
    const orgAdmin = await seedRedTeamAdmin()
    const instructor = await seedRedTeamInstructor()
    expect(instructor.orgId).toBe(orgAdmin.orgId)

    const now = new Date().toISOString()
    const { data: session, error: insertErr } = await getAdminClient()
      .from('quiz_sessions')
      .insert({
        organization_id: orgAdmin.orgId,
        student_id: victimUserId,
        mode: 'mock_exam',
        total_questions: 1,
        time_limit_seconds: 3600,
        started_at: now,
        ended_at: now,
        config: { e2e_marker: MARKER },
      })
      .select('id')
      .single()
    if (insertErr || !session) throw new Error(`[QA] seed session: ${insertErr?.message}`)

    // CONTROL: the same-org admin reads the victim's session and responses.
    const adminClient = await createAuthenticatedClient(orgAdmin.email, orgAdmin.password)
    const asAdmin = await directReads(adminClient, victimUserId, session.id)
    expect(asAdmin.byId).toHaveLength(1)
    expect(asAdmin.byStudent).toContain(session.id)
    expect(asAdmin.responses).toHaveLength(1)

    const instructorClient = await createAuthenticatedClient(instructor.email, instructor.password)
    const asInstructor = await directReads(instructorClient, victimUserId, session.id)
    expect(asInstructor.byId).toEqual([])
    expect(asInstructor.byStudent).toEqual([])
    expect(asInstructor.responses).toEqual([])

    // Unfiltered: every visible row is the instructor's own.
    const all = await instructorClient.from('quiz_sessions').select('student_id')
    expect(all.error).toBeNull()
    for (const r of all.data ?? []) expect(r.student_id).toBe(instructor.instructorUserId)
    const allResp = await instructorClient.from('student_responses').select('student_id')
    expect(allResp.error).toBeNull()
    for (const r of allResp.data ?? []) expect(r.student_id).toBe(instructor.instructorUserId)
  })
})
