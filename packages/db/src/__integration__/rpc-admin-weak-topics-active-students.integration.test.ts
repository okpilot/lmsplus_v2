import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData, type ReferenceIds } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { requireRpcRows } from './guards'
import { seedQuestions, seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

// #1905: weak topics count the answers of active students of the organisation only.

const PASSWORD = 'test-pass-123'
const TIED_TOPICS = 12

type WeakRow = { topic_id: string; avg_score: number | string; student_count: number | string }

describe('admin weak topics', () => {
  let admin: SupabaseClient
  let orgId = ''
  let otherOrgId = ''
  const userIds: string[] = []
  const otherUserIds: string[] = []
  const refs: ReferenceIds[] = []
  const topics = {} as Record<'instructor' | 'administrator' | 'deactivated' | 'otherOrg', string>
  let tiedTopicIds: string[] = []
  let rows: WeakRow[] = []

  beforeAll(async () => {
    admin = getAdminClient()
    const suffix = fixtureSuffix()
    orgId = await createTestOrg({
      admin,
      name: `Test Org weak ${suffix}`,
      slug: `test-weak-${suffix}`,
    })
    otherOrgId = await createTestOrg({
      admin,
      name: `Test Org weak other ${suffix}`,
      slug: `test-weak-other-${suffix}`,
    })

    const mk = async (
      name: string,
      role: 'admin' | 'instructor' | 'student',
      org: string = orgId,
    ) => {
      const email = `${name}-weak-${suffix}@test.local`
      const id = await createTestUser({ admin, orgId: org, email, password: PASSWORD, role })
      ;(org === orgId ? userIds : otherUserIds).push(id)
      return { id, email }
    }
    const orgAdmin = await mk('orgadmin', 'admin')
    const instructor = await mk('instructor', 'instructor')
    const active = await mk('active', 'student')
    const deactivated = await mk('deactivated', 'student')
    const foreign = await mk('foreign', 'student', otherOrgId)

    const base = await seedReferenceData({
      admin,
      subjectCode: `W${suffix}`,
      subjectName: `Weak Subject ${suffix}`,
      topicCode: `W${suffix}-00`,
      topicName: `Weak Topic ${suffix}`,
    })
    refs.push(base)

    /** A topic of its own with two active questions: one answer per question is allowed. */
    const addTopic = async (code: string, id: string = randomUUID()) => {
      const { error } = await admin.from('easa_topics').insert({
        id,
        subject_id: base.subjectId,
        code: `W${suffix}-${code}`,
        name: `Weak Topic ${code} ${suffix}`,
        sort_order: 1,
      })
      if (error) throw new Error(`addTopic: ${error.message}`)
      refs.push({ subjectId: base.subjectId, topicId: id, subtopicId: null })
      const { questionIds } = await seedQuestions({
        admin,
        orgId,
        createdBy: orgAdmin.id,
        subjectId: base.subjectId,
        topicId: id,
        count: 2,
      })
      const [q1, q2] = questionIds as [string, string]
      return { topicId: id, q1, q2 }
    }

    const answer = async (studentId: string, questionId: string, correct: boolean) => {
      const { error } = await admin.from('student_responses').insert({
        organization_id: orgId,
        student_id: studentId,
        question_id: questionId,
        session_id: null,
        selected_option_id: correct ? 'b' : 'a',
        is_correct: correct,
        response_time_ms: 1000,
      })
      if (error) throw new Error(`answer: ${error.message}`)
    }

    // Each excluded person has one topic: the active student is wrong there, the other is right.
    const excluded = {
      instructor: instructor.id,
      administrator: orgAdmin.id,
      deactivated: deactivated.id,
      otherOrg: foreign.id,
    } as const
    for (const [key, personId] of Object.entries(excluded)) {
      const t = await addTopic(key)
      topics[key as keyof typeof excluded] = t.topicId
      await answer(active.id, t.q1, false)
      await answer(personId, t.q2, true)
    }

    // Topics with one equal score, created from the highest id to the lowest.
    tiedTopicIds = Array.from({ length: TIED_TOPICS }, () => randomUUID()).sort()
    for (const [i, id] of [...tiedTopicIds].reverse().entries()) {
      const t = await addTopic(`tie${i}`, id)
      await answer(active.id, t.q1, true)
    }

    const { data: gone, error: goneErr } = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', deactivated.id)
      .select('id')
    if (goneErr) throw new Error(`deactivate: ${goneErr.message}`)
    if (gone?.length !== 1) throw new Error(`deactivate: expected 1 row, got ${gone?.length ?? 0}`)

    const client = await getAuthenticatedClient({ email: orgAdmin.email, password: PASSWORD })
    const { data, error } = await client.rpc('get_admin_weak_topics', { p_limit: 100 })
    if (error) throw new Error(`get_admin_weak_topics: ${error.message}`)
    rows = requireRpcRows<WeakRow>(data, 'get_admin_weak_topics')
  })

  afterAll(async () => {
    const errors: string[] = []
    const steps = [
      // First: removes the answers of this organisation, also the one of the student of the other organisation.
      () => cleanupTestData({ admin, orgId: orgId || undefined, userIds }),
      () => cleanupTestData({ admin, orgId: otherOrgId || undefined, userIds: otherUserIds }),
      () => cleanupReferenceData({ admin, refs }),
    ]
    for (const step of steps) {
      try {
        await step()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  const figuresOf = (topicId: string) => {
    const row = rows.find((r) => r.topic_id === topicId)
    return row && { score: Number(row.avg_score), students: Number(row.student_count) }
  }

  it.each([
    ['an instructor', 'instructor'],
    ['an administrator', 'administrator'],
    ['a deactivated student', 'deactivated'],
    ['a student of another organisation', 'otherOrg'],
  ] as const)('leaves the answer of %s out of score and count', (_who, key) => {
    expect(figuresOf(topics[key])).toEqual({ score: 0, students: 1 })
  })

  it('lists topics with an equal score in the order of their id', () => {
    const listed = rows.map((r) => r.topic_id).filter((id) => tiedTopicIds.includes(id))
    expect(listed).toEqual(tiedTopicIds)
  })
})
