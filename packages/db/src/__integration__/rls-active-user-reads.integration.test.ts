import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { fixtureSuffix } from './fixture-suffix'
import { insertSession, type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'
import { createTestUser, getAuthenticatedClient } from './setup'

/**
 * #1607 / #1258: a deactivated user (users.deleted_at set) whose JWT is still
 * unexpired must read no student-owned rows. The API refuses that person before a row rule runs, so
 * the proof goes past the request check (`asPerson`).
 * Each deactivated-arm negative is paired with an active control on the same path, except AC6 (regression pin).
 */
const PASSWORD = 'test-pass-123'
const DEVICE = '11111111-1111-4111-8111-111111111111'

const OWNED_TABLES = [
  'quiz_sessions',
  'student_responses',
  'quiz_session_answers',
  'quiz_session_progress',
  'quiz_drafts',
  'flagged_questions',
  'fsrs_cards',
  'user_consents',
  'audit_events',
] as const

describe('RLS: student-owned reads require an active user', () => {
  let f: ProgressFixture
  let instructorId: string
  let instructor: SupabaseClient
  let adminUserId: string
  let sessionId: string
  const suffix = fixtureSuffix()

  async function setDeactivated(userId: string, deactivated: boolean) {
    const { error } = await f.admin
      .from('users')
      .update({ deleted_at: deactivated ? new Date().toISOString() : null })
      .eq('id', userId)
    expect(error).toBeNull()
  }

  async function seedOk(label: string, step: PromiseLike<{ error: { message: string } | null }>) {
    const { error } = await step
    expect(error?.message, `seed ${label}`).toBeUndefined()
  }

  beforeAll(async () => {
    f = await setupProgressFixture('actread')
    instructorId = await createTestUser({
      admin: f.admin,
      orgId: f.orgId,
      email: `instructor-actread-${suffix}@test.local`,
      password: PASSWORD,
      role: 'instructor',
    })
    instructor = await getAuthenticatedClient({
      email: `instructor-actread-${suffix}@test.local`,
      password: PASSWORD,
    })

    adminUserId = await createTestUser({
      admin: f.admin,
      orgId: f.orgId,
      email: `admin-actread-${suffix}@test.local`,
      password: PASSWORD,
      role: 'admin',
    })

    // Finished session with a score (feeds streak/profile stats), plus one row per owned table.
    sessionId = await insertSession({ f, mode: 'mock_exam', questionIds: f.mcIds.slice(0, 2) })
    await seedOk(
      'session finish',
      f.admin
        .from('quiz_sessions')
        .update({ ended_at: new Date().toISOString(), score_percentage: 100, correct_count: 1 })
        .eq('id', sessionId),
    )
    const q = f.mcIds[0]!
    await seedOk(
      'student_responses',
      f.admin.from('student_responses').insert({
        organization_id: f.orgId,
        student_id: f.studentId,
        question_id: q,
        session_id: sessionId,
        selected_option_id: 'a',
        is_correct: true,
        response_time_ms: 1000,
      }),
    )
    await seedOk(
      'quiz_session_answers',
      f.admin.from('quiz_session_answers').insert({
        session_id: sessionId,
        question_id: q,
        selected_option_id: 'a',
        is_correct: true,
        response_time_ms: 1000,
      }),
    )
    await seedOk(
      'quiz_session_progress',
      f.admin
        .from('quiz_session_progress')
        .insert({ session_id: sessionId, question_id: q, student_id: f.studentId }),
    )
    await seedOk(
      'quiz_drafts',
      f.admin
        .from('quiz_drafts')
        .insert({ student_id: f.studentId, organization_id: f.orgId, question_ids: [q] }),
    )
    await seedOk(
      'flagged_questions',
      f.admin.from('flagged_questions').insert({ student_id: f.studentId, question_id: q }),
    )
    await seedOk(
      'fsrs_cards',
      f.admin.from('fsrs_cards').insert({ student_id: f.studentId, question_id: q }),
    )
    await seedOk(
      'user_consents',
      f.admin.from('user_consents').insert({
        user_id: f.studentId,
        document_type: 'terms_of_service',
        document_version: 'v1',
        accepted: true,
      }),
    )
    await seedOk(
      'audit_events',
      f.admin.from('audit_events').insert({
        organization_id: f.orgId,
        actor_id: f.studentId,
        actor_role: 'student',
        event_type: 'login',
        resource_type: 'user',
      }),
    )
  })

  afterAll(async () => {
    const errors: string[] = []
    const run = async (
      label: string,
      step: () => PromiseLike<{ error: { message: string } | null }>,
    ) => {
      try {
        const { error } = await step()
        if (error) errors.push(`${label}: ${error.message}`)
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (f) {
      const admin = f.admin
      const studentId = f.studentId
      await run('restore student', () =>
        admin.from('users').update({ deleted_at: null }).eq('id', studentId),
      )
      await run('progress', () =>
        admin.from('quiz_session_progress').delete().eq('student_id', studentId),
      )
      await run('drafts', () => admin.from('quiz_drafts').delete().eq('student_id', studentId))
      await run('flags', () => admin.from('flagged_questions').delete().eq('student_id', studentId))
      await run('consents', () => admin.from('user_consents').delete().eq('user_id', studentId))
      if (instructorId) {
        await run('restore instructor', () =>
          admin.from('users').update({ deleted_at: null }).eq('id', instructorId),
        )
        await run('instructor users row', () => admin.from('users').delete().eq('id', instructorId))
        await run('instructor auth user', () => admin.auth.admin.deleteUser(instructorId))
      }
      if (adminUserId) {
        const oneRow = (r: { error: { message: string } | null; data: unknown[] | null }) => ({
          error: r.error ?? (r.data?.length === 1 ? null : { message: 'expected 1 row' }),
        })
        await run('restore admin', async () =>
          oneRow(
            await admin
              .from('users')
              .update({ deleted_at: null })
              .eq('id', adminUserId)
              .select('id'),
          ),
        )
        await run('admin users row', async () =>
          oneRow(await admin.from('users').delete().eq('id', adminUserId).select('id')),
        )
        await run('admin auth user', () => admin.auth.admin.deleteUser(adminUserId))
      }
      try {
        await f.teardown()
      } catch (e) {
        errors.push(`teardown: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  // AC4 (also AC2: helper true while active, false after deactivation)
  describe('AC4: student-owned tables', () => {
    it.each(OWNED_TABLES)(
      '%s: own row visible while active, hidden once deactivated',
      async (table) => {
        await setDeactivated(f.studentId, false)
        const active = await asPerson(f.studentId).rows(`SELECT * FROM ${table}`)
        expect(active.error).toBeNull()
        expect((active.data as unknown[]).length, `${table} active control`).toBeGreaterThanOrEqual(
          1,
        )

        await setDeactivated(f.studentId, true)
        const gone = await asPerson(f.studentId).rows(`SELECT * FROM ${table}`)
        expect(gone.error).toBeNull()
        expect(gone.data, `${table} deactivated`).toEqual([])
      },
    )
  })

  // AC5
  describe('AC5: #1258 RPCs', () => {
    it('get_student_streak: data while active, zero after deactivation', async () => {
      await setDeactivated(f.studentId, false)
      const active = await asPerson(f.studentId).rpc('get_student_streak')
      expect(active.error).toBeNull()
      const row = (active.data as Array<{ current_streak: number; best_streak: number }>)[0]
      expect(row?.best_streak).toBeGreaterThanOrEqual(1)

      await setDeactivated(f.studentId, true)
      const gone = await asPerson(f.studentId).rpc('get_student_streak')
      expect(gone.error).toBeNull()
      expect(gone.data).toEqual([{ current_streak: 0, best_streak: 0 }])
    })

    it('get_student_mastery_stats: correct counts while active, none after deactivation', async () => {
      await setDeactivated(f.studentId, false)
      const active = await asPerson(f.studentId).rpc('get_student_mastery_stats')
      expect(active.error).toBeNull()
      const rows = active.data as Array<{ correct: number | string }>
      expect(rows.some((r) => Number(r.correct) >= 1)).toBe(true)

      await setDeactivated(f.studentId, true)
      const gone = await asPerson(f.studentId).rpc('get_student_mastery_stats')
      expect(gone.error).toBeNull()
      expect(
        (gone.data as Array<{ correct: number | string }>).filter((r) => Number(r.correct) > 0),
      ).toEqual([])
    })

    it('get_student_last_practiced: rows while active, empty after deactivation', async () => {
      await setDeactivated(f.studentId, false)
      const active = await asPerson(f.studentId).rpc('get_student_last_practiced')
      expect(active.error).toBeNull()
      expect((active.data as unknown[]).length).toBeGreaterThanOrEqual(1)

      await setDeactivated(f.studentId, true)
      const gone = await asPerson(f.studentId).rpc('get_student_last_practiced')
      expect(gone.error).toBeNull()
      expect(gone.data).toEqual([])
    })

    async function subjectIdOfFixture(): Promise<string> {
      const { data, error } = await f.admin
        .from('questions')
        .select('subject_id')
        .eq('id', f.mcIds[0]!)
        .single()
      expect(error).toBeNull()
      return (data as { subject_id: string }).subject_id
    }

    // Regression pins: already true via questions.tenant_isolation; pass before execute.
    it('get_question_counts: rows while active, empty after deactivation (regression pin)', async () => {
      await setDeactivated(f.studentId, false)
      const active = await asPerson(f.studentId).rpc('get_question_counts', { p_status: 'active' })
      expect(active.error).toBeNull()
      expect((active.data as unknown[]).length).toBeGreaterThanOrEqual(1)

      await setDeactivated(f.studentId, true)
      const gone = await asPerson(f.studentId).rpc('get_question_counts', { p_status: 'active' })
      expect(gone.error).toBeNull()
      expect(gone.data).toEqual([])
    })

    it('get_filtered_question_counts: rows while active, empty after deactivation (regression pin)', async () => {
      const subjectId = await subjectIdOfFixture()
      const args = {
        p_subject_id: subjectId,
        p_topic_ids: null,
        p_subtopic_ids: null,
        p_filters: [],
        p_calc_mode: 'all',
      }
      await setDeactivated(f.studentId, false)
      const active = await asPerson(f.studentId).rpc('get_filtered_question_counts', args)
      expect(active.error).toBeNull()
      expect((active.data as unknown[]).length).toBeGreaterThanOrEqual(1)

      await setDeactivated(f.studentId, true)
      const gone = await asPerson(f.studentId).rpc('get_filtered_question_counts', args)
      expect(gone.error).toBeNull()
      expect(gone.data).toEqual([])
    })

    it('get_random_question_ids: ids while active, empty after deactivation (regression pin)', async () => {
      const subjectId = await subjectIdOfFixture()
      const args = {
        p_subject_id: subjectId,
        p_topic_ids: null,
        p_subtopic_ids: null,
        p_count: 5,
        p_filters: [],
        p_calc_mode: 'all',
      }
      await setDeactivated(f.studentId, false)
      const active = await asPerson(f.studentId).rpc('get_random_question_ids', args)
      expect(active.error).toBeNull()
      expect((active.data as unknown[]).length).toBeGreaterThanOrEqual(1)

      await setDeactivated(f.studentId, true)
      const gone = await asPerson(f.studentId).rpc('get_random_question_ids', args)
      expect(gone.error).toBeNull()
      expect(gone.data).toEqual([])
    })
  })

  // AC6: regression pin; passes before execute.
  it('AC6: deactivated caller is refused by claim/save_answer/save_position (regression pin)', async () => {
    await setDeactivated(f.studentId, false)
    const { data: started, error: startErr } = await asPerson(f.studentId).rpc(
      'start_quiz_session',
      {
        p_mode: 'quick_quiz',
        p_subject_id: null,
        p_topic_id: null,
        p_question_ids: f.mcIds.slice(0, 3),
      },
    )
    expect(startErr).toBeNull()
    expect(started).not.toBeNull()
    const sid = (started as { start_quiz_session: string }[])[0]?.start_quiz_session
    expect(sid).toBeDefined()
    await setDeactivated(f.studentId, true)

    const answer = await asPerson(f.studentId).rpc('save_quiz_answer', {
      p_session_id: sid,
      p_question_id: f.mcIds[1],
      p_answer: { selected_option_id: 'a' },
      p_time_spent_ms: 1000,
      p_device_id: DEVICE,
    })
    expect(answer.error?.message, 'save_quiz_answer').toContain('user_not_found_or_inactive')
    const position = await asPerson(f.studentId).rpc('save_quiz_position', {
      p_session_id: sid,
      p_current_index: 1,
      p_pinned_question_ids: [],
      p_device_id: DEVICE,
    })
    expect(position.error?.message, 'save_quiz_position').toContain('user_not_found_or_inactive')
    const claim = await asPerson(f.studentId).rpc('claim_quiz_session', {
      p_session_id: sid,
      p_device_id: DEVICE,
    })
    expect(claim.error?.message, 'claim_quiz_session').toContain('user_not_found_or_inactive')
  })

  // AC7 (#1925: org-wide direct reads are admin-only)
  describe('AC7: staff direct reads', () => {
    it('active admin reads org student sessions and responses; deactivated admin reads none', async () => {
      await setDeactivated(adminUserId, false)
      const own = asPerson(adminUserId)
      const read = async () => ({
        sessions: await own.rows('SELECT id FROM quiz_sessions'),
        responses: await own.rows('SELECT student_id FROM student_responses'),
      })
      const active = await read()
      expect(active.sessions.data).toContainEqual({ id: sessionId })
      expect(active.responses.data).toContainEqual({ student_id: f.studentId })

      await setDeactivated(adminUserId, true)
      const gone = await read()
      expect(gone.sessions).toEqual({ data: [], error: null })
      expect(gone.responses).toEqual({ data: [], error: null })
      await setDeactivated(adminUserId, false)
    })

    it('active instructor reads no org student sessions or responses directly', async () => {
      await setDeactivated(instructorId, false)
      const self = await instructor.from('users').select('id').eq('id', instructorId)
      expect(self.error).toBeNull()
      expect(self.data).toEqual([{ id: instructorId }])
      const sessions = await instructor.from('quiz_sessions').select('id').eq('id', sessionId)
      expect(sessions.error).toBeNull()
      expect(sessions.data).toEqual([])
      const responses = await instructor
        .from('student_responses')
        .select('id')
        .eq('student_id', f.studentId)
      expect(responses.error).toBeNull()
      expect(responses.data).toEqual([])
    })
  })

  // AC8
  it('AC8: active student reads own session through SECURITY DEFINER get_quiz_progress', async () => {
    await setDeactivated(f.studentId, false)
    const { data, error } = await asPerson(f.studentId).rpc('get_quiz_progress', {
      p_session_id: sessionId,
    })
    expect(error).toBeNull()
    expect(data).toEqual([{ get_quiz_progress: expect.anything() }])
  })
})
