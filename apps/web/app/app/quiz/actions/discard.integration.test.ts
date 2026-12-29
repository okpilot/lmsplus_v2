// App-layer integration tier (#1759) — discardQuiz against the device that holds the quiz.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  clearActiveSessions,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { discardQuiz } from './discard'
import { PROGRESS_ERROR_MESSAGES } from './progress-error-messages'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const email = `int-discard-device-${suffix}@test.local`
const password = 'test-pass-123'
const DEVICE_A = '00000000-0000-4000-a000-00000000aaa1'
const DEVICE_B = '00000000-0000-4000-a000-00000000bbb2'

// Sentinels: vitest runs afterAll after a failed beforeAll.
let orgId = ''
let studentId = ''

async function readDeletedAt(sessionId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .select('deleted_at')
    .eq('id', sessionId)
    .single()
  if (error) throw new Error(`readDeletedAt: ${error.message}`)
  return data.deleted_at
}

describe('discarding a quiz that another device holds (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({
      admin,
      name: `int-discard-device ${suffix}`,
      slug: `int-discard-device-${suffix}`,
    })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
  })

  afterAll(async () => {
    if (!orgId) return
    const errors: string[] = []
    try {
      if (studentId) await clearActiveSessions({ admin, studentIds: [studentId] })
    } catch (e) {
      errors.push(`clearActiveSessions: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupTestData({ admin, orgId, userIds: studentId ? [studentId] : [] })
    } catch (e) {
      errors.push(`cleanupTestData: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  it('refuses the device that lost the quiz and lets the device that holds it discard', async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'quick_quiz',
        total_questions: 1,
        active_device_id: DEVICE_B,
      })
      .select('id')
      .single()
    if (error) throw new Error(`insert: ${error.message}`)
    const sessionId = data.id
    await signInAs(email, password)
    expect(await readDeletedAt(sessionId)).toBeNull()

    expect(await discardQuiz({ sessionId, deviceId: DEVICE_A })).toEqual({
      success: false,
      error: PROGRESS_ERROR_MESSAGES.session_taken_over,
    })
    expect(await readDeletedAt(sessionId)).toBeNull()

    expect(await discardQuiz({ sessionId, deviceId: DEVICE_B })).toEqual({ success: true })
    expect(await readDeletedAt(sessionId)).not.toBeNull()
  })
})
