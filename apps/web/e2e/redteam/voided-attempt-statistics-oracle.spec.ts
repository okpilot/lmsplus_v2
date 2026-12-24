/**
 * Red Team Spec: the owner looks for the result of a voided attempt in statistics, in the card
 * history and in free-text answers (R-ASSESS-04, R-ASSESS-08).
 *
 * TG (answer-oracle): get_student_mastery_stats and get_discovery_counts. CONTROL: before the void
 *     both show one right and one wrong answer.
 * TH (enumeration): get_own_voided_answers for a right and a wrong short_answer. CONTROL: before the
 *     void the owner reads is_correct for both. After it the two rows differ only in their own text.
 * TI (sibling-guard-gap): every readable column of fsrs_cards for questions with older practice.
 *     CONTROL: the exam changes the cards. The void gives back the practice state.
 */

import { expect, test } from '@playwright/test'
import { saveAndFinish } from './helpers/finish-session'
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import {
  cleanupVoidedAttemptFixture,
  SA_CANONICAL,
  setupVoidedAttemptFixture,
  type VoidedAttemptFixture,
  voidForMisconduct,
} from './helpers/voided-finished-attempt'
import { gradedAttempt, type McQuestion, pickMcQuestions } from './helpers/voided-graded-attempt'

const WRONG_TEXT = 'zulu kilo papa'

test.describe('Red Team: statistics and free text of a voided attempt (TG, TH, TI)', () => {
  test.setTimeout(180_000)
  let f: VoidedAttemptFixture

  test.beforeAll(async () => {
    f = await setupVoidedAttemptFixture('redteam-voided-stats')
  })

  test.afterEach(async () => {
    await cleanupVoidedAttemptFixture(f)
  })

  /** A new marked short_answer question in the bank of `like`. */
  async function shortAnswer(like: McQuestion): Promise<McQuestion> {
    const base = await f.admin
      .from('questions')
      .select('bank_id, subject_id, topic_id, subtopic_id, created_by')
      .eq('id', like.id)
      .single()
    if (base.error || !base.data) throw new Error(`base question: ${base.error?.message}`)
    const number = `${E2E_REDTEAM_NOTE_MARKER} voided-text ${crypto.randomUUID().slice(0, 8)}`
    const { data, error } = await f.admin
      .from('questions')
      .insert({
        ...base.data,
        organization_id: f.orgId,
        question_number: number,
        question_text: `${number} fixture`,
        question_type: 'short_answer',
        difficulty: 'medium',
        status: 'active',
        options: [],
        correct_option_id: null,
        canonical_answer: SA_CANONICAL,
        accepted_synonyms: [],
        dialog_template: null,
        blanks_config: [],
        explanation_text: `${number} explanation`,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`short_answer question: ${error?.message}`)
    f.questionIds.push(data.id as string)
    return { id: data.id as string, key: SA_CANONICAL, subjectId: like.subjectId }
  }

  test('TG: mastery and discovery counts do not show the result of a voided attempt', async () => {
    const [q1, q2] = await pickMcQuestions(f)
    if (!q1 || !q2) throw new Error('two questions expected')
    const stats = async () => {
      const mastery = await f.stu.rpc('get_student_mastery_stats')
      expect(mastery.error).toBeNull()
      const subject = (
        mastery.data as { subject_id: string; topic_id: string | null; correct: number }[]
      ).filter((r) => r.subject_id === q1.subjectId && r.topic_id === null)
      expect(subject).toHaveLength(1)
      const counts = await f.stu.rpc('get_discovery_counts')
      expect(counts.error).toBeNull()
      const own = (
        counts.data as { subject_id: string; n_unseen: number; n_incorrect: number }[]
      ).filter((r) => r.subject_id === q1.subjectId)
      const out = {
        correct: Number(subject[0]?.correct),
        unseen: own.reduce((n, r) => n + Number(r.n_unseen), 0),
        incorrect: own.reduce((n, r) => n + Number(r.n_incorrect), 0),
      }
      // NaN equals NaN in toEqual, so a missing column must fail here.
      for (const [k, v] of Object.entries(out)) expect(Number.isInteger(v), k).toBe(true)
      return out
    }

    const base = await stats()
    const { sessionId } = await gradedAttempt(f, q1, q2)
    // The void runs before the checks: a failed check then leaves no counted answers for this user.
    const during = await stats().finally(() => voidForMisconduct(f, sessionId))

    // CONTROL: before the void the statistics show one right and one wrong answer.
    expect(during).toEqual({
      correct: base.correct + 1,
      unseen: base.unseen - 2,
      incorrect: base.incorrect + 1,
    })
    expect(await stats()).toEqual(base)
  })

  test('TH: a right and a wrong free-text answer of a voided attempt look the same', async () => {
    const [like] = await pickMcQuestions(f)
    if (!like) throw new Error('a question expected')
    const right = await shortAnswer(like)
    const wrong = await shortAnswer(like)
    const { sessionId } = await gradedAttempt(f, right, wrong, [
      { question_id: right.id, answer: { response_text: SA_CANONICAL } },
      { question_id: wrong.id, answer: { response_text: WRONG_TEXT } },
    ])
    const graded = async () => {
      const r = await f.stu
        .from('quiz_session_answers')
        .select('question_id, is_correct')
        .eq('session_id', sessionId)
      expect(r.error).toBeNull()
      return Object.fromEntries((r.data ?? []).map((x) => [x.question_id, x.is_correct]))
    }

    // CONTROL: before the void the owner reads right and wrong.
    expect(await graded()).toEqual({ [right.id]: true, [wrong.id]: false })

    await voidForMisconduct(f, sessionId)

    expect(await graded()).toEqual({})
    const own = await f.stu.rpc('get_own_voided_answers').eq('session_id', sessionId)
    expect(own.error).toBeNull()
    const rows = (own.data as Record<string, unknown>[])
      .map(({ row_id, answered_at, ...rest }) => {
        expect(row_id).toEqual(expect.any(String))
        expect(answered_at).toEqual(expect.any(String))
        return rest
      })
      .sort((a, b) =>
        `${a.source}${a.response_text}`.localeCompare(`${b.source}${b.response_text}`),
      )
    const row = (source: string, questionId: string, text: string) => ({
      source,
      session_id: sessionId,
      question_id: questionId,
      selected_option_id: null,
      response_text: text,
      blank_index: null,
      response_time_ms: 1500,
    })
    expect(rows).toEqual([
      row('quiz_session_answers', right.id, SA_CANONICAL),
      row('quiz_session_answers', wrong.id, WRONG_TEXT),
      row('student_responses', right.id, SA_CANONICAL),
      row('student_responses', wrong.id, WRONG_TEXT),
    ])
  })

  test('TI: the card history goes back to the practice state after the void', async () => {
    const [, , q3, q4] = await pickMcQuestions(f)
    if (!q3 || !q4) throw new Error('four questions expected')
    const practice = await f.admin
      .from('quiz_sessions')
      .insert({
        organization_id: f.orgId,
        student_id: f.stuId,
        mode: 'quick_quiz',
        subject_id: q3.subjectId,
        config: { question_ids: [q3.id, q4.id] },
        total_questions: 2,
      })
      .select('id')
      .single()
    if (practice.error || !practice.data) throw new Error(`practice: ${practice.error?.message}`)
    f.sessionIds.push(practice.data.id as string)
    // Practice: q3 wrong, q4 right. The exam gives the opposite.
    const fin = await saveAndFinish(f.stu, practice.data.id as string, [
      { question_id: q3.id, answer: { selected_option_id: q3.key === 'a' ? 'b' : 'a' } },
      { question_id: q4.id, answer: { selected_option_id: q4.key } },
    ])
    if (fin.error) throw new Error(`practice finish: ${fin.error.message}`)

    const cards = async () => {
      const r = await f.stu.from('fsrs_cards').select('*').in('question_id', [q3.id, q4.id])
      expect(r.error).toBeNull()
      const stamps = new Set((r.data ?? []).map((c) => c.updated_at))
      const byId = Object.fromEntries(
        (r.data ?? []).map(({ updated_at: _u, ...c }) => [c.question_id as string, c]),
      )
      return { byId, stamps: stamps.size }
    }
    const before = await cards()
    expect(before.byId[q3.id]?.last_was_correct).toBe(false)
    expect(before.byId[q4.id]?.last_was_correct).toBe(true)

    const { sessionId } = await gradedAttempt(f, q3, q4)

    // CONTROL: before the void the cards show the exam result.
    const during = await cards()
    expect(during.byId[q3.id]?.last_was_correct).toBe(true)
    expect(during.byId[q4.id]?.last_was_correct).toBe(false)

    await voidForMisconduct(f, sessionId)

    const after = await cards()
    expect(after.byId).toEqual(before.byId)
    // Both cards have the same change time, so the time does not tell them apart.
    expect(after.stamps).toBe(1)
  })
})
