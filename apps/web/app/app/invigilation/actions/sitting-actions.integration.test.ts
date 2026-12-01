import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { closeSitting } from './close-sitting'
import { startSitting } from './start-sitting'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const instructorEmail = `int-invact-ins-${suffix}@test.local`
const otherEmail = `int-invact-oth-${suffix}@test.local`
const studentEmail = `int-invact-stu-${suffix}@test.local`

let orgId: string
let adminId: string
let instructorId: string
let otherInstructorId: string
let studentId: string

async function insertSitting(invigilatorId: string): Promise<string> {
  const { data, error } = await admin
    .from('exam_sittings')
    .insert({
      organization_id: orgId,
      mode: 'remote',
      invigilator_id: invigilatorId,
      created_by: adminId,
      scheduled_at: new Date().toISOString(),
      permitted_materials: `int-invact-${suffix}`,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`insertSitting: ${error?.message ?? 'no row'}`)
  return data.id as string
}

async function statusOf(id: string): Promise<string> {
  const { data, error } = await admin.from('exam_sittings').select('status').eq('id', id).single()
  if (error || !data) throw new Error(`statusOf: ${error?.message ?? 'no row'}`)
  return data.status as string
}

describe('invigilation staff start/close actions (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({
      admin,
      name: `int-invact ${suffix}`,
      slug: `int-invact-${suffix}`,
    })
    adminId = await createTestUser({
      admin,
      orgId,
      email: `int-invact-adm-${suffix}@test.local`,
      password,
      role: 'admin',
    })
    instructorId = await createTestUser({
      admin,
      orgId,
      email: instructorEmail,
      password,
      role: 'instructor',
    })
    otherInstructorId = await createTestUser({
      admin,
      orgId,
      email: otherEmail,
      password,
      role: 'instructor',
    })
    studentId = await createTestUser({
      admin,
      orgId,
      email: studentEmail,
      password,
      role: 'student',
    })
  })

  afterAll(async () => {
    await cleanupTestData({
      admin,
      orgId,
      userIds: [adminId, instructorId, otherInstructorId, studentId],
    })
  })

  it('an instructor starts their own due sitting', async () => {
    const id = await insertSitting(instructorId)
    await signInAs(instructorEmail, password)
    await expect(startSitting({ sittingId: id })).resolves.toEqual({ success: true })
    expect(await statusOf(id)).toBe('open')
  })

  it('an instructor closes their own open sitting', async () => {
    const id = await insertSitting(instructorId)
    await signInAs(instructorEmail, password)
    await expect(startSitting({ sittingId: id })).resolves.toEqual({ success: true })
    await expect(closeSitting({ sittingId: id })).resolves.toMatchObject({ success: true })
    expect(await statusOf(id)).toBe('closed')
  })

  it('refuses start for an instructor who does not invigilate the sitting', async () => {
    const id = await insertSitting(otherInstructorId)
    expect(await statusOf(id)).toBe('scheduled')
    await signInAs(instructorEmail, password)
    await expect(startSitting({ sittingId: id })).resolves.toEqual({
      success: false,
      error: 'Sitting not found',
    })
    expect(await statusOf(id)).toBe('scheduled')
  })

  it('refuses close for an instructor who does not invigilate the sitting', async () => {
    const id = await insertSitting(otherInstructorId)
    await signInAs(otherEmail, password)
    await expect(startSitting({ sittingId: id })).resolves.toEqual({ success: true })
    await signInAs(instructorEmail, password)
    await expect(closeSitting({ sittingId: id })).resolves.toEqual({
      success: false,
      error: 'Sitting not found',
    })
    expect(await statusOf(id)).toBe('open')
  })

  it('refuses a student caller', async () => {
    const id = await insertSitting(instructorId)
    await signInAs(studentEmail, password)
    await expect(startSitting({ sittingId: id })).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    await expect(closeSitting({ sittingId: id })).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(await statusOf(id)).toBe('scheduled')
  })
})
