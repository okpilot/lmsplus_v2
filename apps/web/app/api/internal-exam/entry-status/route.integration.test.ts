// App-layer integration tier — GET /api/internal-exam/entry-status against real Postgres under real RLS.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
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

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const FUTURE = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString()
const YESTERDAY = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString()

type Person = { id: string; email: string }
const people: Record<string, Person> = {}
let orgId = ''
let otherOrgId = ''
let adminId = ''
let otherAdminId = ''
let refs: ReferenceIds
let otherRefs: ReferenceIds
let openSittingId = ''
let dayEndedSittingId = ''
const entries: Record<string, string> = {}
const codeValues: string[] = []
const codeIds: Record<string, string> = {}

async function callRoute(): Promise<Response> {
  const { GET } = await import('./route')
  return GET(new Request('http://localhost/api/internal-exam/entry-status') as never)
}

async function signInWithConsent(key: string): Promise<void> {
  const p = people[key] as Person
  await signInAs(p.email, password)
  const jar = (globalThis as unknown as { __integrationCookieJar: Map<string, string> })
    .__integrationCookieJar
  jar.set(CONSENT_COOKIE, buildConsentCookieValue(p.id))
}

type Row = { id: string; admitted: boolean; sittingStatus: string }
async function rowsFor(key: string): Promise<{ status: number; rows: Row[]; text: string }> {
  await signInWithConsent(key)
  const res = await callRoute()
  const text = await res.text()
  return { status: res.status, rows: res.status === 200 ? (JSON.parse(text) as Row[]) : [], text }
}

async function mkUser(key: string, org: string): Promise<void> {
  const email = `int-es-${key}-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId: org, email, password, role: 'student' })
  people[key] = { id, email }
}

async function mkSitting(org: string, by: string, scheduledAt: string, open: boolean) {
  const { data, error } = await admin
    .from('exam_sittings')
    .insert({
      organization_id: org,
      mode: 'remote',
      invigilator_id: by,
      created_by: by,
      scheduled_at: scheduledAt,
      permitted_materials: `int-es-${suffix}`,
      ...(open ? { started_at: new Date().toISOString(), started_by: by } : {}),
    })
    .select('id')
    .single()
  if (error) throw new Error(`mkSitting: ${error.message}`)
  return data.id as string
}

async function mkEntry(
  key: string,
  org: string,
  sittingId: string,
  subjectId: string,
  code: Record<string, unknown> | null,
  admitted = false,
): Promise<string> {
  const p = people[key] as Person
  const { error: ce } = await admin
    .from('exam_sitting_candidates')
    .insert({ organization_id: org, sitting_id: sittingId, user_id: p.id })
  if (ce) throw new Error(`candidate: ${ce.message}`)
  const now = new Date().toISOString()
  const { data, error } = await admin
    .from('exam_sitting_entries')
    .insert({
      organization_id: org,
      sitting_id: sittingId,
      user_id: p.id,
      subject_id: subjectId,
      ...(admitted
        ? { id_checked_at: now, id_checked_by: adminId, admitted_at: now, admitted_by: adminId }
        : {}),
    })
    .select('id')
    .single()
  if (error) throw new Error(`entry: ${error.message}`)
  const entryId = data.id as string
  entries[key] = entryId
  if (code !== null) {
    const value = `ES-${key}-${suffix}`
    codeValues.push(value)
    const { data: kd, error: ke } = await admin
      .from('internal_exam_codes')
      .insert({
        code: value,
        organization_id: org,
        issued_by: adminId,
        sitting_entry_id: entryId,
        student_id: p.id,
        subject_id: subjectId,
        expires_at: FUTURE,
        ...code,
      })
      .select('id')
      .single()
    if (ke) throw new Error(`code: ${ke.message}`)
    codeIds[key] = kd.id as string
  }
  return entryId
}

describe('GET /api/internal-exam/entry-status (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-es ${suffix}`, slug: `int-es-${suffix}` })
    otherOrgId = await createTestOrg({
      admin,
      name: `int-es-other ${suffix}`,
      slug: `int-es-o-${suffix}`,
    })
    adminId = await createTestUser({
      admin,
      orgId,
      email: `int-es-admin-${suffix}@test.local`,
      password,
      role: 'admin',
    })
    otherAdminId = await createTestUser({
      admin,
      orgId: otherOrgId,
      email: `int-es-oadmin-${suffix}@test.local`,
      password,
      role: 'admin',
    })
    for (const k of ['a', 'b', 'consumed', 'voided', 'removed', 'legacy', 'inactive', 'dayend'])
      await mkUser(k, orgId)
    await mkUser('cross', otherOrgId)
    refs = await seedReferenceData({
      admin,
      subjectCode: `ES_${suffix}`,
      subjectName: `Entry Status ${suffix}`,
      topicCode: `ES_${suffix}_T1`,
      topicName: `Entry Status Topic ${suffix}`,
    })
    otherRefs = refs

    openSittingId = await mkSitting(orgId, adminId, new Date().toISOString(), true)
    await mkEntry('a', orgId, openSittingId, refs.subjectId, {})
    await mkEntry('b', orgId, openSittingId, refs.subjectId, {}, true)
    await mkEntry('inactive', orgId, openSittingId, refs.subjectId, {})

    const sess = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: (people.consumed as Person).id,
        mode: 'internal_exam',
      })
      .select('id')
      .single()
    if (sess.error) throw new Error(`session: ${sess.error.message}`)
    await mkEntry('consumed', orgId, openSittingId, refs.subjectId, {
      consumed_at: new Date().toISOString(),
      consumed_session_id: sess.data.id,
    })
    await mkEntry('voided', orgId, openSittingId, refs.subjectId, {
      voided_at: new Date().toISOString(),
      voided_by: adminId,
    })
    const removed = await mkEntry('removed', orgId, openSittingId, refs.subjectId, {})
    const rm = await admin
      .from('exam_sitting_entries')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', removed)
    if (rm.error) throw new Error(`remove entry: ${rm.error.message}`)

    const legacyValue = `ES-legacy-${suffix}`
    codeValues.push(legacyValue)
    const leg = await admin.from('internal_exam_codes').insert({
      code: legacyValue,
      organization_id: orgId,
      issued_by: adminId,
      student_id: (people.legacy as Person).id,
      subject_id: refs.subjectId,
      expires_at: FUTURE,
    })
    if (leg.error) throw new Error(`legacy: ${leg.error.message}`)

    dayEndedSittingId = await mkSitting(orgId, adminId, YESTERDAY, true)
    await mkEntry('dayend', orgId, dayEndedSittingId, refs.subjectId, {})

    const crossSitting = await mkSitting(otherOrgId, otherAdminId, new Date().toISOString(), true)
    await mkEntry('cross', otherOrgId, crossSitting, otherRefs.subjectId, {})
  })

  afterAll(async () => {
    const errors: string[] = []
    const step = async (label: string, fn: () => Promise<void>) => {
      try {
        await fn()
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    for (const org of [orgId, otherOrgId].filter(Boolean)) {
      for (const t of [
        'internal_exam_codes',
        'quiz_sessions',
        'exam_sitting_entries',
        'exam_sitting_candidates',
        'exam_sittings',
      ]) {
        await step(t, async () => {
          const { error } = await admin.from(t).delete().eq('organization_id', org)
          if (error) throw new Error(error.message)
        })
      }
    }
    const memberIds = Object.entries(people)
      .filter(([k]) => k !== 'cross')
      .map(([, p]) => p.id)
    await step('cleanup org', () =>
      cleanupTestData({ admin, orgId, userIds: [adminId, ...memberIds] }),
    )
    await step('cleanup other org', () =>
      cleanupTestData({
        admin,
        orgId: otherOrgId,
        userIds: [otherAdminId, (people.cross as Person).id],
      }),
    )
    if (errors.length === 0) {
      await step('cleanup reference', () => cleanupReferenceData({ admin, refs: [refs] }))
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  it('returns only the signed-in student their own unadmitted open row', async () => {
    const { status, rows } = await rowsFor('a')
    expect(status).toBe(200)
    expect(rows).toEqual([{ id: expect.any(String), admitted: false, sittingStatus: 'open' }])
    expect(Object.keys(rows[0] as Row)).toHaveLength(3)
  })

  it('returns admitted true for a student the sitting admitted', async () => {
    const { rows } = await rowsFor('b')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.admitted).toBe(true)
  })

  it('flips admitted from false to true after a service-role admit of all four columns', async () => {
    const before = await rowsFor('a')
    expect(before.rows[0]?.admitted).toBe(false)
    const now = new Date().toISOString()
    const up = await admin
      .from('exam_sitting_entries')
      .update({
        id_checked_at: now,
        id_checked_by: adminId,
        admitted_at: now,
        admitted_by: adminId,
      })
      .eq('id', entries.a as string)
      .select('id')
    expect(up.data).toHaveLength(1)
    const after = await rowsFor('a')
    expect(after.rows[0]?.admitted).toBe(true)
    expect(after.rows[0]?.id).toBe(before.rows[0]?.id)
  })

  it.each(['consumed', 'voided', 'removed', 'legacy'])('omits the %s row', async (key) => {
    const { status, rows } = await rowsFor(key)
    expect(status).toBe(200)
    expect(rows).toEqual([])
  })

  it('leaks no code value or sitting id in any body', async () => {
    const { text } = await rowsFor('a')
    for (const v of codeValues) expect(text).not.toContain(v)
    expect(text).not.toContain(openSittingId)
  })

  it('shows a cross-org student only their own org, never the other org rows', async () => {
    const cross = await rowsFor('cross')
    expect(cross.rows.map((r) => r.id)).toEqual([codeIds.cross])
    const a = await rowsFor('a')
    expect(a.rows.map((r) => r.id)).toContain(codeIds.a)
    expect(a.rows.map((r) => r.id)).not.toContain(codeIds.cross)
  })

  it('closes a day-ended open sitting on the call and omits its row', async () => {
    const { status, rows } = await rowsFor('dayend')
    expect(status).toBe(200)
    expect(rows).toEqual([])
    const s = await admin
      .from('exam_sittings')
      .select('status')
      .eq('id', dayEndedSittingId)
      .single()
    expect(s.data?.status).toBe('closed')
  })

  it('returns 403 inactive for a soft-deleted student', async () => {
    await signInWithConsent('inactive')
    const up = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', (people.inactive as Person).id)
      .select('id')
    expect(up.data).toHaveLength(1)
    const res = await callRoute()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'inactive' })
  })
})
