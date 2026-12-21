/**
 * Red Team Vector SJ: the three student report readers refuse a deleted session.
 *
 * Attack: the owner of a completed session calls get_report_correct_options, get_report_answer_keys
 * and get_report_explanations directly with the id of that session after it is deleted.
 * Expected: 'Session not found, not owned, or not completed' and no rows.
 * Control: before the delete, the same client reads the exact keys and explanations of the same
 * session. Only quiz_sessions.deleted_at changes between the two reads.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { cleanupFixtures, createFixtureTracker } from './helpers/cleanup'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_SJ_MARKER } from './helpers/seed-markers'
import { seedRedTeamUsers, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

const REFUSED = /session not found, not owned, or not completed/i

const SHORT_ANSWERS = [
  {
    question_number: `${E2E_REDTEAM_SJ_MARKER} one`,
    canonical_answer: 'cleared to land',
    explanation_text: 'SJ explanation one',
  },
  {
    question_number: `${E2E_REDTEAM_SJ_MARKER} two`,
    canonical_answer: 'hold short',
    explanation_text: 'SJ explanation two',
  },
]
const FIXTURE_NUMBERS = SHORT_ANSWERS.map((q) => q.question_number)

test.describe('Red Team: report readers on a deleted session (Vector SJ)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let victimClient: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let victimUserId: string
  let orgId: string
  const tracker = createFixtureTracker()

  const deleteFixtureQuestions = async () => {
    const { data, error } = await admin
      .from('questions')
      .update({ deleted_at: new Date().toISOString() })
      .in('question_number', FIXTURE_NUMBERS)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`SJ questions cleanup: ${error.message}`)
    if ((data?.length ?? 0) > 0)
      console.log(`[cleanup] soft-deleted ${data?.length} SJ question(s)`)
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    await deleteFixtureQuestions()
    const seeded = await seedRedTeamUsers()
    victimUserId = seeded.victimUserId
    orgId = seeded.orgId
    victimClient = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    for (const step of [() => cleanupFixtures(admin, tracker), deleteFixtureQuestions]) {
      try {
        await step()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  /** Two short_answer fixtures plus one seeded multiple-choice question. */
  async function seedQuestions() {
    const { data: mc, error: mcErr } = await admin
      .from('questions')
      .select(
        'id, bank_id, subject_id, topic_id, subtopic_id, created_by, correct_option_id, explanation_text',
      )
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id')
      .limit(1)
      .single()
    if (mcErr || !mc) throw new Error(`SJ mc question: ${mcErr?.message}`)
    const { data: sa, error: saErr } = await admin
      .from('questions')
      .insert(
        SHORT_ANSWERS.map((q) => ({
          ...q,
          organization_id: orgId,
          bank_id: mc.bank_id,
          subject_id: mc.subject_id,
          topic_id: mc.topic_id,
          subtopic_id: mc.subtopic_id,
          created_by: mc.created_by,
          question_text: `${q.question_number} fixture`,
          question_type: 'short_answer',
          difficulty: 'medium',
          status: 'active',
          options: [],
          correct_option_id: null,
          accepted_synonyms: [],
          dialog_template: null,
          blanks_config: [],
        })),
      )
      .select('id, canonical_answer, explanation_text')
    if (saErr || !sa) throw new Error(`SJ short_answer questions: ${saErr?.message}`)
    expect(sa).toHaveLength(SHORT_ANSWERS.length)
    return { mc, sa }
  }

  async function seedCompletedSession(questions: Awaited<ReturnType<typeof seedQuestions>>) {
    const { mc, sa } = questions
    const questionIds = [mc.id, ...sa.map((q) => q.id)]
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: victimUserId,
        mode: 'quick_quiz',
        subject_id: mc.subject_id,
        config: { question_ids: questionIds, e2e_marker: E2E_REDTEAM_SJ_MARKER },
        total_questions: questionIds.length,
        started_at: new Date(Date.now() - 60_000).toISOString(),
        ended_at: new Date().toISOString(),
        score_percentage: 100,
        correct_count: questionIds.length,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`SJ session: ${error?.message}`)
    tracker.sessions.add(data.id)
    const { error: answersErr } = await admin.from('quiz_session_answers').insert([
      {
        session_id: data.id,
        question_id: mc.id,
        selected_option_id: mc.correct_option_id,
        response_text: null,
        is_correct: true,
        response_time_ms: 1000,
      },
      ...sa.map((q) => ({
        session_id: data.id,
        question_id: q.id,
        selected_option_id: null,
        response_text: q.canonical_answer,
        is_correct: true,
        response_time_ms: 1000,
      })),
    ])
    if (answersErr) throw new Error(`SJ answers: ${answersErr.message}`)
    return data.id as string
  }

  test('SJ: the owner reads no key and no explanation from a deleted session', async () => {
    const questions = await seedQuestions()
    const { mc, sa } = questions
    const sessionId = await seedCompletedSession(questions)
    const args = { p_session_id: sessionId }

    // CONTROL: the live session returns its exact keys and explanations to the same client.
    const options = await victimClient.rpc('get_report_correct_options', args)
    expect(options.error).toBeNull()
    expect(options.data).toHaveLength(3)
    expect(options.data).toContainEqual({
      question_id: mc.id,
      correct_option_id: mc.correct_option_id,
    })
    expect(mc.correct_option_id).toMatch(/^[a-d]$/)

    const keys = await victimClient.rpc('get_report_answer_keys', args)
    expect(keys.error).toBeNull()
    expect(keys.data).toHaveLength(2)
    expect(keys.data).toEqual(
      expect.arrayContaining(
        sa.map((q) => ({
          question_id: q.id,
          question_type: 'short_answer',
          blank_index: null,
          answer_key: q.canonical_answer,
        })),
      ),
    )

    const explanations = await victimClient.rpc('get_report_explanations', args)
    expect(explanations.error).toBeNull()
    expect(explanations.data).toHaveLength(3)
    expect(explanations.data).toEqual(
      expect.arrayContaining(
        sa.map((q) => ({
          question_id: q.id,
          explanation_text: q.explanation_text,
          explanation_image_url: null,
        })),
      ),
    )

    const deleted = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', sessionId)
      .is('deleted_at', null)
      .select('id')
    expect(deleted.error).toBeNull()
    expect(deleted.data).toEqual([{ id: sessionId }])

    for (const rpc of [
      'get_report_correct_options',
      'get_report_answer_keys',
      'get_report_explanations',
    ]) {
      const { data, error } = await victimClient.rpc(rpc, args)
      expect(error?.message ?? '', rpc).toMatch(REFUSED)
      expect(data, rpc).toBeNull()
    }
  })
})
