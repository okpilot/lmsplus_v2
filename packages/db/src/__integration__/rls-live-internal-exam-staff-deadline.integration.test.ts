import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

// The deadline ends the live state of an internal exam for staff, not for a student of the
// organisation of the attempt.
// Staff have no block screen, so their own overdue internal exam must not keep closing their reads.
// Observable: quiz_drafts is closed by a restrictive policy on private.live_exam_mode().

const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'

describe('internal exam deadline and the live state', () => {
  let orgId = ''
  let otherOrgId = ''
  const userIds: string[] = []
  let n = 0

  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `Deadline ${suffix}`, slug: `deadline-${suffix}` })
    otherOrgId = await createTestOrg({
      admin,
      name: `Deadline other ${suffix}`,
      slug: `deadline-other-${suffix}`,
    })
  }, 60_000)

  afterAll(async () => {
    const errors: string[] = []
    // cleanupTestData deletes no drafts; a draft blocks the delete of its user.
    try {
      const { error } = await admin
        .from('quiz_drafts')
        .delete()
        .in('student_id', userIds)
        .select('id')
      if (error) errors.push(`cleanup drafts: ${error.message}`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupTestData({ admin, orgId, userIds })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupTestData({ admin, orgId: otherOrgId, userIds: [] })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(errors.join('; '))
  }, 60_000)

  /** A user with an unended internal exam started `ageSeconds` ago and one draft row. */
  async function userWithExam(
    role: 'student' | 'admin',
    ageSeconds: number,
    limitSeconds: number | null = 60,
  ) {
    const email = `dl-${role}-${++n}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId, email, password: PW, role })
    userIds.push(id)
    const { error: sErr } = await admin.from('quiz_sessions').insert({
      organization_id: orgId,
      student_id: id,
      mode: 'internal_exam',
      config: { pass_mark: 75, question_ids: [crypto.randomUUID()] },
      total_questions: 1,
      time_limit_seconds: limitSeconds,
      extra_seconds: 0,
      started_at: new Date(Date.now() - ageSeconds * 1000).toISOString(),
    })
    expect(sErr, 'seed session').toBeNull()
    const { error: dErr } = await admin
      .from('quiz_drafts')
      .insert({ student_id: id, organization_id: orgId, question_ids: [crypto.randomUUID()] })
    expect(dErr, 'seed draft').toBeNull()
    const client = await getAuthenticatedClient({ email, password: PW })
    return { id, client }
  }

  async function draftsSeenBy(u: Awaited<ReturnType<typeof userWithExam>>) {
    const { data, error } = await u.client.from('quiz_drafts').select('id').eq('student_id', u.id)
    expect(error, 'read drafts').toBeNull()
    return data ?? []
  }

  it('keeps a student reads closed after the deadline until the attempt is closed', async () => {
    const student = await userWithExam('student', 600)

    expect(await draftsSeenBy(student)).toEqual([])
  }, 60_000)

  it('keeps staff reads closed while their own internal exam is within its time', async () => {
    const staff = await userWithExam('admin', 5)

    expect(await draftsSeenBy(staff)).toEqual([])
  }, 60_000)

  it('opens staff reads once their own internal exam is past its deadline', async () => {
    const staff = await userWithExam('admin', 600)

    expect(await draftsSeenBy(staff)).toHaveLength(1)
  }, 60_000)

  it('keeps staff reads closed while their own internal exam has no time limit', async () => {
    const staff = await userWithExam('admin', 7200, null)

    expect(await draftsSeenBy(staff)).toEqual([])
  }, 60_000)

  it('opens a student reads after the deadline when the student has moved to another organisation', async () => {
    const student = await userWithExam('student', 600)
    expect(await draftsSeenBy(student), 'closed while in the session organisation').toEqual([])
    const { error: mErr } = await admin
      .from('users')
      .update({ organization_id: otherOrgId })
      .eq('id', student.id)
    expect(mErr, 'move student').toBeNull()
    const { error: dErr } = await admin.from('quiz_drafts').insert({
      student_id: student.id,
      organization_id: otherOrgId,
      question_ids: [crypto.randomUUID()],
    })
    expect(dErr, 'seed draft in the new organisation').toBeNull()
    const moved = await getAuthenticatedClient({
      email: `dl-student-${n}-${suffix}@test.local`,
      password: PW,
    })

    const { data, error } = await moved
      .from('quiz_drafts')
      .select('id')
      .eq('student_id', student.id)
      .eq('organization_id', otherOrgId)
    expect(error, 'read drafts').toBeNull()
    expect(data).toHaveLength(1)
  }, 60_000)
})
