import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { getSitting, listMySittings } from './queries'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const instructorEmail = `int-inv-ins-${suffix}@test.local`
const studentEmail = `int-inv-stu-${suffix}@test.local`
const DAY_MS = 24 * 60 * 60 * 1000
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

let orgId: string
let adminId: string
let instructorId: string
let otherInstructorId: string
let studentId: string
let todayId: string
let upcomingId: string
let foreignId: string

async function insertSitting(invigilatorId: string, scheduledAt: string): Promise<string> {
  const { data, error } = await admin
    .from('exam_sittings')
    .insert({
      organization_id: orgId,
      mode: 'remote',
      invigilator_id: invigilatorId,
      created_by: adminId,
      scheduled_at: scheduledAt,
      permitted_materials: `int-inv-${suffix}`,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`insertSitting: ${error?.message ?? 'no row'}`)
  return data.id as string
}

describe('invigilation staff reads (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-inv ${suffix}`, slug: `int-inv-${suffix}` })
    adminId = await createTestUser({
      admin,
      orgId,
      email: `int-inv-adm-${suffix}@test.local`,
      password,
      role: 'admin',
    })
    instructorId = await createTestUser({
      admin,
      orgId,
      email: instructorEmail,
      password,
      role: 'instructor',
      fullName: `Ivy Invigilator ${suffix}`,
    })
    otherInstructorId = await createTestUser({
      admin,
      orgId,
      email: `int-inv-oth-${suffix}@test.local`,
      password,
      role: 'instructor',
      fullName: `Other Oscar ${suffix}`,
    })
    studentId = await createTestUser({
      admin,
      orgId,
      email: studentEmail,
      password,
      role: 'student',
    })
    const now = Date.now()
    todayId = await insertSitting(instructorId, new Date(now).toISOString())
    upcomingId = await insertSitting(instructorId, new Date(now + 3 * DAY_MS).toISOString())
    foreignId = await insertSitting(otherInstructorId, new Date(now + 4 * DAY_MS).toISOString())
  })

  afterAll(async () => {
    await cleanupTestData({
      admin,
      orgId,
      userIds: [adminId, instructorId, otherInstructorId, studentId],
    })
  })

  describe('listMySittings', () => {
    it('lists the instructor sitting for today with its row shape', async () => {
      await signInAs(instructorEmail, password)
      const result = await listMySittings('today')
      expect(result.totalCount).toBe(1)
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0]).toEqual({
        id: todayId,
        scheduledAt: expect.any(String),
        status: 'scheduled',
        mode: 'remote',
        invigilatorName: `Ivy Invigilator ${suffix}`,
        candidates: 0,
        unstartedCodes: 0,
        running: 0,
        finished: 0,
      })
    })

    it('shows an instructor only the sittings they invigilate', async () => {
      await signInAs(instructorEmail, password)
      const result = await listMySittings('upcoming')
      expect(result.rows.map((r) => r.id)).toEqual([upcomingId])
      expect(result.rows.map((r) => r.id)).not.toContain(foreignId)
    })

    it('refuses a student caller', async () => {
      await signInAs(studentEmail, password)
      await expect(listMySittings('today')).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    })
  })

  describe('getSitting', () => {
    it('returns the sitting detail for its invigilator', async () => {
      await signInAs(instructorEmail, password)
      const detail = await getSitting(todayId)
      expect(detail).toEqual({
        id: todayId,
        scheduledAt: expect.any(String),
        status: 'scheduled',
        mode: 'remote',
        invigilatorName: `Ivy Invigilator ${suffix}`,
        permittedMaterials: `int-inv-${suffix}`,
        candidates: 0,
        unstartedCodes: 0,
        running: 0,
        finished: 0,
      })
    })

    it('responds not-found for an unknown sitting', async () => {
      await signInAs(instructorEmail, password)
      await expect(getSitting(UNKNOWN_ID)).rejects.toThrow('NEXT_NOT_FOUND')
    })

    it('responds not-found for a sitting another instructor invigilates', async () => {
      await signInAs(instructorEmail, password)
      await expect(getSitting(foreignId)).rejects.toThrow('NEXT_NOT_FOUND')
    })

    it('refuses a student caller', async () => {
      await signInAs(studentEmail, password)
      await expect(getSitting(todayId)).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    })
  })
})
