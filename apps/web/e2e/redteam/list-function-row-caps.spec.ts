/**
 * Red Team Spec: direct calls that try to pass the row caps of list functions (Vectors TT, TU, #2292)
 *
 * TT (input-injection): a student calls `get_random_question_ids` directly with a `p_count` above
 * the cap of 500, NULL or negative, on a subject with 501 questions. Expected: 500 different ids of
 * the subject, or none. CONTROL: `_filtered_question_pool` gives the same student all 501, so the
 * row cap of the API (1000) does not hide a missing cap.
 *
 * TU (input-injection): a student sends one question id 2000 times to `get_quiz_questions`.
 * Expected: the refusal `too_many_questions` and no rows. 500 times the same id gives one row.
 * CONTROL: two different ids give two rows.
 *
 * Hermetic: own subject, topic and questions in redteam-other-org; afterAll soft-deletes them.
 */

import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { getOrCreateOtherOrg, upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_ROW_CAP_PREFIX } from './helpers/seed-markers'

const EMAIL = 'redteam-row-cap-student@lmsplus.local'
const PASSWORD = 'redteam-row-cap-student-2026!'
const POOL = 501

test.describe('Red Team: row caps of list functions (TT, TU)', () => {
  test.setTimeout(120_000)

  let admin: ReturnType<typeof getAdminClient>
  let student: SupabaseClient
  let subjectId: string | undefined
  let topicId: string | undefined
  let questionIds: string[] = []

  const scope = () => ({
    p_subject_id: subjectId,
    p_topic_ids: [topicId],
    p_subtopic_ids: [],
    p_filters: [],
  })

  async function insertId(table: string, row: Record<string, unknown>): Promise<string> {
    const { data, error } = await admin.from(table).insert(row).select('id').single()
    if (error || typeof data?.id !== 'string') throw new Error(`${table}: ${error?.message}`)
    return data.id
  }

  /** An organisation has one bank. The spec shares it, so the clean-up leaves it. */
  async function otherOrgBankId(orgId: string, createdBy: string): Promise<string> {
    const { error: upsertError } = await admin
      .from('question_banks')
      .upsert(
        { organization_id: orgId, name: 'Red Team Other Org Bank', created_by: createdBy },
        { onConflict: 'organization_id', ignoreDuplicates: true },
      )
    if (upsertError) throw new Error(`question_banks: ${upsertError.message}`)
    const { data, error } = await admin
      .from('question_banks')
      .select('id')
      .eq('organization_id', orgId)
      .single()
    if (error) throw new Error(`question_banks: ${error.message}`)
    return data.id
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const orgId = await getOrCreateOtherOrg(admin)
    const studentId = await upsertUser(admin, EMAIL, PASSWORD, orgId)
    student = await createAuthenticatedClient(EMAIL, PASSWORD)

    const code = `${E2E_REDTEAM_ROW_CAP_PREFIX}${randomUUID().slice(0, 8).toUpperCase()}`
    const bankId = await otherOrgBankId(orgId, studentId)
    subjectId = await insertId('easa_subjects', {
      code,
      name: `${code} subject`,
      short: 'RTC',
      sort_order: 9002,
    })
    topicId = await insertId('easa_topics', {
      subject_id: subjectId,
      code: `${code}-01`,
      name: `${code} topic`,
      sort_order: 1,
    })
    const { data, error } = await admin
      .from('questions')
      .insert(
        Array.from({ length: POOL }, (_, i) => ({
          organization_id: orgId,
          bank_id: bankId,
          subject_id: subjectId,
          topic_id: topicId,
          question_text: `${code} question ${i}`,
          explanation_text: `${code} explanation ${i}`,
          options: ['a', 'b', 'c', 'd'].map((id) => ({ id, text: `Option ${id}` })),
          correct_option_id: 'a',
          difficulty: 'easy',
          status: 'active',
          created_by: studentId,
        })),
      )
      .select('id')
    if (error) throw new Error(`questions: ${error.message}`)
    questionIds = (data ?? []).map((row) => row.id as string)
    expect(questionIds).toHaveLength(501)
  })

  test.afterAll(async () => {
    const errors: string[] = []
    const now = new Date().toISOString()
    const steps: [table: string, column: string, id: string | undefined, rows: number][] = [
      ['questions', 'subject_id', subjectId, questionIds.length],
      ['easa_topics', 'id', topicId, 1],
      ['easa_subjects', 'id', subjectId, 1],
    ]
    for (const [table, column, id, rows] of steps) {
      if (!id) continue
      const { data, error } = await admin
        .from(table)
        .update({ deleted_at: now })
        .eq(column, id)
        .is('deleted_at', null)
        .select('id')
      if (error) errors.push(`${table}: ${error.message}`)
      else if (data.length !== rows) errors.push(`${table}: ${data.length} of ${rows} rows`)
    }
    if (errors.length > 0) throw new Error(`row cap cleanup: ${errors.join('; ')}`)
  })

  test('TT: a direct call gets at most 500 random question ids', async () => {
    const pool = await student.rpc('_filtered_question_pool', scope())
    expect(pool.error).toBeNull()
    expect(pool.data).toHaveLength(501)

    for (const count of [501, 100_000, 2_147_483_647]) {
      const { data, error } = await student.rpc('get_random_question_ids', {
        ...scope(),
        p_count: count,
      })
      expect(error, `p_count ${count}`).toBeNull()
      expect(data, `p_count ${count}`).not.toBeNull()
      const ids = (data as { id: string }[]).map((row) => row.id)
      expect(new Set(ids).size, `p_count ${count}: different ids`).toBe(500)
      expect(ids, `p_count ${count}: rows`).toHaveLength(500)
      expect(
        ids.filter((id) => !questionIds.includes(id)),
        `p_count ${count}: foreign ids`,
      ).toEqual([])
    }

    for (const count of [null, -1, -2_147_483_648]) {
      const { data, error } = await student.rpc('get_random_question_ids', {
        ...scope(),
        p_count: count,
      })
      expect(error, `p_count ${count}`).toBeNull()
      expect(data, `p_count ${count}`).toEqual([])
    }
  })

  test('TU: one question id sent 2000 times is refused, 500 times gives one row', async () => {
    const [first, second] = questionIds
    const control = await student.rpc('get_quiz_questions', { p_question_ids: [first, second] })
    expect(control.error).toBeNull()
    expect((control.data as { id: string }[]).map((row) => row.id).sort()).toEqual(
      [first, second].sort(),
    )

    const send = (count: number) =>
      student.rpc('get_quiz_questions', {
        p_question_ids: Array.from({ length: count }, () => first),
      })
    const refused = await send(2000)
    expect(refused.error?.message).toBe('too_many_questions')
    expect(refused.data).toBeNull()

    const { data, error } = await send(500)
    expect(error).toBeNull()
    expect(data).not.toBeNull()
    expect((data as { id: string }[]).map((row) => row.id)).toEqual([first])
  })
})
