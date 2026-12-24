import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  type ReferenceIds,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'
import { getRoster, getSitting, listMySittings } from './queries'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const instructorEmail = `int-inv-ins-${suffix}@test.local`
const rosterEmail = `int-inv-ros-${suffix}@test.local`
const studentEmail = `int-inv-stu-${suffix}@test.local`
const DAY_MS = 24 * 60 * 60 * 1000
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

let orgId: string
let adminId: string
let instructorId: string
let otherInstructorId: string
let studentId: string
let rosterInstructorId: string
let todayId: string
let upcomingId: string
let foreignId: string
let rosterId: string
let candidateAId: string
let candidateBId: string
let refs: ReferenceIds | undefined
const subjectCode = `IR${suffix}`.slice(0, 20)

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

async function insertCandidateEntry(userId: string, subjectId: string): Promise<void> {
  const cand = await admin
    .from('exam_sitting_candidates')
    .insert({ organization_id: orgId, sitting_id: rosterId, user_id: userId })
  if (cand.error) throw new Error(`insertCandidate: ${cand.error.message}`)
  const entry = await admin.from('exam_sitting_entries').insert({
    organization_id: orgId,
    sitting_id: rosterId,
    user_id: userId,
    subject_id: subjectId,
  })
  if (entry.error) throw new Error(`insertEntry: ${entry.error.message}`)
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
    rosterInstructorId = await createTestUser({
      admin,
      orgId,
      email: rosterEmail,
      password,
      role: 'instructor',
      fullName: `Rosa Roster ${suffix}`,
    })
    const noon = new Date()
    noon.setUTCHours(12, 0, 0, 0)
    const noonMs = noon.getTime()
    todayId = await insertSitting(instructorId, new Date(noonMs).toISOString())
    upcomingId = await insertSitting(instructorId, new Date(noonMs + 3 * DAY_MS).toISOString())
    foreignId = await insertSitting(otherInstructorId, new Date(noonMs + 4 * DAY_MS).toISOString())
    rosterId = await insertSitting(rosterInstructorId, new Date(noonMs).toISOString())
    refs = await seedReferenceData({
      admin,
      subjectCode,
      subjectName: `Roster subject ${suffix}`,
      topicCode: `${subjectCode}-T`,
      topicName: `Roster topic ${suffix}`,
    })
    candidateAId = await createTestUser({
      admin,
      orgId,
      email: `int-inv-ca-${suffix}@test.local`,
      password,
      role: 'student',
      fullName: `Alice Candidate ${suffix}`,
    })
    candidateBId = await createTestUser({
      admin,
      orgId,
      email: `int-inv-cb-${suffix}@test.local`,
      password,
      role: 'student',
      fullName: `Bob Candidate ${suffix}`,
    })
    for (const userId of [candidateAId, candidateBId]) {
      await insertCandidateEntry(userId, refs.subjectId)
    }
  })

  afterAll(async () => {
    await cleanupTestData({
      admin,
      orgId,
      userIds: [
        adminId,
        instructorId,
        otherInstructorId,
        studentId,
        rosterInstructorId,
        candidateAId,
        candidateBId,
      ],
    })
    await cleanupReferenceData({ admin, refs: [refs] })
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
        candidates: 0,
        unstartedCodes: 0,
        running: 0,
        finished: 0,
        notDue: false,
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

  describe('getRoster', () => {
    it('lists every candidate entry with its row shape', async () => {
      await signInAs(rosterEmail, password)
      const result = await getRoster(rosterId)
      expect(result.totalCount).toBe(2)
      expect(result.rows).toHaveLength(2)
      expect(result.rows.map((r) => r.name).sort()).toEqual([
        `Alice Candidate ${suffix}`,
        `Bob Candidate ${suffix}`,
      ])
      expect(new Map(result.rows.map((r) => [r.name, r.userId]))).toEqual(
        new Map([
          [`Alice Candidate ${suffix}`, candidateAId],
          [`Bob Candidate ${suffix}`, candidateBId],
        ]),
      )
      expect(result.rows[0]).toEqual({
        entryId: expect.any(String),
        userId: expect.any(String),
        name: expect.any(String),
        subjectShort: subjectCode,
        status: 'no_code',
        sessionId: null,
        startedAtMs: null,
        totalQuestions: null,
        answeredCount: null,
        timeLimitSeconds: null,
        lastActivity: null,
        score: null,
        passed: null,
        admittedAt: null,
        noteCount: 0,
        endReason: null,
        endActor: null,
        endReasonText: null,
        endedAt: null,
        subjectName: `Roster subject ${suffix}`,
        email: null,
        code: null,
        codeExpiresAt: null,
        codeEmailedAt: null,
        extraSeconds: 0,
      })
    })

    it('returns the exact admitted_at of an admitted entry and null for the other', async () => {
      const ADMITTED_AT = '2026-11-20T09:41:07.000Z'
      const clear = {
        id_checked_at: null,
        id_checked_by: null,
        admitted_at: null,
        admitted_by: null,
      }
      const target = { sitting_id: rosterId, user_id: candidateBId }
      const set = await admin
        .from('exam_sitting_entries')
        .update({
          id_checked_at: ADMITTED_AT,
          id_checked_by: rosterInstructorId,
          admitted_at: ADMITTED_AT,
          admitted_by: rosterInstructorId,
        })
        .match(target)
        .select('id')
      try {
        expect(set.error?.message ?? null).toBeNull()
        expect(set.data).toHaveLength(1)
        await signInAs(rosterEmail, password)
        const result = await getRoster(rosterId)
        const bob = result.rows.find((r) => r.name === `Bob Candidate ${suffix}`)
        const alice = result.rows.find((r) => r.name === `Alice Candidate ${suffix}`)
        expect(Date.parse(bob?.admittedAt ?? '')).toBe(Date.parse(ADMITTED_AT))
        expect(alice?.admittedAt).toBeNull()
      } finally {
        const undo = await admin.from('exam_sitting_entries').update(clear).match(target)
        expect(undo.error?.message ?? null).toBeNull()
      }
    })

    it('returns an empty roster for a sitting without entries', async () => {
      await signInAs(instructorEmail, password)
      await expect(getRoster(todayId)).resolves.toEqual({ rows: [], totalCount: 0 })
    })

    it('responds not-found for an unknown sitting', async () => {
      await signInAs(instructorEmail, password)
      await expect(getRoster(UNKNOWN_ID)).rejects.toThrow('NEXT_NOT_FOUND')
    })

    it('responds not-found for a sitting another instructor invigilates', async () => {
      await signInAs(instructorEmail, password)
      await expect(getRoster(foreignId)).rejects.toThrow('NEXT_NOT_FOUND')
    })

    it('refuses a student caller', async () => {
      await signInAs(studentEmail, password)
      await expect(getRoster(rosterId)).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    })
  })
})
