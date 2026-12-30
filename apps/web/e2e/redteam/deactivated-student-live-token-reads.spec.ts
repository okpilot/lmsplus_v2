/**
 * Red Team Spec — Vectors JU, JV (#1607, mig 20261025000100): a deactivated student
 * (users.deleted_at, as toggle-student-status does it) replays an old access token at PostgREST.
 *
 *   JU  direct SELECT on every `<table>_select_active_caller` table (own rows, plain and
 *       HEAD count=exact) is refused with `sign_in_ended`. The row rules give 0 rows too, past the
 *       request check (`asPerson`).
 *   JV  the same for the SECURITY INVOKER readers: get_discovery_counts → [],
 *       get_student_streak → {0,0}.
 *
 * CONTROL: the same paths, before the deactivation, read >=1 own row per table and non-zero RPC
 * output. After the restore a new sign-in reads them.
 *
 * Hermetic (code-style.md §7): dedicated throwaway student (E2E_REDTEAM_JU_STUDENT_EMAIL).
 * quiz_sessions / flagged_questions / course_enrolments soft-deleted (one soft-deleted course_enrolments row per run; one soft-deleted student_group + student_group_members row per run); quiz_drafts, quiz_session_progress, fsrs_cards
 * removed by service-role test teardown (mirrors packages/db/src/__integration__/cleanup.ts). student_responses,
 * quiz_session_answers, audit_events, user_consents are append-only: one row per run, left.
 *
 * Status: Expected to PASS.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { asPerson } from '../../../../packages/db/src/__integration__/as-person'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import {
  E2E_REDTEAM_JU_MARKER,
  E2E_REDTEAM_JU_STUDENT_EMAIL,
  E2E_REDTEAM_JU_STUDENT_PASSWORD,
} from './helpers/seed-markers'

const PPL_A_ID = 'c0a5e000-0000-4000-8000-000000000001'

const OWNED = [
  ['quiz_sessions', 'student_id'],
  ['student_responses', 'student_id'],
  ['quiz_session_answers', 'session_id'],
  ['quiz_session_progress', 'student_id'],
  ['quiz_drafts', 'student_id'],
  ['flagged_questions', 'student_id'],
  ['fsrs_cards', 'student_id'],
  ['user_consents', 'user_id'],
  ['course_enrolments', 'user_id'],
  ['student_group_members', 'user_id'],
  ['audit_events', 'actor_id'],
] as const

type Admin = ReturnType<typeof getAdminClient>
type Result = { error: { message: string } | null }

test.describe('Red Team: deactivated student live-token reads (JU, JV)', () => {
  test.setTimeout(120_000)

  let admin: Admin
  let orgId: string
  let studentId: string
  let qId: string
  let groupId: string | null = null
  let deactivated = false

  const ok = async (label: string, p: PromiseLike<Result>) => {
    const { error } = await p
    if (error) throw new Error(`${label}: ${error.message}`)
  }

  const setDeactivated = async (on: boolean) => {
    if (on) deactivated = true
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: on ? new Date().toISOString() : null })
      .eq('id', studentId)
      .select('id')
    if (error) throw new Error(`users.deleted_at(${on}): ${error.message}`)
    if ((data?.length ?? 0) === 0) throw new Error(`users.deleted_at(${on}): 0 rows`)
    if (!on) deactivated = false
  }

  const seed = async (sid: string) => {
    const ended = new Date().toISOString()
    await ok(
      'session finish',
      admin
        .from('quiz_sessions')
        .update({ ended_at: ended, score_percentage: 100, correct_count: 1 })
        .eq('id', sid),
    )
    await ok(
      'student_responses',
      admin.from('student_responses').insert({
        organization_id: orgId,
        student_id: studentId,
        question_id: qId,
        session_id: sid,
        selected_option_id: 'a',
        is_correct: true,
        response_time_ms: 1000,
      }),
    )
    await ok(
      'quiz_session_answers',
      admin.from('quiz_session_answers').insert({
        session_id: sid,
        question_id: qId,
        selected_option_id: 'a',
        is_correct: true,
        response_time_ms: 1000,
      }),
    )
    await ok(
      'quiz_session_progress',
      admin
        .from('quiz_session_progress')
        .insert({ session_id: sid, question_id: qId, student_id: studentId }),
    )
    await ok(
      'quiz_drafts',
      admin.from('quiz_drafts').insert({
        student_id: studentId,
        organization_id: orgId,
        question_ids: [qId],
        session_config: { e2e_marker: E2E_REDTEAM_JU_MARKER },
      }),
    )
    await ok(
      'flagged_questions',
      admin
        .from('flagged_questions')
        .upsert({ student_id: studentId, question_id: qId, deleted_at: null }),
    )
    await ok(
      'fsrs_cards',
      admin
        .from('fsrs_cards')
        .upsert(
          { student_id: studentId, question_id: qId },
          { onConflict: 'student_id,question_id' },
        ),
    )
    const consent = await admin
      .from('user_consents')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', studentId)
      .eq('document_version', E2E_REDTEAM_JU_MARKER)
    if (consent.error) throw new Error(`consent probe: ${consent.error.message}`)
    if ((consent.count ?? 0) === 0)
      await ok(
        'user_consents',
        admin.from('user_consents').insert({
          user_id: studentId,
          document_type: 'terms_of_service',
          document_version: E2E_REDTEAM_JU_MARKER,
          accepted: true,
        }),
      )
    const enrolment = await admin
      .from('course_enrolments')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', studentId)
      .eq('course_id', PPL_A_ID)
      .is('deleted_at', null)
    if (enrolment.error) throw new Error(`enrolment probe: ${enrolment.error.message}`)
    if ((enrolment.count ?? 0) === 0)
      await ok(
        'course_enrolments',
        admin
          .from('course_enrolments')
          .insert({ organization_id: orgId, user_id: studentId, course_id: PPL_A_ID }),
      )
    const { data: grp, error: grpErr } = await admin
      .from('student_groups')
      .insert({ organization_id: orgId, name: `${E2E_REDTEAM_JU_MARKER}-${Date.now()}` })
      .select('id')
      .single()
    if (grpErr || typeof grp?.id !== 'string') throw new Error(`student_groups: ${grpErr?.message}`)
    groupId = grp.id
    await ok(
      'student_group_members',
      admin
        .from('student_group_members')
        .insert({ organization_id: orgId, group_id: grp.id, user_id: studentId }),
    )
    await ok(
      'audit_events',
      admin.from('audit_events').insert({
        organization_id: orgId,
        actor_id: studentId,
        actor_role: 'student',
        event_type: 'student.login',
        resource_type: 'session',
        metadata: { e2e_marker: E2E_REDTEAM_JU_MARKER },
      }),
    )
  }

  /** Own-row counts per table, plain SELECT and HEAD count=exact, as the given client. */
  const readAll = async (client: SupabaseClient, sid: string) => {
    const out: Record<string, { rows: number; count: number }> = {}
    for (const [table, col] of OWNED) {
      const key = col === 'session_id' ? sid : studentId
      const plain = await client.from(table).select('*').eq(col, key)
      expect(plain.error, `${table} select`).toBeNull()
      const head = await client.from(table).select('*', { count: 'exact', head: true }).eq(col, key)
      expect(head.error, `${table} head`).toBeNull()
      out[table] = { rows: plain.data?.length ?? 0, count: head.count ?? -1 }
    }
    return out
  }

  /** Each read of `readAll` and `readRpcs` with the token is refused. */
  const expectRefused = async (client: SupabaseClient, sid: string) => {
    for (const [table, col] of OWNED) {
      const key = col === 'session_id' ? sid : studentId
      const plain = await client.from(table).select('*').eq(col, key)
      expect(plain.error?.code, `${table} select`).toBe('sign_in_ended')
      const head = await client.from(table).select('*', { count: 'exact', head: true }).eq(col, key)
      expect(head.status, `${table} head`).toBe(401)
      expect(head.count, `${table} head`).toBeNull()
    }
    for (const fn of ['get_discovery_counts', 'get_student_streak'])
      expect((await client.rpc(fn)).error?.code, fn).toBe('sign_in_ended')
  }

  /** Own-row counts per table, past the request check. */
  const readByRowRules = async (sid: string) => {
    const out: Record<string, number> = {}
    for (const [table, col] of OWNED) {
      const key = col === 'session_id' ? sid : studentId
      const { data, error } = await asPerson(studentId).rows(
        `SELECT 1 FROM ${table} WHERE ${col} = '${key}'`,
      )
      expect(error, `${table} row rules`).toBeNull()
      out[table] = (data as unknown[]).length
    }
    return out
  }

  const readRpcs = async (client: Pick<SupabaseClient, 'rpc'>) => {
    const dc = await client.rpc('get_discovery_counts')
    expect(dc.error).toBeNull()
    const streak = await client.rpc('get_student_streak')
    expect(streak.error).toBeNull()
    const dcRows = (dc.data ?? []) as Array<{
      n_flagged: number | string
      n_unseen: number | string
      n_all: number | string
    }>
    const s = ((streak.data ?? []) as Array<{ best_streak: number }>)[0]
    return {
      dcRows: dcRows.length,
      dcFlagged: dcRows.reduce((n, r) => n + Number(r.n_flagged), 0),
      dcSeen: dcRows.reduce((n, r) => n + Number(r.n_all) - Number(r.n_unseen), 0),
      bestStreak: s?.best_streak ?? -1,
    }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    studentId = await upsertUser(
      admin,
      E2E_REDTEAM_JU_STUDENT_EMAIL,
      E2E_REDTEAM_JU_STUDENT_PASSWORD,
      orgId,
    )
    // A prior aborted run may have left the student deactivated.
    await setDeactivated(false)
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('organization_id', orgId)
      .eq('status', 'active')
      .eq('question_type', 'multiple_choice')
      .is('deleted_at', null)
      .order('id')
      .limit(1)
    if (error) throw new Error(`beforeAll questions: ${error.message}`)
    const id = data?.[0]?.id
    if (typeof id !== 'string') throw new Error('need 1 active MC question')
    qId = id
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const step = async (
      label: string,
      fn: () => PromiseLike<Result & { data?: unknown[] | null }>,
    ) => {
      try {
        const { error, data } = await fn()
        if (error) errors.push(`${label}: ${error.message}`)
        else if ((data?.length ?? 0) > 0) console.log(`[cleanup] ${label}: ${data?.length} row(s)`)
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (deactivated)
      await step('restore', async () => {
        await setDeactivated(false)
        return { error: null }
      })
    await step('progress (service-role test teardown)', () =>
      admin.from('quiz_session_progress').delete().eq('student_id', studentId).select('student_id'),
    )
    await step('fsrs_cards (service-role test teardown)', () =>
      admin
        .from('fsrs_cards')
        .delete()
        .eq('student_id', studentId)
        .eq('question_id', qId)
        .select('id'),
    )
    await step('drafts (hard-delete by design, docs/database.md)', () =>
      admin
        .from('quiz_drafts')
        .delete()
        .eq('session_config->>e2e_marker', E2E_REDTEAM_JU_MARKER)
        .select('id'),
    )
    await step('flags', () =>
      admin
        .from('flagged_questions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('student_id', studentId)
        .is('deleted_at', null)
        .select('student_id'),
    )
    await step('sessions', () =>
      admin
        .from('quiz_sessions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('config->>e2e_marker', E2E_REDTEAM_JU_MARKER)
        .is('deleted_at', null)
        .select('id'),
    )
    await step('student_group_members', () =>
      admin
        .from('student_group_members')
        .update({ deleted_at: new Date().toISOString(), deleted_by: studentId })
        .eq('user_id', studentId)
        .is('deleted_at', null)
        .select('id'),
    )
    await step('student_groups', async () => {
      if (groupId === null) return { error: null }
      const id = groupId
      groupId = null
      return admin
        .from('student_groups')
        .update({ deleted_at: new Date().toISOString(), deleted_by: studentId })
        .eq('id', id)
        .is('deleted_at', null)
        .select('id')
    })
    await step('course_enrolments', () =>
      admin
        .from('course_enrolments')
        .update({ deleted_at: new Date().toISOString(), deleted_by: studentId })
        .eq('user_id', studentId)
        .is('deleted_at', null)
        .select('id'),
    )
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test('JU/JV: a soft-deleted student with an old token reads no own rows', async () => {
    const client = await createAuthenticatedClient(
      E2E_REDTEAM_JU_STUDENT_EMAIL,
      E2E_REDTEAM_JU_STUDENT_PASSWORD,
    )
    const { data: s, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'quick_quiz',
        total_questions: 1,
        config: { question_ids: [qId], e2e_marker: E2E_REDTEAM_JU_MARKER },
      })
      .select('id')
      .single()
    if (error || typeof s?.id !== 'string') throw new Error(`seed session: ${error?.message}`)
    await seed(s.id)

    // CONTROL (before): every table yields own rows; RPCs see student data.
    const before = await readAll(client, s.id)
    for (const [table] of OWNED) {
      expect(before[table]?.rows, `${table} active rows`).toBeGreaterThanOrEqual(1)
      expect(before[table]?.count, `${table} active count`).toBeGreaterThanOrEqual(1)
    }
    const rpcBefore = await readRpcs(client)
    expect(rpcBefore.dcFlagged).toBeGreaterThanOrEqual(1)
    expect(rpcBefore.dcSeen).toBeGreaterThanOrEqual(1)
    expect(rpcBefore.bestStreak).toBeGreaterThanOrEqual(1)
    const rulesBefore = await readByRowRules(s.id)
    for (const [table] of OWNED) expect(rulesBefore[table], table).toBeGreaterThanOrEqual(1)
    const past = asPerson(studentId) as unknown as Pick<SupabaseClient, 'rpc'>
    expect(await readRpcs(past)).toEqual(rpcBefore)

    // ATTACK: same token after the soft-delete.
    await setDeactivated(true)
    await expectRefused(client, s.id)
    const during = await readByRowRules(s.id)
    for (const [table] of OWNED) expect(during[table], `${table} deactivated`).toBe(0)
    const rpcDuring = await readRpcs(past)
    expect(rpcDuring).toEqual({
      dcRows: 0,
      dcFlagged: 0,
      dcSeen: 0,
      bestStreak: 0,
    })

    // CONTROL (after): restore → a new sign-in reads again.
    await setDeactivated(false)
    const restored = await createAuthenticatedClient(
      E2E_REDTEAM_JU_STUDENT_EMAIL,
      E2E_REDTEAM_JU_STUDENT_PASSWORD,
    )
    const after = await readAll(restored, s.id)
    for (const [table] of OWNED) {
      expect(after[table]?.rows, `${table} restored rows`).toBeGreaterThanOrEqual(1)
    }
    expect((await readRpcs(restored)).dcFlagged).toBeGreaterThanOrEqual(1)
  })
})
