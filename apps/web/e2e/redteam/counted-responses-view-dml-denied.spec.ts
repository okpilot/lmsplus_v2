/**
 * Red Team Vector PM: direct PostgREST DML through public.counted_student_responses
 * (mig 20261130000850). The view is auto-updatable (information_schema.views
 * is_updatable = YES, is_insertable_into = YES); the SELECT-only grant to authenticated
 * is the barrier.
 *
 * PM1 — the owning student's INSERT through the view → 42501 permission denied for view.
 * PM2 — the owning student's UPDATE of an own row through the view → 42501, row unchanged.
 * PM3 — the owning student's DELETE of an own row through the view → 42501, row survives.
 * PM4 — a same-org admin's UPDATE of a student's row through the view → 42501, row unchanged.
 * Control: the same clients SELECT the target row through the view (reachable, non-empty).
 * Spec creates no rows: seedVictimResponses rows are append-only persistent seed.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedVictimResponses } from './helpers/seed-responses'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedRedTeamAdmin,
  seedRedTeamStudent,
} from './helpers/seed-users'

const VIEW = 'counted_student_responses'
const DENIED = /permission denied for view counted_student_responses/i

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>
type Row = { id: string; student_id: string; question_id: string; is_correct: boolean }

test.describe('Red Team: counted_student_responses DML denied (Vector PM)', () => {
  let victimUserId: string
  let victimClient: Client
  let sameOrgAdminClient: Client
  let target: Row
  const admin = getAdminClient()

  async function baseRow(id: string) {
    const { data, error } = await admin
      .from('student_responses')
      .select('id, student_id, question_id, is_correct')
      .eq('id', id)
    expect(error).toBeNull()
    return (data ?? []) as Row[]
  }

  async function viewRow(client: Client, id: string) {
    const { data, error } = await client
      .from(VIEW)
      .select('id, student_id, question_id, is_correct')
      .eq('id', id)
    expect(error).toBeNull()
    return (data ?? []) as Row[]
  }

  test.beforeAll(async () => {
    await seedVictimResponses()
    const victim = await seedRedTeamStudent()
    victimUserId = victim.victimUserId
    await seedRedTeamAdmin()
    victimClient = await createAuthenticatedClient(victim.email, victim.password)
    sameOrgAdminClient = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    const { data, error } = await victimClient
      .from(VIEW)
      .select('id, student_id, question_id, is_correct')
      .eq('student_id', victimUserId)
      .order('id')
      .limit(1)
    expect(error).toBeNull()
    expect(data?.length).toBe(1)
    target = (data as Row[])[0] as Row
  })

  test('control: owner and same-org admin read the target row through the view', async () => {
    expect(await viewRow(victimClient, target.id)).toEqual([target])
    expect(await viewRow(sameOrgAdminClient, target.id)).toEqual([target])
    expect(await baseRow(target.id)).toEqual([target])
  })

  test('PM1: owner INSERT through the view is denied', async () => {
    const { count: before } = await admin
      .from('student_responses')
      .select('id', { head: true, count: 'exact' })
      .eq('student_id', victimUserId)
    const { data, error } = await victimClient.from(VIEW).insert({
      student_id: victimUserId,
      question_id: target.question_id,
      is_correct: true,
    })
    expect(error?.code).toBe('42501')
    expect(error?.message).toMatch(DENIED)
    expect(data).toBeNull()
    const { count: after } = await admin
      .from('student_responses')
      .select('id', { head: true, count: 'exact' })
      .eq('student_id', victimUserId)
    expect(after).toBe(before)
  })

  test('PM2: owner UPDATE of an own row through the view is denied', async () => {
    const { data, error } = await victimClient
      .from(VIEW)
      .update({ is_correct: !target.is_correct })
      .eq('id', target.id)
      .select('id')
    expect(error?.code).toBe('42501')
    expect(error?.message).toMatch(DENIED)
    expect(data).toBeNull()
    expect(await baseRow(target.id)).toEqual([target])
  })

  test('PM3: owner DELETE of an own row through the view is denied', async () => {
    const { data, error } = await victimClient.from(VIEW).delete().eq('id', target.id).select('id')
    expect(error?.code).toBe('42501')
    expect(error?.message).toMatch(DENIED)
    expect(data).toBeNull()
    expect(await baseRow(target.id)).toEqual([target])
  })

  test('PM4: same-org admin UPDATE of a student row through the view is denied', async () => {
    const { data, error } = await sameOrgAdminClient
      .from(VIEW)
      .update({ is_correct: !target.is_correct })
      .eq('id', target.id)
      .select('id')
    expect(error?.code).toBe('42501')
    expect(error?.message).toMatch(DENIED)
    expect(data).toBeNull()
    expect(await baseRow(target.id)).toEqual([target])
  })
})
