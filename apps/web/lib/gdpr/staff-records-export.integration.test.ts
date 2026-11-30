// App-layer integration tier — admin vs self GDPR export of staff notes and incidents (#1778)
// against real Postgres. Admin client = service role (tables are deny-all for `authenticated`).
import { createServerSupabaseClient } from '@repo/db/server'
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
import { collectUserData } from './collect-user-data'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const studentEmail = `int-gdpr-sr-s-${suffix}@test.local`
const KEYS = ['exam_attempt_notes', 'exam_attempt_notes_authored', 'exam_sitting_incidents']

let orgId: string
let otherOrgId: string
let adminId: string
let instructorId: string
let instructor2Id: string
let studentId: string
let otherStudentId: string
let refs: ReferenceIds
let sittingId: string
let sessionS: string
let sessionOther: string
const ids: Record<string, string> = {}

async function seedSession(userId: string): Promise<string> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: userId,
      mode: 'quick_quiz',
      subject_id: refs.subjectId,
      config: {},
      total_questions: 0,
    })
    .select('id')
    .single()
  if (error) throw new Error(`seedSession: ${error.message}`)
  return data.id as string
}

async function seedNote(
  key: string,
  sessionId: string,
  studentOf: string,
  text: string,
  extra = {},
) {
  const { data, error } = await admin
    .from('exam_attempt_notes')
    .insert({
      organization_id: orgId,
      session_id: sessionId,
      student_id: studentOf,
      author_id: instructorId,
      note: text,
      ...extra,
    })
    .select('id')
    .single()
  if (error) throw new Error(`seedNote ${key}: ${error.message}`)
  ids[key] = data.id as string
}

async function seedIncident(key: string, text: string, extra = {}) {
  const { data, error } = await admin
    .from('exam_sitting_incidents')
    .insert({
      organization_id: orgId,
      sitting_id: sittingId,
      category: 'disturbance',
      incident_text: text,
      author_id: instructorId,
      ...extra,
    })
    .select('id')
    .single()
  if (error) throw new Error(`seedIncident ${key}: ${error.message}`)
  ids[key] = data.id as string
}

const rowsOf = (payload: unknown, key: string) =>
  ((payload as Record<string, unknown>)[key] ?? []) as Array<Record<string, unknown>>

describe('collectUserData staff records (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `gdpr sr ${suffix}`, slug: `gdpr-sr-${suffix}` })
    otherOrgId = await createTestOrg({
      admin,
      name: `gdpr sr2 ${suffix}`,
      slug: `gdpr-sr2-${suffix}`,
    })
    adminId = await createTestUser({
      admin,
      orgId,
      email: `adm-${studentEmail}`,
      password,
      role: 'admin',
    })
    instructorId = await createTestUser({
      admin,
      orgId,
      email: `ins-${studentEmail}`,
      password,
      role: 'instructor',
    })
    instructor2Id = await createTestUser({
      admin,
      orgId,
      email: `ins2-${studentEmail}`,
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
    otherStudentId = await createTestUser({
      admin,
      orgId,
      email: `oth-${studentEmail}`,
      password,
      role: 'student',
    })
    refs = await seedReferenceData({
      admin,
      subjectCode: `GSR_${suffix}`,
      subjectName: `Gdpr Staff Records Subject ${suffix}`,
      topicCode: `GSR_${suffix}_T1`,
      topicName: `Gdpr Staff Records Topic ${suffix}`,
    })
    const { data: sitting, error } = await admin
      .from('exam_sittings')
      .insert({
        organization_id: orgId,
        mode: 'remote',
        invigilator_id: instructorId,
        created_by: adminId,
        scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      })
      .select('id')
      .single()
    if (error) throw new Error(`seed sitting: ${error.message}`)
    sittingId = sitting.id as string
    sessionS = await seedSession(studentId)
    sessionOther = await seedSession(otherStudentId)
    const now = new Date().toISOString()
    await seedNote('live', sessionS, studentId, 'Live note about S')
    await seedNote('edited', sessionS, studentId, 'Edited wording', {
      edited_by: adminId,
      edited_at: now,
    })
    await seedNote('deleted', sessionS, studentId, 'Deleted note about S', {
      deleted_by: adminId,
      deleted_at: now,
    })
    await seedNote('other', sessionOther, otherStudentId, 'Note about someone else')
    await seedNote('otherAuthor', sessionOther, otherStudentId, 'Note by second instructor', {
      author_id: instructor2Id,
    })
    await seedIncident('incidentLive', 'Live incident')
    await seedIncident('incidentOtherAuthor', 'Incident by second instructor', {
      author_id: instructor2Id,
    })
    await seedIncident('incidentDeleted', 'Deleted incident', {
      deleted_by: adminId,
      deleted_at: now,
    })
  }, 60_000)

  afterAll(async () => {
    await cleanupTestData({
      admin,
      orgId,
      userIds: [adminId, instructorId, instructor2Id, studentId, otherStudentId],
    })
    await cleanupTestData({ admin, orgId: otherOrgId, userIds: [] })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 60_000)

  it('admin export of the student includes notes about them: current text, edited and soft-deleted rows, not others', async () => {
    const payload = await collectUserData(admin, studentId, {
      staffRecords: { organizationId: orgId },
    })
    expect(payload.warnings).toEqual([])
    const notes = new Map(rowsOf(payload, 'exam_attempt_notes').map((n) => [n.id, n]))
    expect([...notes.keys()].sort()).toEqual([ids.live, ids.edited, ids.deleted].sort())
    expect(notes.get(ids.live)).toMatchObject({
      note: 'Live note about S',
      edited_at: null,
      deleted_at: null,
    })
    expect(notes.get(ids.edited)).toMatchObject({ note: 'Edited wording' })
    expect(notes.get(ids.edited)?.edited_at).not.toBeNull()
    expect(notes.get(ids.deleted)).toMatchObject({ note: 'Deleted note about S' })
    expect(notes.get(ids.deleted)?.deleted_at).not.toBeNull()
    expect(notes.has(ids.other)).toBe(false)
  })

  it('admin export of the staff user lists authored notes and incidents (deleted included) as metadata only', async () => {
    const payload = await collectUserData(admin, instructorId, {
      staffRecords: { organizationId: orgId },
    })
    expect(payload.warnings).toEqual([])
    const notes = rowsOf(payload, 'exam_attempt_notes_authored')
    expect(notes.map((n) => n.id).sort()).toEqual(
      [ids.live, ids.edited, ids.deleted, ids.other].sort(),
    )
    const incidents = rowsOf(payload, 'exam_sitting_incidents')
    expect(incidents.map((i) => i.id).sort()).toEqual(
      [ids.incidentLive, ids.incidentDeleted].sort(),
    )
    for (const n of notes) {
      expect(Object.keys(n)).not.toContain('note')
      expect(Object.keys(n)).not.toContain('student_id')
      expect(Object.keys(n)).toEqual(
        expect.arrayContaining(['id', 'session_id', 'created_at', 'edited_at', 'deleted_at']),
      )
    }
    for (const i of incidents) {
      expect(Object.keys(i)).not.toContain('incident_text')
      expect(Object.keys(i)).not.toContain('student_id')
      expect(Object.keys(i)).toEqual(
        expect.arrayContaining([
          'id',
          'sitting_id',
          'category',
          'created_at',
          'edited_at',
          'deleted_at',
        ]),
      )
    }
    expect(notes.map((n) => n.id)).not.toContain(ids.otherAuthor)
    expect(incidents.map((i) => i.id)).not.toContain(ids.incidentOtherAuthor)
    expect(JSON.stringify(payload)).not.toContain('Live incident')
    expect(JSON.stringify(payload)).not.toContain('Live note about S')
  })

  it('self export (user client) of the student carries none of the three keys and no warning', async () => {
    await signInAs(studentEmail, password)
    const payload = await collectUserData(await createServerSupabaseClient(), studentId)
    for (const k of KEYS) expect(Object.keys(payload)).not.toContain(k)
    expect(payload.warnings).toEqual([])
    expect(JSON.stringify(payload)).not.toContain('Live note about S')
  })

  it('an admin of another organization gets no rows for an org-A subject', async () => {
    const student = await collectUserData(admin, studentId, {
      staffRecords: { organizationId: otherOrgId },
    })
    expect(rowsOf(student, 'exam_attempt_notes')).toEqual([])
    const staff = await collectUserData(admin, instructorId, {
      staffRecords: { organizationId: otherOrgId },
    })
    expect(rowsOf(staff, 'exam_attempt_notes_authored')).toEqual([])
    expect(rowsOf(staff, 'exam_sitting_incidents')).toEqual([])
  })
})
