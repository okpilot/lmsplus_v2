/**
 * Red Team Spec: every answer key column of `questions` is closed to client roles (#2310, Vector SO)
 *
 * R-ASSESS-02: a signed-in user cannot read a key column. Vector EE covers
 * `.select('correct_option_id')` only. This spec covers all seven key columns and the
 * filter, order and embed forms. The filter and order forms would give a yes/no oracle on
 * the key. The embed form would give the key itself.
 *
 * Control arm: the same student reads the target row, filters and orders it on a readable
 * column, and embeds a readable column. So a 42501 comes from the column grant, not from the
 * row gate or the embed. The embed control proves only that the embed is permitted.
 * A service-role read of each column on the target row proves the column exists. Each
 * refusal is a 42501 error, never an empty list. The target row holds a populated
 * correct_option_id (the populated value is checked in the last test).
 *
 * The spec only seeds the shared victim student. It writes nothing else.
 */

import { expect, test } from '@playwright/test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { seedRedTeamStudent, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

/** The answer key columns of R-ASSESS-02. */
const KEY_COLUMNS = [
  'correct_option_id',
  'canonical_answer',
  'accepted_synonyms',
  'dialog_template',
  'blanks_config',
  'ordering_items',
  'diagram_config',
] as const

/** Two of the tables that reference `questions` and that a student can read. The right is on the column of `questions`. */
const EMBED_SOURCES = ['quiz_session_answers', 'student_responses'] as const

const PERMISSION_DENIED = '42501'

test.describe('Red Team: answer key columns of questions closed to client roles (Vector SO)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let student: SupabaseClient
  let anon: SupabaseClient
  let targetId: string

  test.beforeAll(async () => {
    admin = getAdminClient()
    await seedRedTeamStudent()
    student = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!anonKey) throw new Error('NEXT_PUBLIC_SUPABASE_ANON_KEY is required')
    anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } })

    // Enrolment gates which rows the student sees. A column
    // privilege is checked before any row is read, so one visible row serves every column.
    const { data: visible, error: visibleError } = await student
      .from('questions')
      .select('id')
      .eq('question_type', 'multiple_choice')
      .order('id', { ascending: true })
      .limit(1)
    if (visibleError) throw new Error(`beforeAll: visibility: ${visibleError.message}`)
    const visibleId = visible?.[0]?.id as string | undefined
    if (!visibleId) throw new Error('beforeAll: the student sees no question')
    targetId = visibleId
  })

  test.afterEach(async () => {
    // No-op: no test writes a row.
  })

  for (const column of KEY_COLUMNS) {
    test(`${column}: the service role reads it and the student reads the target row`, async () => {
      const { data: keyRow, error: keyError } = await admin
        .from('questions')
        .select(`id, ${column}`)
        .eq('id', targetId)
        .single()
      expect(keyError).toBeNull()
      expect((keyRow as Record<string, unknown> | null)?.id).toBe(targetId)

      const { data: ownRow, error: ownError } = await student
        .from('questions')
        .select('id')
        .eq('id', targetId)
        .not('question_text', 'is', null)
        .order('question_text', { ascending: true })
      expect(ownError).toBeNull()
      expect(ownRow).toEqual([{ id: targetId }])
    })

    test(`${column}: a signed-in student cannot select, filter or order on it`, async () => {
      const id = targetId
      const select = await student.from('questions').select(column).eq('id', id)
      const filter = await student
        .from('questions')
        .select('id')
        .eq('id', id)
        .not(column, 'is', null)
      const order = await student.from('questions').select('id').eq('id', id).order(column)

      expect(select.data).toBeNull()
      expect(select.error?.code).toBe(PERMISSION_DENIED)
      expect(filter.data).toBeNull()
      expect(filter.error?.code).toBe(PERMISSION_DENIED)
      expect(order.data).toBeNull()
      expect(order.error?.code).toBe(PERMISSION_DENIED)
    })

    test(`${column}: a visitor without sign-in cannot select it`, async () => {
      // No filter on another column: anon cannot read `id` either, so a filter would
      // raise 42501 even if the key column were granted.
      const { data, error } = await anon.from('questions').select(column).limit(1)
      expect(data).toBeNull()
      expect(error?.code).toBe(PERMISSION_DENIED)
    })
  }

  for (const source of EMBED_SOURCES) {
    test(`${source}: a signed-in student can embed the question text`, async () => {
      const { error } = await student.from(source).select('question_id, questions(question_text)')
      expect(error).toBeNull()
    })

    for (const column of KEY_COLUMNS) {
      test(`${source}: a signed-in student cannot embed ${column}`, async () => {
        const { data, error } = await student
          .from(source)
          .select(`question_id, questions(${column})`)
        expect(data).toBeNull()
        expect(error?.code).toBe(PERMISSION_DENIED)
      })
    }
  }

  test('the target row holds a key, and a signed-in student cannot select every column', async () => {
    const id = targetId
    const { data: keyRow, error: keyError } = await admin
      .from('questions')
      .select('correct_option_id')
      .eq('id', id)
      .single()
    expect(keyError).toBeNull()
    expect(keyRow?.correct_option_id).toMatch(/^[a-d]$/)

    const { data, error } = await student.from('questions').select('*').eq('id', id)
    expect(data).toBeNull()
    expect(error?.code).toBe(PERMISSION_DENIED)
  })
})
