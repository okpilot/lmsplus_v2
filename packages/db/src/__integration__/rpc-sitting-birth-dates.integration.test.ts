import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { asPerson } from './as-person'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedReferenceData } from './seed'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

// #2319: the invigilator and the administrators see the date of birth of each candidate of a sitting.

const admin = getAdminClient()
const PW = 'test-pass-123'
const DAY = 86_400_000
const CONFIRMED_AT = '2026-03-02T10:00:00.000Z'
const COLUMNS = ['date_of_birth', 'date_of_birth_confirmed_at', 'role', 'user_id']

type Res = { data: unknown; error: { message: string } | null }
type Row = Record<string, unknown>
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Who = 'a1' | 'i1' | 'i2' | 'i3' | 's1' | 's2' | 's3' | 's4' | 's5' | 'b1' | 'bi1'

const suffix = fixtureSuffix()
const uid = {} as Record<Who, string>
const c: Record<string, Client> = {}
const userIds: string[] = []
const refsMade: Awaited<ReturnType<typeof seedReferenceData>>[] = []
let orgA: string
let orgB: string
let subA: string
let subB: string

const rowsOf = (r: Res, label: string): Row[] => {
  expect(r.error, label).toBeNull()
  expect(Array.isArray(r.data), `${label}: rows`).toBe(true)
  return r.data as Row[]
}
const ok = (r: { error: { message: string } | null }, label: string) =>
  expect(r.error, label).toBeNull()

async function mk(org: string, who: Who, role: 'admin' | 'instructor' | 'student') {
  const email = `dob-${who}-${suffix}@test.local`
  uid[who] = await createTestUser({
    admin,
    orgId: org,
    email,
    password: PW,
    role,
    fullName: `${who} ${suffix}`,
  })
  userIds.push(uid[who])
  c[who] = await getAuthenticatedClient({ email, password: PW })
}

async function setUser(who: Who, values: Row) {
  ok(await admin.from('users').update(values).eq('id', uid[who]).select('id'), `set ${who}`)
}

const setBirth = (who: Who, date: string | null, confirmedAt: string | null) =>
  setUser(who, { date_of_birth: date, date_of_birth_confirmed_at: confirmedAt })

beforeAll(async () => {
  orgA = await createTestOrg({ admin, name: `dob A ${suffix}`, slug: `dob-a-${suffix}` })
  orgB = await createTestOrg({ admin, name: `dob B ${suffix}`, slug: `dob-b-${suffix}` })
  await mk(orgA, 'a1', 'admin')
  await mk(orgA, 'i1', 'instructor')
  await mk(orgA, 'i2', 'instructor')
  await mk(orgA, 'i3', 'instructor')
  for (const s of ['s1', 's2', 's3', 's4', 's5'] as const) await mk(orgA, s, 'student')
  await mk(orgB, 'b1', 'admin')
  await mk(orgB, 'bi1', 'instructor')
  for (const code of ['BA', 'BB']) {
    const refs = await seedReferenceData({
      admin,
      subjectCode: `${code}${suffix}`,
      subjectName: `Birth ${code} ${suffix}`,
      topicCode: `${code}${suffix}-01`,
      topicName: `Birth topic ${code} ${suffix}`,
    })
    refsMade.push(refs)
    ok(
      await admin.from('exam_configs').insert({
        organization_id: orgA,
        subject_id: refs.subjectId,
        enabled: true,
        total_questions: 10,
        time_limit_seconds: 1800,
        pass_mark: 75,
      }),
      'exam config',
    )
  }
  subA = refsMade[0]?.subjectId as string
  subB = refsMade[1]?.subjectId as string
}, 120_000)

afterEach(async () => {
  const wipe = psql(
    `DELETE FROM public.exam_sitting_entries WHERE organization_id IN ('${orgA}','${orgB}'); DELETE FROM public.exam_sitting_candidates WHERE organization_id IN ('${orgA}','${orgB}'); DELETE FROM public.exam_sittings WHERE organization_id IN ('${orgA}','${orgB}');`,
  )
  const errors = wipe.err === '' ? [] : [`wipe: ${wipe.err}`]
  for (const who of ['i3', 's1', 's4'] as const) {
    const { error } = await admin
      .from('users')
      .update({ deleted_at: null, organization_id: orgA })
      .eq('id', uid[who])
      .select('id')
    if (error) errors.push(`restore ${who}: ${error.message}`)
  }
  if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
})

afterAll(async () => {
  await cleanupTestData({ admin, orgId: orgA, userIds })
  await cleanupTestData({ admin, orgId: orgB, userIds })
  await cleanupReferenceData({ admin, refs: refsMade })
}, 120_000)

type State = 'scheduled' | 'open' | 'closed' | 'cancelled'

async function sitting(o: { state?: State; day?: number; inv?: Who } = {}): Promise<string> {
  const state = o.state ?? 'scheduled'
  const midnight = new Date()
  midnight.setUTCHours(0, 0, 0, 0)
  const scheduled = new Date(midnight.getTime() + (o.day ?? 0) * DAY + 9 * 3_600_000)
  const started = Math.min(Date.now() - 2000, scheduled.getTime())
  const row: Row = {
    organization_id: orgA,
    scheduled_at: scheduled.toISOString(),
    mode: 'remote',
    invigilator_id: uid[o.inv ?? 'i1'],
    created_by: uid.a1,
  }
  if (state === 'open' || state === 'closed') {
    row.started_at = new Date(started).toISOString()
    row.started_by = uid.a1
  }
  if (state === 'closed') {
    row.closed_at = new Date(started + 1000).toISOString()
    row.closed_by = uid.a1
  }
  if (state === 'cancelled') {
    row.deleted_at = new Date().toISOString()
    row.deleted_by = uid.a1
  }
  const res = await admin.from('exam_sittings').insert(row).select('id').single()
  ok(res, 'seed sitting')
  return (res.data as { id: string }).id
}

async function enter(sit: string, who: Who, subjects: string[] = [subA]): Promise<string[]> {
  ok(
    await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgA, sitting_id: sit, user_id: uid[who] }),
    'candidate',
  )
  const res = await admin
    .from('exam_sitting_entries')
    .insert(
      subjects.map((subject_id) => ({
        organization_id: orgA,
        sitting_id: sit,
        user_id: uid[who],
        subject_id,
      })),
    )
    .select('id')
  ok(res, 'entries')
  return (res.data as { id: string }[]).map((e) => e.id)
}

const read = async (who: string, sit: string): Promise<Res> =>
  (await (c[who] ?? getAnonClient()).rpc('get_sitting_birth_dates', { p_sitting_id: sit })) as Res

const byUser = (rows: Row[]) => new Map(rows.map((r) => [r.user_id as string, r]))

describe('the dates of birth of the candidates of a sitting', () => {
  it.each([
    ['the assigned instructor', 'i1'],
    ['an administrator of the organisation', 'a1'],
  ])(
    'gives %s one row for each candidate with the stored date and confirmation',
    async (_label, who) => {
      await setBirth('s1', '1990-05-04', CONFIRMED_AT)
      await setBirth('s2', '1985-12-31', null)
      await setBirth('s3', null, null)
      await setBirth('s4', '2001-02-28', CONFIRMED_AT)
      await setBirth('s5', '1999-09-09', CONFIRMED_AT)
      const sit = await sitting()
      await enter(sit, 's1', [subA, subB])
      await enter(sit, 's2')
      await enter(sit, 's3')
      await enter(sit, 's4')
      const [removed] = await enter(sit, 's5')
      ok(
        await admin
          .from('exam_sitting_entries')
          .update({ deleted_at: new Date().toISOString(), deleted_by: uid.a1 })
          .eq('id', removed as string)
          .select('id'),
        'remove entry',
      )
      await setUser('s4', { deleted_at: new Date().toISOString() })

      const rows = rowsOf(await read(who, sit), who)

      expect(rows.map((r) => r.user_id).sort()).toEqual([uid.s1, uid.s2, uid.s3, uid.s4].sort())
      expect(Object.keys(rows[0] as Row).sort()).toEqual(COLUMNS)
      const got = byUser(rows)
      expect(got.get(uid.s1)).toMatchObject({ role: 'student', date_of_birth: '1990-05-04' })
      expect(new Date(got.get(uid.s1)?.date_of_birth_confirmed_at as string).toISOString()).toBe(
        CONFIRMED_AT,
      )
      expect(got.get(uid.s2)).toMatchObject({
        date_of_birth: '1985-12-31',
        date_of_birth_confirmed_at: null,
      })
      expect(got.get(uid.s3)).toMatchObject({
        date_of_birth: null,
        date_of_birth_confirmed_at: null,
      })
      expect(got.get(uid.s4)).toMatchObject({ date_of_birth: '2001-02-28' })
    },
  )

  it('gives no date of a person who now belongs to another organisation', async () => {
    const sit = await sitting()
    await enter(sit, 's1')
    await enter(sit, 's2')
    await setUser('s1', { organization_id: orgB })

    const rows = rowsOf(await read('a1', sit), 'admin')

    expect(rows.map((r) => r.user_id)).toEqual([uid.s2])
  })

  it.each([
    ['an instructor who is not assigned', 'i2', 'sitting_not_found'],
    ['an administrator of another organisation', 'b1', 'sitting_not_found'],
    ['an instructor of another organisation', 'bi1', 'sitting_not_found'],
    ['a student of the sitting', 's1', 'not_staff'],
    ['a visitor', 'anon', 'permission denied for function get_sitting_birth_dates'],
  ])('refuses %s', async (_label, who, message) => {
    const sit = await sitting()
    await enter(sit, 's1')
    expect(rowsOf(await read('i1', sit), 'assigned instructor')).toHaveLength(1)

    const res = await read(who, sit)

    expect(res.error?.message).toBe(message)
    expect(res.data).toBeNull()
  })

  it('refuses an invigilator after the sitting is assigned to another instructor', async () => {
    const sit = await sitting()
    await enter(sit, 's1')
    expect(rowsOf(await read('i1', sit), 'before')).toHaveLength(1)
    ok(
      await admin
        .from('exam_sittings')
        .update({ invigilator_id: uid.i2 })
        .eq('id', sit)
        .select('id'),
      'reassign',
    )

    const res = await read('i1', sit)

    expect(res.error?.message).toBe('sitting_not_found')
    expect(res.data).toBeNull()
    expect(rowsOf(await read('i2', sit), 'new invigilator')).toHaveLength(1)
  })

  it('refuses a deactivated instructor who was assigned', async () => {
    const sit = await sitting({ inv: 'i3' })
    await enter(sit, 's1')
    expect(rowsOf(await read('i3', sit), 'before')).toHaveLength(1)
    await setUser('i3', { deleted_at: new Date().toISOString() })

    const res = await asPerson(uid.i3).rpc('get_sitting_birth_dates', { p_sitting_id: sit })

    expect(res.error?.message).toBe('not_staff')
    expect(res.data).toBeNull()
  })

  it.each([
    ['a cancelled sitting', { state: 'cancelled' as const }],
    ['a scheduled sitting of a past day', { day: -2 }],
  ])('answers sitting_not_found for %s', async (_label, shape) => {
    const live = await sitting()
    await enter(live, 's2')
    const sit = await sitting(shape)
    await enter(sit, 's1')

    for (const who of ['i1', 'a1']) {
      expect(rowsOf(await read(who, live), `${who} live sitting`)).toHaveLength(1)
      const res = await read(who, sit)
      expect(res.error?.message, who).toBe('sitting_not_found')
      expect(res.data).toBeNull()
    }
  })

  it('gives the rows of a closed sitting', async () => {
    const sit = await sitting({ state: 'closed' })
    await enter(sit, 's1')

    for (const who of ['i1', 'a1']) {
      expect(rowsOf(await read(who, sit), who).map((r) => r.user_id)).toEqual([uid.s1])
    }
  })

  it('changes nothing when it reads an open sitting whose day ended', async () => {
    const sit = await sitting({ state: 'open', day: -2 })
    await enter(sit, 's1')
    const snapshot = async () => {
      const s = await admin.from('exam_sittings').select('*').eq('id', sit).single()
      const e = await admin.from('exam_sitting_entries').select('*').eq('sitting_id', sit)
      const a = await admin
        .from('audit_events')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', orgA)
      ok(s, 'sitting')
      ok(e, 'entries')
      ok(a, 'events')
      return { sitting: s.data, entries: e.data, events: a.count }
    }
    const before = await snapshot()

    expect(rowsOf(await read('i1', sit), 'read')).toHaveLength(1)

    expect(await snapshot()).toEqual(before)
  })
})
