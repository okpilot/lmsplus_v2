import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
const DAY = 86_400_000

const psqlRetry = (stmt: string): ReturnType<typeof psql> => {
  let res = psql(stmt)
  for (let attempt = 1; attempt < 3 && res.err.includes('deadlock detected'); attempt++) {
    res = psql(stmt)
  }
  return res
}

const installTrip = (fn: string, ids: string): { err: string } => {
  let setup = psqlRetry(
    `CREATE FUNCTION public.${fn}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'fx_e8_write_attempted'; END $f$;`,
  )
  if (setup.err === '') {
    setup = psqlRetry(
      `CREATE TRIGGER ${fn}_s BEFORE UPDATE ON public.exam_sittings FOR EACH ROW WHEN (NEW.id IN (${ids})) EXECUTE FUNCTION public.${fn}();`,
    )
  }
  if (setup.err === '') {
    setup = psqlRetry(
      `CREATE TRIGGER ${fn}_a BEFORE INSERT ON public.audit_events FOR EACH ROW WHEN (NEW.resource_id IN (${ids})) EXECUTE FUNCTION public.${fn}();`,
    )
  }
  return { err: setup.err }
}

const dropTrip = (fn: string): { err: string } => {
  const results = [
    psqlRetry(`DROP TRIGGER IF EXISTS ${fn}_s ON public.exam_sittings;`),
    psqlRetry(`DROP TRIGGER IF EXISTS ${fn}_a ON public.audit_events;`),
    psqlRetry(`DROP FUNCTION IF EXISTS public.${fn}();`),
  ]
  return { err: results.find((r) => r.err !== '')?.err ?? '' }
}

type Row = Record<string, unknown>
type Res = { data: unknown; error: { message: string } | null }
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>

const noError = (r: Res, label: string): void => {
  expect(r.error, label).toBeNull()
}
const mustRows = (r: Res, label: string): Row[] => {
  noError(r, label)
  expect(Array.isArray(r.data), `${label}: rows`).toBe(true)
  return r.data as Row[]
}
const mustRow = <T extends Row = Row>(r: Res, label: string): T => {
  noError(r, label)
  expect(
    r.data !== null && typeof r.data === 'object' && !Array.isArray(r.data),
    `${label}: row`,
  ).toBe(true)
  return r.data as T
}
const iso = (ms: number) => new Date(ms).toISOString()

describe('RPC: invigilation staff reads — edges', () => {
  const suffix = fixtureSuffix()
  let org: string
  const userIds: string[] = []
  const uid: Record<'a1' | 'a2' | 's1' | 's2', string> = { a1: '', a2: '', s1: '', s2: '' }
  let ac: Client
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let subject: string
  let n = 0

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `invE ${suffix}`, slug: `inve-${suffix}` })
    for (const [t, role] of [
      ['a1', 'admin'],
      ['a2', 'admin'],
      ['s1', 'student'],
      ['s2', 'student'],
    ] as const) {
      const email = `inve-${t}-${suffix}@test.local`
      uid[t] = await createTestUser({
        admin,
        orgId: org,
        email,
        password: PW,
        role,
        fullName: `${t} ${suffix}`,
      })
      userIds.push(uid[t])
      if (t === 'a1') ac = await getAuthenticatedClient({ email, password: PW })
    }
    refs = await seedReferenceData({
      admin,
      subjectCode: `IE${suffix}`,
      subjectName: `Inv E ${suffix}`,
      topicCode: `IE${suffix}-01`,
      topicName: `Inv E Topic ${suffix}`,
    })
    subject = refs.subjectId
  }, 120_000)

  afterEach(async () => {
    const wipe = psql(
      `DELETE FROM public.internal_exam_codes WHERE organization_id = '${org}' AND sitting_entry_id IS NOT NULL; DELETE FROM public.exam_sitting_entries WHERE organization_id = '${org}'; DELETE FROM public.exam_sitting_candidates WHERE organization_id = '${org}'; DELETE FROM public.exam_sittings WHERE organization_id = '${org}';`,
    )
    expect(wipe.err).toBe('')
    noError(
      await admin
        .from('quiz_sessions')
        .update({ deleted_at: iso(Date.now()) })
        .eq('organization_id', org)
        .is('deleted_at', null)
        .select('id'),
      'reset sessions',
    )
  })
  afterAll(async () => {
    await cleanupTestData({ admin, orgId: org, userIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 120_000)

  async function sitting(
    dayOffset: number,
    id?: string,
    o: { scheduledOnly?: boolean; startedBy?: string } = {},
  ): Promise<string> {
    const d = new Date()
    d.setUTCHours(9, 0, 0, 0)
    const scheduled = d.getTime() + dayOffset * DAY
    return mustRow<{ id: string }>(
      (await admin
        .from('exam_sittings')
        .insert({
          ...(id ? { id } : {}),
          organization_id: org,
          scheduled_at: iso(scheduled),
          mode: 'remote',
          invigilator_id: uid.a1,
          created_by: uid.a1,
          ...(o.scheduledOnly
            ? {}
            : {
                started_at: iso(Math.min(Date.now() - 2000, scheduled)),
                started_by: o.startedBy ?? uid.a1,
              }),
        })
        .select('id')
        .single()) as Res,
      'sitting',
    ).id
  }
  async function entry(sit: string, user: string): Promise<string> {
    noError(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: org, sitting_id: sit, user_id: user })
        .select('id'),
      'cand',
    )
    return mustRow<{ id: string }>(
      (await admin
        .from('exam_sitting_entries')
        .insert({ organization_id: org, sitting_id: sit, user_id: user, subject_id: subject })
        .select('id')
        .single()) as Res,
      'entry',
    ).id
  }
  async function session(
    student: string,
    o: { limit: number | null; startedAgoMs: number; extra?: number },
  ): Promise<string> {
    return mustRow<{ id: string }>(
      (await admin
        .from('quiz_sessions')
        .insert({
          organization_id: org,
          student_id: student,
          mode: 'internal_exam',
          subject_id: subject,
          config: { pass_mark: 75, question_ids: [] },
          total_questions: 7,
          time_limit_seconds: o.limit,
          extra_seconds: o.extra ?? 0,
          started_at: iso(Date.now() - o.startedAgoMs),
          ended_at: null,
        })
        .select('id')
        .single()) as Res,
      'session',
    ).id
  }
  async function code(entryId: string, user: string, o: { expired?: boolean; session?: string }) {
    const row: Row = {
      code: `IE${suffix}${++n}`,
      subject_id: subject,
      student_id: user,
      issued_by: uid.a1,
      organization_id: org,
      sitting_entry_id: entryId,
      expires_at: iso(Date.now() + (o.expired ? -3_600_000 : 7_200_000)),
    }
    if (o.session) {
      row.consumed_at = iso(Date.now())
      row.consumed_session_id = o.session
    }
    noError(await admin.from('internal_exam_codes').insert(row).select('id'), 'code')
  }
  const get = (sit: string) =>
    ac.rpc('get_invigilation_sitting', { p_sitting_id: sit }) as PromiseLike<Res>
  const roster = (sit: string) =>
    ac.rpc('list_invigilation_roster', {
      p_sitting_id: sit,
      p_limit: 500,
      p_offset: 0,
    }) as PromiseLike<Res>

  it('E1: a day-ended open sitting outside the lazy batch is closed on read and prunes passed entries', async () => {
    // close_expired_sittings closes 3 per call, ordered by id: 3 lower ids leave the target to the own-sitting close.
    for (const k of [1, 2, 3]) await sitting(-1, `00000000-0000-4000-8000-00000000000${k}`)
    const s = await sitting(-1, '10000000-0000-4000-8000-000000000000')
    const e1 = await entry(s, uid.s1)
    await entry(s, uid.s2)
    const passed = await session(uid.s2, { limit: null, startedAgoMs: 3_600_000 })
    noError(
      await admin
        .from('quiz_sessions')
        .update({ ended_at: iso(Date.now() - 1_800_000), passed: true, score_percentage: 90 })
        .eq('id', passed)
        .select('id'),
      'pass',
    )
    const [row] = mustRows(await get(s), 'get')
    expect(row?.status).toBe('closed')
    const sched = new Date(row?.scheduled_at as string)
    const dayEnd = Date.UTC(sched.getUTCFullYear(), sched.getUTCMonth(), sched.getUTCDate() + 1)
    expect(new Date(row?.closed_at as string).getTime()).toBe(dayEnd - 1)
    const stored = mustRow<{ status: string; closed_at: string }>(
      (await admin.from('exam_sittings').select('status, closed_at').eq('id', s).single()) as Res,
      'stored',
    )
    expect(stored.status).toBe('closed')
    expect(new Date(stored.closed_at).getTime()).toBe(dayEnd - 1)
    const rows = mustRows(await roster(s), 'roster')
    expect(rows.map((r) => r.entry_id)).toEqual([e1])
  })

  it('E1b: roster read first on a day-ended open sitting lists the same entries as get afterwards', async () => {
    for (const k of [1, 2, 3]) await sitting(-1, `00000000-0000-4000-8000-00000000000${k}`)
    const s = await sitting(-1, '10000000-0000-4000-8000-000000000000')
    const e1 = await entry(s, uid.s1)
    await entry(s, uid.s2)
    await code(e1, uid.s1, {})
    const rows = mustRows(await roster(s), 'roster')
    const [g] = mustRows(await get(s), 'get')
    expect(rows).toHaveLength(2)
    expect(g?.entries).toBe(rows.length)
    expect(g?.status).toBe('closed')
  })

  it('E2: an unended attempt past its time limit is finished, not running, with no score', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    const e2 = await entry(s, uid.s2)
    const overdue = await session(uid.s1, { limit: 1800, startedAgoMs: 3_600_000 })
    const live = await session(uid.s2, { limit: 1800, startedAgoMs: 60_000 })
    await code(e1, uid.s1, { session: overdue })
    await code(e2, uid.s2, { session: live })
    const rows = mustRows(await roster(s), 'roster')
    const byEntry = (id: string) => rows.find((r) => r.entry_id === id) as Row
    expect(byEntry(e1).status).toBe('finished')
    expect(byEntry(e1).score).toBeNull()
    expect(byEntry(e1).passed).toBeNull()
    expect(byEntry(e2).status).toBe('running')
    const [g] = mustRows(await get(s), 'get')
    expect(g?.running).toBe(1)
    expect(g?.finished).toBe(1)
  })

  it('E2b: an unended attempt within the 30 s grace past its time limit is still running', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    await code(e1, uid.s1, {
      session: await session(uid.s1, { limit: 1800, startedAgoMs: 1_810_000 }),
    })
    const rows = mustRows(await roster(s), 'roster')
    expect(rows[0]?.status).toBe('running')
    const [g] = mustRows(await get(s), 'get')
    expect(g?.running).toBe(1)
    expect(g?.finished).toBe(0)
  })

  it('E2c: past limit+30 an attempt with extra_seconds is still running (roster and sitting counts) until limit+extra+30', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    const e2 = await entry(s, uid.s2)
    await code(e1, uid.s1, {
      session: await session(uid.s1, { limit: 1800, startedAgoMs: 1_900_000, extra: 600 }),
    })
    await code(e2, uid.s2, {
      session: await session(uid.s2, { limit: 1800, startedAgoMs: 1_900_000 }),
    })
    const rows = mustRows(await roster(s), 'roster')
    const status = (id: string) => rows.find((r) => r.entry_id === id)?.status
    expect(status(e1)).toBe('running')
    expect(status(e2)).toBe('finished')
    const [g] = mustRows(await get(s), 'get')
    expect(g?.running, 'get_invigilation_sitting counts the extra-seconds attempt as running').toBe(
      1,
    )
    expect(g?.finished).toBe(1)
  })

  it('E3: an unlimited unended attempt stays running', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    await code(e1, uid.s1, {
      session: await session(uid.s1, { limit: null, startedAgoMs: 7_200_000 }),
    })
    const rows = mustRows(await roster(s), 'roster')
    expect(rows[0]?.status).toBe('running')
    const [g] = mustRows(await get(s), 'get')
    expect(g?.running).toBe(1)
  })

  it('E4: answered_count is NULL without a session and 0 with an answerless session', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    const e2 = await entry(s, uid.s2)
    await code(e1, uid.s1, {})
    await code(e2, uid.s2, {
      session: await session(uid.s2, { limit: null, startedAgoMs: 60_000 }),
    })
    const rows = mustRows(await roster(s), 'roster')
    expect((rows.find((r) => r.entry_id === e1) as Row).answered_count).toBeNull()
    expect((rows.find((r) => r.entry_id === e2) as Row).answered_count).toBe(0)
  })

  it('E6: a voided consumed code with an unended session counts as neither running nor finished', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    await code(e1, uid.s1, {
      session: await session(uid.s1, { limit: null, startedAgoMs: 60_000 }),
    })
    noError(
      await admin
        .from('internal_exam_codes')
        .update({ voided_at: iso(Date.now()), voided_by: uid.a1 })
        .eq('sitting_entry_id', e1)
        .select('id'),
      'void code',
    )
    const rows = mustRows(await roster(s), 'roster')
    expect(rows[0]?.status).toBe('voided_attempt')
    const [g] = mustRows(await get(s), 'get')
    expect(g?.running).toBe(0)
    expect(g?.finished).toBe(0)
  })

  it('E5: an expired unconsumed code is not counted in unstarted_codes', async () => {
    const s = await sitting(0)
    const e1 = await entry(s, uid.s1)
    const e2 = await entry(s, uid.s2)
    await code(e1, uid.s1, { expired: true })
    await code(e2, uid.s2, {})
    const rows = mustRows(await roster(s), 'roster')
    expect((rows.find((r) => r.entry_id === e1) as Row).status).toBe('expired')
    const [g] = mustRows(await get(s), 'get')
    expect(g?.unstarted_codes).toBe(1)
  })

  it('E7: an open, not-day-ended sitting prunes an entry whose student passed elsewhere', async () => {
    const s = await sitting(0, undefined, { startedBy: uid.a2 })
    const e1 = await entry(s, uid.s1)
    const e2 = await entry(s, uid.s2)
    await code(e1, uid.s1, {})
    await code(e2, uid.s2, {})
    const passed = await session(uid.s2, { limit: null, startedAgoMs: 3_600_000 })
    noError(
      await admin
        .from('quiz_sessions')
        .update({ ended_at: iso(Date.now() - 1_800_000), passed: true, score_percentage: 90 })
        .eq('id', passed)
        .select('id'),
      'pass',
    )
    const [g] = mustRows(await get(s), 'get')
    expect(g?.status).toBe('open')
    expect(g?.entries).toBe(1)
    expect(g?.unstarted_codes).toBe(1)
    const rows = mustRows(await roster(s), 'roster')
    expect(rows.map((r) => r.entry_id)).toEqual([e1])
    const audit = mustRows(
      (await admin
        .from('audit_events')
        .select('actor_id')
        .eq('resource_id', s)
        .eq('event_type', 'exam_sitting.entry_auto_removed')) as Res,
      'audit',
    )
    expect(audit.map((a) => a.actor_id)).toEqual([uid.a2])
  })

  it('E8: a day-ended scheduled sitting is sitting_not_found on read and nothing is written', async () => {
    const main = await sitting(-1, undefined, { scheduledOnly: true })
    const control = await sitting(-1)
    const fn = `fx_e8_trip_${suffix.replaceAll('-', '_')}`
    const ids = `'${main}', '${control}'`
    const setup = installTrip(fn, ids)
    let failure: unknown
    try {
      expect(setup.err, 'trip setup').toBe('')
      const before = mustRow(
        (await admin.from('exam_sittings').select('*').eq('id', main).single()) as Res,
        'before',
      )
      for (const r of [await get(main), await roster(main)]) {
        expect(r.error?.message).toBe('sitting_not_found')
      }
      const after = mustRow(
        (await admin.from('exam_sittings').select('*').eq('id', main).single()) as Res,
        'after',
      )
      expect(after).toEqual(before)
      expect(after.deleted_at).toBeNull()
      const cancelled = mustRows(
        (await admin
          .from('audit_events')
          .select('id')
          .eq('resource_id', main)
          .eq('event_type', 'exam_sitting.cancelled')) as Res,
        'audit',
      )
      expect(cancelled).toEqual([])
      // Reachability: a permitted lazy close of the day-ended open control hits the trip.
      expect((await get(control)).error?.message).toContain('fx_e8_write_attempted')
    } catch (e) {
      failure = e
    }
    const teardown = dropTrip(fn)
    if (failure) throw failure
    expect(teardown.err, 'trip teardown').toBe('')
  })
})
