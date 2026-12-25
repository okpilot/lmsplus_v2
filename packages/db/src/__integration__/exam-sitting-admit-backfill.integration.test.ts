// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient } from './setup'

/** #1778 PR 3.9: backfill of admission for live-code entries of Open sittings. */
const admin = getAdminClient()
const suffix = fixtureSuffix()
const PW = 'test-pass-123'
const MIG_DIR = join(__dirname, '../../../../supabase/migrations')

type Res = { data: unknown; error: { message: string; code?: string } | null }
const must = <T = Record<string, unknown>>(r: Res, label: string): T => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data as T
}

function backfillBlock(orgId: string): string {
  const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('_invigilation_admit_backfill.sql'))
  expect(files).toHaveLength(1)
  const text = readFileSync(join(MIG_DIR, files[0] as string), 'utf8')
  expect(text.split('-- BACKFILL BEGIN')).toHaveLength(2)
  expect(text.split('-- BACKFILL END')).toHaveLength(2)
  const block = text.split('-- BACKFILL BEGIN')[1]?.split('-- BACKFILL END')[0] ?? ''
  expect(block.trim().length).toBeGreaterThan(0)
  expect(block.split('-- BACKFILL SCOPE')).toHaveLength(2)
  return block.replace('-- BACKFILL SCOPE', `AND s.organization_id = '${orgId}'`)
}

const COLS = 'id_checked_at, id_checked_by, admitted_at, admitted_by'

describe('admit backfill (#1778 3.9)', () => {
  let orgId: string
  let adminId: string
  let otherAdminId: string
  let subjectId: string
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let n = 0
  const userIds: string[] = []
  const STARTED = new Date(Date.now() - 3_600_000).toISOString()

  async function sitting(o: {
    state: 'open' | 'scheduled' | 'closed'
    deleted?: boolean
    scheduledAt?: string
    mode?: 'remote' | 'in_person'
  }) {
    const row: Record<string, unknown> = {
      organization_id: orgId,
      scheduled_at: o.scheduledAt ?? new Date().toISOString(),
      mode: o.mode ?? 'remote',
      invigilator_id: adminId,
      created_by: adminId,
    }
    if (o.state !== 'scheduled') {
      row.started_at = STARTED
      row.started_by = adminId
    }
    if (o.state === 'closed') {
      row.closed_at = new Date().toISOString()
      row.closed_by = adminId
    }
    if (o.deleted) {
      row.deleted_at = new Date().toISOString()
      row.deleted_by = adminId
    }
    return must<{ id: string }>(
      await admin.from('exam_sittings').insert(row).select('id').single(),
      'sitting',
    ).id
  }
  async function student() {
    const id = await createTestUser({
      admin,
      orgId,
      email: `bf-${++n}-${suffix}@test.local`,
      password: PW,
      role: 'student',
    })
    userIds.push(id)
    return id
  }
  type CodeState =
    'live' | 'consumed' | 'consumed_voided' | 'voided' | 'deleted' | 'consumed_deleted' | 'none'
  async function entry(o: {
    sid: string
    code?: CodeState
    entryDeleted?: boolean
    pre?: Record<string, unknown>
  }) {
    const uid = await student()
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: orgId, sitting_id: o.sid, user_id: uid })
        .select('id')
        .single(),
      'candidate',
    )
    const eid = must<{ id: string }>(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: orgId,
          sitting_id: o.sid,
          user_id: uid,
          subject_id: subjectId,
          ...(o.entryDeleted ? { deleted_at: new Date().toISOString() } : {}),
          ...(o.pre ?? {}),
        })
        .select('id')
        .single(),
      'entry',
    ).id
    const state = o.code ?? 'live'
    if (state !== 'none') {
      const extra: Record<string, unknown> = {}
      if (state === 'voided') {
        extra.voided_at = new Date().toISOString()
        extra.voided_by = adminId
      }
      if (state === 'deleted') extra.deleted_at = new Date().toISOString()
      const code = must<{ id: string }>(
        await admin
          .from('internal_exam_codes')
          .insert({
            code: `BF${suffix}${++n}`.slice(0, 30),
            subject_id: subjectId,
            student_id: uid,
            issued_by: adminId,
            organization_id: orgId,
            sitting_entry_id: eid,
            expires_at: new Date(Date.now() + 7_200_000).toISOString(),
            ...extra,
          })
          .select('id')
          .single(),
        'code',
      )
      if (state === 'consumed' || state === 'consumed_voided' || state === 'consumed_deleted') {
        const ended = new Date().toISOString()
        const sess = must<{ id: string }>(
          await admin
            .from('quiz_sessions')
            .insert({
              organization_id: orgId,
              student_id: uid,
              mode: 'internal_exam',
              subject_id: subjectId,
              config: { pass_mark: 75, question_ids: [] },
              total_questions: 0,
              started_at: ended,
              ...(state === 'consumed_voided' ? { ended_at: ended, voided_at: ended } : {}),
              ...(state === 'consumed_deleted' ? { deleted_at: ended } : {}),
            })
            .select('id')
            .single(),
          'session',
        )
        const consumed = must<Array<{ id: string }>>(
          (await admin
            .from('internal_exam_codes')
            .update({ consumed_at: new Date().toISOString(), consumed_session_id: sess.id })
            .eq('id', code.id)
            .select('id')) as Res,
          'consume',
        )
        expect(consumed).toHaveLength(1)
        expect(consumed[0]?.id).toBe(code.id)
      }
    }
    return eid
  }
  const row = async (eid: string) =>
    must<Record<string, string | null>>(
      await admin.from('exam_sitting_entries').select(COLS).eq('id', eid).single(),
      'entry row',
    )
  const runBackfill = () => {
    const r = psql(backfillBlock(orgId))
    expect(r.err).toBe('')
  }
  const NULLS = {
    id_checked_at: null,
    id_checked_by: null,
    admitted_at: null,
    admitted_by: null,
  }

  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `Backfill ${suffix}`, slug: `bf-${suffix}` })
    adminId = await createTestUser({
      admin,
      orgId,
      email: `bf-adm-${suffix}@test.local`,
      password: PW,
      role: 'admin',
    })
    userIds.push(adminId)
    otherAdminId = await createTestUser({
      admin,
      orgId,
      email: `bf-adm2-${suffix}@test.local`,
      password: PW,
      role: 'admin',
    })
    userIds.push(otherAdminId)
    refs = await seedReferenceData({
      admin,
      subjectCode: `BFA${suffix}`,
      subjectName: `Backfill ${suffix}`,
      topicCode: `BFA${suffix}-01`,
      topicName: `Backfill Topic ${suffix}`,
    })
    subjectId = refs.subjectId
  })

  afterAll(async () => {
    const errors: unknown[] = []
    try {
      await cleanupTestData({ admin, orgId, userIds })
    } catch (e) {
      errors.push(e)
    }
    if (errors.length === 0) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(e)
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'teardown failed')
  })

  it('AC17: a live-code entry of an open sitting gets ID check and admission from the sitting start', async () => {
    const sid = await sitting({ state: 'open' })
    const eid = await entry({ sid })
    expect(await row(eid)).toEqual(NULLS)
    runBackfill()
    const r = await row(eid)
    expect(r.admitted_at).not.toBeNull()
    expect(new Date(r.admitted_at as string).getTime()).toBe(new Date(STARTED).getTime())
    expect(new Date(r.id_checked_at as string).getTime()).toBe(new Date(STARTED).getTime())
    expect(r.admitted_by).toBe(adminId)
    expect(r.id_checked_by).toBe(adminId)
  })

  it('AC18: entries outside the live-code or live-session open-sitting shape stay untouched', async () => {
    const open = await sitting({ state: 'open' })
    const live = await entry({ sid: open })
    const untouched = [
      await entry({ sid: open, code: 'consumed_voided' }),
      await entry({ sid: open, code: 'consumed_deleted' }),
      await entry({ sid: open, code: 'voided' }),
      await entry({ sid: open, code: 'deleted' }),
      await entry({ sid: open, code: 'none' }),
      await entry({ sid: open, entryDeleted: true }),
      await entry({ sid: await sitting({ state: 'scheduled' }) }),
      await entry({ sid: await sitting({ state: 'closed' }) }),
      await entry({ sid: await sitting({ state: 'open', deleted: true }) }),
    ]
    runBackfill()
    expect((await row(live)).admitted_at).not.toBeNull()
    for (const [i, eid] of untouched.entries()) expect(await row(eid), `case ${i}`).toEqual(NULLS)
  })

  it('AC21: an entry whose code was consumed by a live session is backfilled; a voided session is not', async () => {
    const sid = await sitting({ state: 'open' })
    const live = await entry({ sid, code: 'consumed' })
    const voided = await entry({ sid, code: 'consumed_voided' })
    runBackfill()
    const r = await row(live)
    expect(new Date(r.admitted_at as string).getTime()).toBe(new Date(STARTED).getTime())
    expect(r.admitted_by).toBe(adminId)
    expect(await row(voided)).toEqual(NULLS)
  })

  it('AC22: one entry_admitted audit row per backfilled entry, marked backfill, none on a second run', async () => {
    const sid = await sitting({ state: 'open' })
    const a = await entry({ sid })
    const b = await entry({ sid, code: 'consumed' })
    const skipped = await entry({ sid, code: 'consumed_voided' })
    const inPersonSid = await sitting({ state: 'open', mode: 'in_person' })
    const inPerson = await entry({ sid: inPersonSid })
    const audit = async (eid: string) =>
      must<Array<{ actor_id: string; resource_id: string; metadata: Record<string, unknown> }>>(
        await admin
          .from('audit_events')
          .select('actor_id, resource_id, metadata')
          .eq('organization_id', orgId)
          .eq('event_type', 'exam_sitting.entry_admitted')
          .eq('metadata->>entry_id', eid),
        'audit',
      )
    runBackfill()
    runBackfill()
    for (const eid of [a, b]) {
      const rows = await audit(eid)
      expect(rows).toHaveLength(1)
      expect(rows[0]?.actor_id).toBe(adminId)
      expect(rows[0]?.resource_id).toBe(sid)
      expect(rows[0]?.metadata.backfill).toBe(true)
      expect(rows[0]?.metadata.remote).toBe(true)
    }
    expect(await audit(skipped)).toHaveLength(0)
    const ip = await audit(inPerson)
    expect(ip).toHaveLength(1)
    expect(ip[0]?.metadata.remote).toBe(false)
  })

  it('AC19: an admitted entry is unchanged and a second run changes nothing', async () => {
    const sid = await sitting({ state: 'open' })
    const at = new Date(Date.now() - 600_000).toISOString()
    const pre = {
      id_checked_at: at,
      id_checked_by: otherAdminId,
      admitted_at: at,
      admitted_by: otherAdminId,
    }
    const done = await entry({ sid, pre })
    const fresh = await entry({ sid })
    const before = await row(done)
    runBackfill()
    expect(await row(done)).toEqual(before)
    const afterFirst = await row(fresh)
    expect(afterFirst.admitted_at).not.toBeNull()
    runBackfill()
    expect(await row(fresh)).toEqual(afterFirst)
    expect(await row(done)).toEqual(before)
  })

  it('AC20: an entry with an ID check but no admission keeps the check and gains admission', async () => {
    const sid = await sitting({ state: 'open' })
    const at = new Date(Date.now() - 900_000).toISOString()
    const eid = await entry({
      sid,
      pre: { id_checked_at: at, id_checked_by: otherAdminId },
    })
    runBackfill()
    const r = await row(eid)
    expect(new Date(r.id_checked_at as string).getTime()).toBe(new Date(at).getTime())
    expect(r.id_checked_by).toBe(otherAdminId)
    expect(new Date(r.admitted_at as string).getTime()).toBe(new Date(STARTED).getTime())
    expect(r.admitted_by).toBe(adminId)
  })

  it('AC23: an open sitting scheduled on a past day is not backfilled and gets no audit row', async () => {
    const past = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const sid = await sitting({ state: 'open', scheduledAt: past })
    const eid = await entry({ sid })
    runBackfill()
    expect(await row(eid)).toEqual(NULLS)
    const audit = must<unknown[]>(
      await admin
        .from('audit_events')
        .select('id')
        .eq('organization_id', orgId)
        .eq('event_type', 'exam_sitting.entry_admitted')
        .eq('metadata->>entry_id', eid),
      'audit',
    )
    expect(audit).toHaveLength(0)
  })
})
