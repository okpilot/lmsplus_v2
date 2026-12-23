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
import { getSittingBirthDates } from './birth-dates-query'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const subjectCode = `BD${suffix}`.slice(0, 20)
const emailOf = (who: string) => `int-dob-${who}-${suffix}@test.local`

const userIds: string[] = []
let orgId: string
let sittingId: string
let confirmedId: string
let unconfirmedId: string
let withoutDateId: string
let refs: ReferenceIds | undefined

async function makeUser(who: string, role: 'admin' | 'instructor' | 'student'): Promise<string> {
  const id = await createTestUser({ admin, orgId, email: emailOf(who), password, role })
  userIds.push(id)
  return id
}

async function makeCandidate(
  who: string,
  subjectId: string,
  birth: { date_of_birth: string | null; date_of_birth_confirmed_at: string | null },
): Promise<string> {
  const id = await makeUser(who, 'student')
  const row = { organization_id: orgId, sitting_id: sittingId, user_id: id }
  const user = await admin.from('users').update(birth).eq('id', id).select('id')
  const candidate = await admin.from('exam_sitting_candidates').insert(row)
  const entry = await admin.from('exam_sitting_entries').insert({ ...row, subject_id: subjectId })
  const error = user.error ?? candidate.error ?? entry.error
  if (error || user.data?.length !== 1) throw new Error(`${who}: ${error?.message ?? 'no user'}`)
  return id
}

describe('the dates of birth of a sitting (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-dob ${suffix}`, slug: `int-dob-${suffix}` })
    const adminId = await makeUser('adm', 'admin')
    const instructorId = await makeUser('ins', 'instructor')
    await makeUser('oth', 'instructor')
    refs = await seedReferenceData({
      admin,
      subjectCode,
      subjectName: `Birth subject ${suffix}`,
      topicCode: `${subjectCode}-T`,
      topicName: `Birth topic ${suffix}`,
    })
    const noon = new Date()
    noon.setUTCHours(12, 0, 0, 0)
    const sitting = await admin
      .from('exam_sittings')
      .insert({
        organization_id: orgId,
        mode: 'remote',
        invigilator_id: instructorId,
        created_by: adminId,
        scheduled_at: noon.toISOString(),
      })
      .select('id')
      .single()
    if (sitting.error) throw new Error(`sitting: ${sitting.error.message}`)
    sittingId = sitting.data.id as string
    confirmedId = await makeCandidate('ca', refs.subjectId, {
      date_of_birth: '1990-05-04',
      date_of_birth_confirmed_at: '2026-01-02T00:00:00Z',
    })
    unconfirmedId = await makeCandidate('cb', refs.subjectId, {
      date_of_birth: '1985-12-31',
      date_of_birth_confirmed_at: null,
    })
    withoutDateId = await makeCandidate('cc', refs.subjectId, {
      date_of_birth: null,
      date_of_birth_confirmed_at: null,
    })
  })

  afterAll(async () => {
    await cleanupTestData({ admin, orgId, userIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  })

  it('gives the assigned instructor the text of each candidate', async () => {
    await signInAs(emailOf('ins'), password)
    const dates = await getSittingBirthDates(sittingId)
    expect(dates).toEqual(
      new Map([
        [confirmedId, 'Date of birth: 04 May 1990'],
        [unconfirmedId, 'Date of birth: 31 Dec 1985 · Not confirmed'],
        [withoutDateId, 'No date of birth'],
      ]),
    )
  })

  it('responds not-found for a sitting that another instructor invigilates', async () => {
    await signInAs(emailOf('oth'), password)
    await expect(getSittingBirthDates(sittingId)).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('refuses a candidate of the sitting', async () => {
    await signInAs(emailOf('ca'), password)
    await expect(getSittingBirthDates(sittingId)).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
  })
})
