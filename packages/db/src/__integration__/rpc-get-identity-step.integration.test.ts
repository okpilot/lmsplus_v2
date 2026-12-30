import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupTestData, clearActiveSessions } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

// #2319: get_identity_step, the answer that decides whether the identity step comes.

const PASSWORD = 'test-pass-123'
const admin = getAdminClient()
const suffix = fixtureSuffix()

let orgId: string
let studentId: string
const clients: Record<string, SupabaseClient> = {}
const ids: Record<string, string> = {}

async function mk(role: 'admin' | 'instructor' | 'student', tag: string) {
  const email = `${tag}-step-${suffix}@test.local`
  ids[tag] = await createTestUser({
    admin,
    orgId,
    email,
    password: PASSWORD,
    role,
    fullName: `Step ${tag}`,
  })
  clients[tag] = await getAuthenticatedClient({ email, password: PASSWORD })
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `Step ${suffix}`, slug: `step-${suffix}` })
  await mk('student', 'student')
  await mk('student', 'gone')
  await mk('instructor', 'instructor')
  await mk('admin', 'admin')
  studentId = ids.student as string
})

afterEach(async () => {
  await clearActiveSessions({ admin, orgId })
})

afterAll(async () => {
  // PGRST205 = the table is not there; nothing to delete then.
  const { error } = await admin
    .from('user_identity_changes')
    .delete()
    .eq('organization_id', orgId)
    .select('id')
  if (error && error.code !== 'PGRST205') console.error('identity cleanup:', error.message)
  await cleanupTestData({ admin, orgId, userIds: Object.values(ids) })
})

const step = (who: string) => (clients[who] as SupabaseClient).rpc('get_identity_step')

async function set(id: string, values: Record<string, unknown>) {
  const { error } = await admin.from('users').update(values).eq('id', id)
  expect(error).toBeNull()
}

const confirmed = () => ({
  full_name: 'Confirmed Person',
  date_of_birth: '1990-05-04',
  date_of_birth_confirmed_at: new Date().toISOString(),
})

describe('get_identity_step', () => {
  it.each([
    ['step for a student who never typed the date', { date_of_birth_confirmed_at: null }, 'step'],
    ['step for a confirmed student with an empty name', { full_name: '' }, 'step'],
    ['done for a confirmed student with a name', {}, 'done'],
  ])('answers %s', async (_label, override, expected) => {
    await set(studentId, { ...confirmed(), ...override })

    const { data, error } = await step('student')

    expect(error).toBeNull()
    expect(data).toBe(expected)
  })

  it.each(['internal_exam', 'mock_exam', 'vfr_rt_exam'])(
    'answers exam while a %s is running',
    async (mode) => {
      await set(studentId, { date_of_birth_confirmed_at: null })
      const { error: examError } = await admin.from('quiz_sessions').insert({
        organization_id: orgId,
        student_id: studentId,
        mode,
        config: { question_ids: [randomUUID()], pass_mark: 75 },
        total_questions: 1,
      })
      expect(examError).toBeNull()

      const { data, error } = await step('student')

      expect(error).toBeNull()
      expect(data).toBe('exam')
    },
  )

  it('answers nothing for a deactivated user', async () => {
    const before = await step('gone')
    expect(before.data).toBe('step')
    await set(ids.gone as string, { deleted_at: new Date().toISOString() })

    const { data, error } = await asPerson(ids.gone as string).rpc('get_identity_step')

    expect(error).toBeNull()
    expect(data).toEqual([{ get_identity_step: null }])
  })

  it('refuses a visitor', async () => {
    expect((await step('student')).data).not.toBeNull()

    const { data, error } = await getAnonClient().rpc('get_identity_step')

    expect(error?.message).toBe('permission denied for function get_identity_step')
    expect(data).toBeNull()
  })

  it.each(['instructor', 'admin'])('answers done for an %s', async (role) => {
    const { data, error } = await step(role)

    expect(error).toBeNull()
    expect(data).toBe('done')
  })
})
