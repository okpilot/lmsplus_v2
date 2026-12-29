// App-layer integration tier (#1759) — which rows the discard write changes, under real RLS.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  clearActiveSessions,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  getAuthenticatedClient,
} from '@/lib/integration-support/harness'
import { softDeleteSession } from './_discard-session'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const email = `int-discard-write-${suffix}@test.local`
const otherEmail = `int-discard-write-other-${suffix}@test.local`
const password = 'test-pass-123'
const DEVICE_A = '00000000-0000-4000-a000-00000000aaa1'
const DEVICE_B = '00000000-0000-4000-a000-00000000bbb2'

// Sentinels: vitest runs afterAll after a failed beforeAll.
let orgId = ''
let studentId = ''
let otherStudentId = ''
let studentClient: Awaited<ReturnType<typeof getAuthenticatedClient>>
let otherClient: Awaited<ReturnType<typeof getAuthenticatedClient>>

async function seedOpenRow(activeDeviceId: string | null): Promise<string> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: studentId,
      mode: 'quick_quiz',
      total_questions: 1,
      active_device_id: activeDeviceId,
    })
    .select('id')
    .single()
  if (error) throw new Error(`seedOpenRow: ${error.message}`)
  return data.id
}

async function readDeletedAt(sessionId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('deleted_at')
    .eq('id', sessionId)
    .single()
  if (error) throw new Error(`readDeletedAt: ${error.message}`)
  return data.deleted_at
}

describe('the discard write (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({
      admin,
      name: `int-discard-write ${suffix}`,
      slug: `int-discard-write-${suffix}`,
    })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
    otherStudentId = await createTestUser({
      admin,
      orgId,
      email: otherEmail,
      password,
      role: 'student',
    })
    studentClient = await getAuthenticatedClient({ email, password })
    otherClient = await getAuthenticatedClient({ email: otherEmail, password })
  })

  afterEach(async () => {
    await clearActiveSessions({ admin, studentIds: [studentId] })
  })

  afterAll(async () => {
    if (!orgId) return
    await cleanupTestData({
      admin,
      orgId,
      userIds: [studentId, otherStudentId].filter(Boolean),
    })
  })

  it('leaves a quiz that another device holds open', async () => {
    const sessionId = await seedOpenRow(DEVICE_B)
    expect(await readDeletedAt(sessionId)).toBeNull()

    const rows = await softDeleteSession(studentClient, {
      sessionId,
      userId: studentId,
      deviceId: DEVICE_A,
    })

    expect(rows).toBe(0)
    expect(await readDeletedAt(sessionId)).toBeNull()
  })

  it.each([
    ['held by the calling device', DEVICE_A, DEVICE_A],
    ['held by no device', null, DEVICE_A],
    ['held by a device, discarded without a device id', DEVICE_B, undefined],
  ])('discards a quiz %s', async (_case, holder, deviceId) => {
    const sessionId = await seedOpenRow(holder)

    const rows = await softDeleteSession(studentClient, {
      sessionId,
      userId: studentId,
      deviceId,
    })

    expect(rows).toBe(1)
    expect(await readDeletedAt(sessionId)).not.toBeNull()
  })

  // The service role bypasses RLS, so only the filters of the write can refuse.
  it('changes nothing for a user id that does not own the quiz, without RLS', async () => {
    const sessionId = await seedOpenRow(DEVICE_A)
    expect(await readDeletedAt(sessionId)).toBeNull()

    const rows = await softDeleteSession(admin, {
      sessionId,
      userId: otherStudentId,
      deviceId: DEVICE_A,
    })

    expect(rows).toBe(0)
    expect(await readDeletedAt(sessionId)).toBeNull()
  })

  it('changes nothing on a quiz that has ended, without RLS', async () => {
    const sessionId = await seedOpenRow(DEVICE_A)
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', sessionId)
      .select('id')
    if (error) throw new Error(`end session: ${error.message}`)
    expect(data).toHaveLength(1)

    const rows = await softDeleteSession(admin, {
      sessionId,
      userId: studentId,
      deviceId: DEVICE_A,
    })

    expect(rows).toBe(0)
    expect(await readDeletedAt(sessionId)).toBeNull()
  })

  it("leaves another student's quiz open", async () => {
    const sessionId = await seedOpenRow(DEVICE_A)
    expect(await readDeletedAt(sessionId)).toBeNull()

    const rows = await softDeleteSession(otherClient, {
      sessionId,
      userId: studentId,
      deviceId: DEVICE_A,
    })

    expect(rows).toBe(0)
    expect(await readDeletedAt(sessionId)).toBeNull()
  })
})
