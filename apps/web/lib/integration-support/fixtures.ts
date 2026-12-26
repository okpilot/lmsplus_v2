// Session fixtures for the app-layer integration tests. They call the real RPCs as the signed-in
// student: use the client of getAuthenticatedClient(). The service-role client has no auth.uid(),
// so the RPCs refuse it.
//
// With a subjectId or topicId, the questions must be seeded under that subject and topic, or
// start_quiz_session raises invalid_question_ids. Pass null for questions of different subjects.
import type { getAuthenticatedClient } from '@/lib/integration-support/harness'

type StudentClient = Awaited<ReturnType<typeof getAuthenticatedClient>>

const SEED_DEVICE = '11111111-1111-4111-8111-111111111111' // practice: no claim, any uuid

/** Save the answer sequence for one session: 'b' (correct) for the first
 *  `correctCount` questions, 'a' (wrong) for the rest. Throws on the first error. */
async function saveAnswerSequence(opts: {
  studentClient: StudentClient
  sessionId: string
  questionIds: string[]
  correctCount: number
}): Promise<void> {
  const { studentClient, sessionId, questionIds, correctCount } = opts
  for (let i = 0; i < questionIds.length; i++) {
    const { error: saveErr } = await studentClient.rpc('save_quiz_answer', {
      p_session_id: sessionId,
      p_question_id: questionIds[i],
      p_answer: { selected_option_id: i < correctCount ? 'b' : 'a' },
      p_time_spent_ms: 2000,
      p_device_id: SEED_DEVICE,
    })
    if (saveErr) {
      throw new Error(`seedCompletedSession save_quiz_answer[${i}]: ${saveErr.message}`)
    }
  }
}

/**
 * Produces one finished quiz session with the real RPCs: start, one save per question, finish.
 * `scorePercentage` is the value from the database: a value computed in JavaScript can round
 * differently.
 */
export async function seedCompletedSession(opts: {
  studentClient: StudentClient
  questionIds: string[] // from seedQuestions; correct_option_id === 'b'
  correctCount: number // first N answers 'b' (correct), rest 'a' (wrong)
  totalCount?: number // default questionIds.length; must be <= questionIds.length
  subjectId?: string | null // forwarded to start_quiz_session p_subject_id
  topicId?: string | null // forwarded to p_topic_id
}): Promise<{
  sessionId: string
  totalQuestions: number
  correctCount: number
  scorePercentage: number
}> {
  const { studentClient, questionIds, correctCount } = opts
  const totalCount = opts.totalCount ?? questionIds.length
  if (totalCount > questionIds.length) {
    throw new Error(
      `seedCompletedSession: totalCount (${totalCount}) exceeds questionIds.length (${questionIds.length})`,
    )
  }
  const qIds = questionIds.slice(0, totalCount)

  const { sessionId } = await seedOpenSession({
    studentClient,
    questionIds: qIds,
    subjectId: opts.subjectId ?? null,
    topicId: opts.topicId ?? null,
  })

  await saveAnswerSequence({
    studentClient,
    sessionId,
    questionIds: qIds,
    correctCount,
  })

  const { data: finishData, error: finishErr } = await studentClient.rpc('finish_quiz_session', {
    p_session_id: sessionId,
    p_device_id: SEED_DEVICE,
  })
  if (finishErr) {
    throw new Error(`seedCompletedSession finish_quiz_session: ${finishErr.message}`)
  }

  // finish_quiz_session returns one jsonb object; pair the shape cast with a runtime guard
  // (code-style §5) so a future RPC contract break surfaces as a clear error rather than
  // Number(undefined) → NaN.
  if (
    typeof finishData !== 'object' ||
    finishData === null ||
    Array.isArray(finishData) ||
    !('total_questions' in finishData) ||
    !('correct_count' in finishData) ||
    !('score_percentage' in finishData)
  ) {
    throw new TypeError('seedCompletedSession: finish_quiz_session returned an unexpected shape')
  }
  const { total_questions, correct_count, score_percentage } = finishData as {
    total_questions: number
    correct_count: number
    score_percentage: number | string
  }

  return {
    sessionId,
    totalQuestions: total_questions,
    correctCount: correct_count,
    scorePercentage: Number(score_percentage),
  }
}

/**
 * Drive start_quiz_session as the authenticated student to produce one OPEN
 * (not yet completed) quiz session, for lifecycle tests that act on an
 * in-progress session (submit / check / finish).
 * seedCompletedSession builds on this (then saves + finishes). Same
 * subject/topic CONTRACT as the file header. Returns the session id.
 */
export async function seedOpenSession(opts: {
  studentClient: StudentClient
  questionIds: string[] // from seedQuestions; correct_option_id === 'b'
  subjectId?: string | null // forwarded to start_quiz_session p_subject_id
  topicId?: string | null // forwarded to p_topic_id
}): Promise<{ sessionId: string }> {
  const { studentClient, questionIds } = opts
  const subjectId = opts.subjectId ?? null
  const topicId = opts.topicId ?? null

  // A student can have one active session (uq_one_active_session_per_student), so a second start
  // raises `another_session_active`. This helper does not clear an old session: that would hide a
  // test that expects the error. A test file that uses one student again calls clearActiveSessions
  // (harness.ts) itself.
  const { data: sessionId, error: startErr } = await studentClient.rpc('start_quiz_session', {
    p_mode: 'quick_quiz',
    p_subject_id: subjectId,
    p_topic_id: topicId,
    p_question_ids: questionIds,
  })
  if (startErr) throw new Error(`seedOpenSession start_quiz_session: ${startErr.message}`)
  // Runtime type guard (code-style §5): narrow the scalar RPC reply to string (cast
  // unnecessary). Bare `typeof` matches the sibling guards in packages/db __integration__.
  if (typeof sessionId !== 'string') {
    throw new TypeError('seedOpenSession: start_quiz_session returned no/invalid session id')
  }

  return { sessionId }
}

/**
 * Produces finished sessions for one student on the same questions, and returns their ids in the
 * order of creation. `correctCounts` sets the number of correct answers of each session; its length
 * must equal `count`. Without it all answers are correct.
 */
export async function seedCompletedSessions(opts: {
  studentClient: StudentClient
  questionIds: string[]
  count: number
  correctCounts?: number[] // length must === count when provided
  subjectId?: string | null
  topicId?: string | null
}): Promise<string[]> {
  const { studentClient, questionIds, count } = opts
  const correctCounts =
    opts.correctCounts ?? Array.from({ length: count }, () => questionIds.length)
  if (correctCounts.length !== count) {
    throw new Error(
      `seedCompletedSessions: correctCounts.length (${correctCounts.length}) must equal count (${count})`,
    )
  }

  const sessionIds: string[] = []
  for (let i = 0; i < count; i++) {
    const { sessionId } = await seedCompletedSession({
      studentClient,
      questionIds,
      correctCount: correctCounts[i] ?? questionIds.length,
      subjectId: opts.subjectId ?? null,
      topicId: opts.topicId ?? null,
    })
    sessionIds.push(sessionId)
  }
  return sessionIds
}
