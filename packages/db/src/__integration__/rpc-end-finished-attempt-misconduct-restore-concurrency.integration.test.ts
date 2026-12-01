import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { psql } from './psql'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'
const FN = 'end_finished_attempt_misconduct'
const DAY = 86_400_000
const PSQL_ARGS = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
type Client = Awaited<ReturnType<typeof getAuthenticatedClient>>
type Refs = Awaited<ReturnType<typeof seedReferenceData>>
type Ctx = {
  org: string
  adminId: string
  instrId: string
  subject: string
  refs: Refs
  tag: string
}

type Row = Record<string, unknown>
type Res = { data: unknown; error: { message: string } | null }
const isRow = (d: unknown): d is Row => typeof d === 'object' && d !== null && !Array.isArray(d)
const must = (r: Res, label: string): unknown => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data
}
const ok = (r: Res, label: string): void => {
  expect(r.error, label).toBeNull()
}
const one = (r: Res, label: string): Row => {
  const d = must(r, label)
  if (!isRow(d)) throw new Error(`${label}: expected row`)
  return d
}
const rows = (r: Res, label: string): Row[] => {
  const d = must(r, label)
  if (!Array.isArray(d)) throw new Error(`${label}: expected array`)
  const out = d.filter(isRow)
  if (out.length !== d.length) throw new Error(`${label}: non-object element`)
  return out
}
const str = (v: unknown, label: string): string => {
  if (typeof v !== 'string') throw new Error(`${label}: expected string`)
  return v
}
const idOf = (r: Res, label: string): string => str(one(r, label).id, `${label}.id`)
const at = (offsetDays: number, hour = 9) => {
  const d = new Date()
  d.setUTCHours(hour, 0, 0, 0)
  return new Date(d.getTime() + offsetDays * DAY).toISOString()
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Polls pg_stat_activity until a backend other than the poller matches `where`; throws on timeout. */
async function waitFor(where: string, label: string, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const r = psql(
      `SELECT count(*) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database() AND ${where};`,
    )
    if (r.err === '' && Number(r.out) > 0) return
    await sleep(50)
  }
  throw new Error(`timeout waiting for: ${label}`)
}
const holding = () =>
  waitFor(`wait_event = 'PgSleep' AND query LIKE 'SELECT pg_sleep(%'`, 'void tx holding its locks')
/** On timeout the in-flight calls are detached so no rejection is left unhandled. */
async function lockWait(pending: Promise<unknown>[], ms?: number) {
  try {
    await waitFor(
      `cardinality(pg_blocking_pids(pid)) > 0 AND pg_blocking_pids(pid) && ARRAY(SELECT pid FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND query LIKE 'SELECT pg_sleep(%')`,
      'second call blocked by the void tx',
      ms,
    )
  } catch (e) {
    for (const p of pending) p.catch(() => {})
    throw e
  }
}

/** Second connection: a psql session running `sql`; resolves when it exits. */
function bg(sql: string): Promise<{ out: string; err: string; code: number | null }> {
  const host = !spawnSync('psql', ['--version']).error
  const p = host
    ? spawn('psql', ['-h', 'localhost', '-p', '54322', ...PSQL_ARGS], {
        env: { ...process.env, PGPASSWORD: 'postgres' },
      })
    : spawn('docker', ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...PSQL_ARGS])
  let out = ''
  let err = ''
  p.stdout.on('data', (d) => {
    out += String(d)
  })
  p.stderr.on('data', (d) => {
    err += String(d)
  })
  return new Promise((resolve, reject) => {
    p.on('error', reject)
    p.on('close', (code) => resolve({ out: out.trim(), err: err.trim(), code }))
    p.stdin.end(sql)
  })
}
const asUser = (uid: string) =>
  `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true);`

/** #1778 PR 3.16e amendment: restore concurrency, backstop, skips, backfill and ACL. */
describe(`RPC: ${FN} restore concurrency and edges`, () => {
  const suffix = fixtureSuffix()
  const ids: Record<string, string> = {}
  const clients: Record<string, Client> = {}
  const ctxs: Ctx[] = []
  const userIds = new Map<string, string[]>()
  let n = 0
  let main: Ctx

  async function mkUser(c: Ctx, t: string, role: 'admin' | 'instructor' | 'student') {
    const email = `ec-${t}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: c.org, email, password: PW, role })
    userIds.get(c.org)?.push(id)
    ids[t] = id
    clients[t] = await getAuthenticatedClient({ email, password: PW })
    return id
  }
  async function mkCtx(tag: string): Promise<Ctx> {
    const org = await createTestOrg({
      admin,
      name: `ec ${tag} ${suffix}`,
      slug: `ec-${tag}-${suffix}`,
    })
    userIds.set(org, [])
    const refs = await seedReferenceData({
      admin,
      subjectCode: `EC${tag}${suffix}`,
      subjectName: `Ec ${tag} ${suffix}`,
      topicCode: `EC${tag}${suffix}-01`,
      topicName: `Ec Topic ${tag} ${suffix}`,
    })
    const c: Ctx = { org, adminId: '', instrId: '', subject: refs.subjectId, refs, tag }
    ctxs.push(c)
    c.adminId = await mkUser(c, `${tag}a`, 'admin')
    c.instrId = await mkUser(c, `${tag}i`, 'instructor')
    ok(
      await admin.from('exam_configs').insert({
        organization_id: org,
        subject_id: c.subject,
        enabled: true,
        total_questions: 10,
        time_limit_seconds: 1800,
        pass_mark: 75,
      }),
      'exam config',
    )
    return c
  }

  beforeAll(async () => {
    main = await mkCtx('m')
  }, 120_000)
  afterAll(async () => {
    const errors: unknown[] = []
    for (const [orgId, uids] of userIds) {
      try {
        await cleanupTestData({ admin, orgId, userIds: uids })
      } catch (e) {
        errors.push(e)
      }
    }
    const cap = psql(`DELETE FROM public.easa_subjects WHERE code LIKE 'CAP${suffix}%';`)
    if (cap.err) {
      console.error('CAP subject cleanup failed:', cap.err)
      errors.push(new Error(`CAP subject cleanup: ${cap.err}`))
    }
    if (errors.length === 0) {
      for (const c of ctxs) {
        try {
          await cleanupReferenceData({ admin, refs: [c.refs] })
        } catch (e) {
          errors.push(e)
        }
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'afterAll cleanup failed')
  }, 180_000)

  type W = {
    c: Ctx
    student: string
    client: Client
    sitting: string
    entry: string
    session: string
  }

  async function sitting(c: Ctx, o: { day?: number; hour?: number; open?: boolean } = {}) {
    const row: Row = {
      organization_id: c.org,
      scheduled_at: at(o.day ?? 1, o.hour ?? 9),
      mode: 'remote',
      invigilator_id: c.instrId,
      created_by: c.adminId,
    }
    if (o.open) {
      row.started_at = new Date(Date.now() - 5000).toISOString()
      row.started_by = c.adminId
    }
    return idOf(await admin.from('exam_sittings').insert(row).select('id').single(), 'sitting')
  }
  async function enter(c: Ctx, sit: string, student: string) {
    must(
      await admin
        .from('exam_sitting_candidates')
        .insert({ organization_id: c.org, sitting_id: sit, user_id: student })
        .select('id')
        .single(),
      'candidate',
    )
    return idOf(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: c.org,
          sitting_id: sit,
          user_id: student,
          subject_id: c.subject,
        })
        .select('id')
        .single(),
      'entry',
    )
  }
  async function code(c: Ctx, entry: string, student: string, consumedBy?: string) {
    const row: Row = {
      code: `EC${suffix}${++n}`,
      subject_id: c.subject,
      student_id: student,
      issued_by: c.adminId,
      organization_id: c.org,
      sitting_entry_id: entry,
      expires_at: new Date(Date.now() + 7_200_000).toISOString(),
    }
    if (consumedBy) {
      row.consumed_at = new Date().toISOString()
      row.consumed_session_id = consumedBy
    }
    return idOf(await admin.from('internal_exam_codes').insert(row).select('id').single(), 'code')
  }
  async function session(c: Ctx, student: string) {
    return idOf(
      await admin
        .from('quiz_sessions')
        .insert({
          organization_id: c.org,
          student_id: student,
          mode: 'internal_exam',
          subject_id: c.subject,
          config: { pass_mark: 75, question_ids: [] },
          total_questions: 0,
          started_at: new Date(Date.now() - 3_600_000).toISOString(),
          ended_at: new Date(Date.now() - 1_800_000).toISOString(),
          passed: true,
        })
        .select('id')
        .single(),
      'session',
    )
  }
  /** Student with a finished, passed attempt in an open sitting A (today). */
  async function attempt(c: Ctx = main, o: { sitting?: string } = {}): Promise<W> {
    const key = `s${++n}`
    const student = await mkUser(c, key, 'student')
    const sit = o.sitting ?? (await sitting(c, { day: 0, hour: 23, open: true }))
    const entry = await enter(c, sit, student)
    const s = await session(c, student)
    await code(c, entry, student, s)
    return { c, student, client: clients[key] as Client, sitting: sit, entry, session: s }
  }
  const adminOf = (c: Ctx) => clients[`${c.tag}a`] as Client
  const prune = async (c: Ctx, sit: string) =>
    must(await adminOf(c).rpc('get_exam_sitting_summary', { p_sitting_id: sit }), 'prune')
  async function pruned(w: W, o: { day?: number; hour?: number; code?: boolean } = {}) {
    const b = await sitting(w.c, { day: o.day ?? 1, hour: o.hour ?? 9 })
    const entry = await enter(w.c, b, w.student)
    if (o.code !== false) await code(w.c, entry, w.student)
    await prune(w.c, b)
    const gone = one(
      await admin.from('exam_sitting_entries').select('deleted_at').eq('id', entry).single(),
      'old entry',
    )
    expect(gone.deleted_at, 'precondition: pruned').not.toBeNull()
    return { sitting: b, entry }
  }
  /** B scheduled with a LIVE entry and code (not yet pruned). */
  async function liveB(w: W, o: { day?: number; hour?: number } = {}) {
    const b = await sitting(w.c, { day: o.day ?? 1, hour: o.hour ?? 9 })
    const entry = await enter(w.c, b, w.student)
    await code(w.c, entry, w.student)
    return { sitting: b, entry }
  }
  const endAdmin = (c: Ctx, s: string) =>
    adminOf(c).rpc(FN, { p_session_id: s, p_text: 'Copied notes' } as never)
  const voidTx = (c: Ctx, s: string, o: { before?: number; after?: number } = {}) =>
    bg(
      `BEGIN; ${o.before ? `SELECT pg_sleep(${o.before});` : ''} ${asUser(c.adminId)} SELECT 'V:'; SELECT public.${FN}('${s}', 'Copied notes'); SELECT pg_sleep(${o.after ?? 0}); COMMIT;`,
    )
  const live = async (sit: string, student: string) =>
    rows(
      await admin
        .from('exam_sitting_entries')
        .select('id, added_at')
        .eq('sitting_id', sit)
        .eq('user_id', student)
        .is('deleted_at', null),
      'live entries',
    )
  const audits = async (type: string, sit: string) =>
    rows(
      await admin
        .from('audit_events')
        .select('metadata, created_at')
        .eq('event_type', type)
        .eq('resource_id', sit),
      type,
    )
  const voided = async (s: string) =>
    one(
      await admin.from('quiz_sessions').select('voided_at, end_actor').eq('id', s).single(),
      'session',
    )
  const noDeadlock = (...errs: Array<string | null | undefined>) => {
    for (const e of errs) expect(e ?? '').not.toMatch(/deadlock|40P01|23505|duplicate key/)
  }

  it('R8: a disabled exam config skips the restore and the void commits', async () => {
    const c = await mkCtx('c1')
    const w = await attempt(c)
    const b = await pruned(w)
    must(await adminOf(c).rpc('close_exam_sitting', { p_sitting_id: w.sitting }), 'close A')
    must(
      await adminOf(c).rpc('upsert_exam_config', {
        p_subject_id: c.subject,
        p_enabled: false,
        p_total_questions: 10,
        p_time_limit_seconds: 1800,
        p_pass_mark: 75,
        p_distributions: [],
      }),
      'disable config',
    )
    expect((await endAdmin(c, w.session)).error).toBeNull()
    expect((await voided(w.session)).voided_at).not.toBeNull()
    expect(await audits('internal_exam.attempt_ended', w.session)).toHaveLength(1)
    expect((await audits('internal_exam.attempt_ended', w.session))[0]?.metadata).toMatchObject({
      entries_restored: 0,
    })
    expect(await live(b.sitting, w.student)).toHaveLength(0)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(0)
  }, 60_000)

  it('R8: a soft-deleted subject (config still enabled) skips the restore and the void commits', async () => {
    const c = await mkCtx('c2')
    const w = await attempt(c)
    const b = await pruned(w)
    must(await adminOf(c).rpc('close_exam_sitting', { p_sitting_id: w.sitting }), 'close A')
    const cfg = one(
      await admin
        .from('exam_configs')
        .select('enabled, deleted_at')
        .eq('organization_id', c.org)
        .eq('subject_id', c.subject)
        .single(),
      'config',
    )
    expect(cfg, 'precondition: config enabled, live').toMatchObject({
      enabled: true,
      deleted_at: null,
    })
    const del = psql(
      `UPDATE public.easa_topics SET deleted_at = now() WHERE id = '${c.refs.topicId}'; UPDATE public.easa_subjects SET deleted_at = now() WHERE id = '${c.subject}';`,
    )
    expect(del.err).toBe('')
    expect((await endAdmin(c, w.session)).error).toBeNull()
    expect((await voided(w.session)).voided_at).not.toBeNull()
    expect(await live(b.sitting, w.student)).toHaveLength(0)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(0)
  }, 60_000)

  it('R8/R16: a sitting at the 2000 cap is skipped and the next candidate in the same call is restored', async () => {
    const w = await attempt()
    const b1 = await pruned(w, { day: 2, hour: 8 })
    const b2 = await pruned(w, { day: 2, hour: 10 })
    let capErr = ''
    const fill = psql(
      `INSERT INTO public.easa_subjects (code, name, short, sort_order) SELECT 'CAP${suffix}' || g, 'cap', 'cap' || g, 1 FROM generate_series(1, 2000) g;
       INSERT INTO public.exam_sitting_entries (organization_id, sitting_id, user_id, subject_id)
         SELECT '${main.org}', '${b1.sitting}', '${w.student}', s.id FROM public.easa_subjects s WHERE s.code LIKE 'CAP${suffix}%';`,
    )
    try {
      expect(fill.err).toBe('')
      expect((await endAdmin(main, w.session)).error).toBeNull()
      expect((await voided(w.session)).voided_at).not.toBeNull()
      expect(
        psql(
          `SELECT count(*) FROM public.exam_sitting_entries WHERE sitting_id = '${b1.sitting}' AND deleted_at IS NULL;`,
        ).out,
      ).toBe('2000')
      expect(await audits('exam_sitting.entry_auto_restored', b1.sitting)).toHaveLength(0)
      expect(await live(b2.sitting, w.student)).toHaveLength(1)
      expect(await audits('exam_sitting.entry_auto_restored', b2.sitting)).toHaveLength(1)
    } finally {
      const cleanup = psql(
        `DELETE FROM public.exam_sitting_entries WHERE sitting_id = '${b1.sitting}' AND subject_id <> '${main.subject}'; DELETE FROM public.easa_subjects WHERE code LIKE 'CAP${suffix}%';`,
      )
      if (cleanup.err) console.error('CAP cleanup failed:', cleanup.err)
      capErr = cleanup.err
    }
    expect(capErr, 'cap cleanup').toBe('')
  }, 120_000)

  it('R15: concurrent add_exam_sitting_entries and the void leave exactly one live entry and no deadlock', async () => {
    for (let i = 0; i < 3; i++) {
      const w = await attempt()
      const b = await pruned(w)
      const vt = voidTx(main, w.session, { after: 4 })
      await holding()
      const addP = Promise.resolve(
        adminOf(main).rpc('add_exam_sitting_entries', {
          p_sitting_id: b.sitting,
          p_user_ids: [w.student],
          p_subject_ids: [main.subject],
        }),
      )
      await lockWait([vt, addP])
      const [v, a] = await Promise.all([vt, addP])
      noDeadlock(v.err, a.error?.message, a.error?.code)
      expect(v.err).toBe('')
      expect(await live(b.sitting, w.student)).toHaveLength(1)
    }
  }, 180_000)

  it('R15: two crossed concurrent voids both commit with no deadlock', async () => {
    const x = await sitting(main, { day: 0, hour: 23, open: true })
    const y = await sitting(main, { day: 0, hour: 22, open: true })
    const w1 = await attempt(main, { sitting: x })
    const w2 = await attempt(main, { sitting: y })
    const e1 = await enter(main, y, w1.student)
    await code(main, e1, w1.student)
    const e2 = await enter(main, x, w2.student)
    await code(main, e2, w2.student)
    await prune(main, x)
    await prune(main, y)
    expect(await live(y, w1.student)).toHaveLength(0)
    expect(await live(x, w2.student)).toHaveLength(0)
    const first = voidTx(main, w1.session, { after: 4 })
    await holding()
    const second = Promise.resolve(endAdmin(main, w2.session))
    await lockWait([first, second])
    const [r1, r2] = await Promise.all([first, second])
    expect(r1.err).toBe('')
    noDeadlock(r1.err, r2.error?.message)
    expect(r2.error).toBeNull()
    expect(await live(y, w1.student)).toHaveLength(1)
    expect(await live(x, w2.student)).toHaveLength(1)
  }, 120_000)

  it('R15: a read-path prune holding B uncommitted when the void starts: the void waits and restores the removed entry', async () => {
    const w = await attempt()
    const b = await liveB(w)
    const pr = bg(
      `BEGIN; ${asUser(main.adminId)} SELECT public.get_exam_sitting_summary('${b.sitting}'); SELECT pg_sleep(4); COMMIT;`,
    )
    await holding()
    const vP = Promise.resolve(endAdmin(main, w.session))
    await lockWait([pr, vP])
    const v = await vP
    expect((await pr).err).toBe('')
    expect(v.error).toBeNull()
    expect(await audits('exam_sitting.entry_auto_removed', b.sitting)).toHaveLength(1)
    const lv = await live(b.sitting, w.student)
    expect(lv).toHaveLength(1)
    expect(lv[0]?.id).not.toBe(b.entry)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(1)
    expect((await audits('internal_exam.attempt_ended', w.session))[0]?.metadata).toMatchObject({
      entries_restored: 1,
    })
  }, 60_000)

  it('R15: a prune starting after the void UPDATE removes nothing', async () => {
    const w = await attempt()
    const b = await liveB(w)
    const vt = voidTx(main, w.session, { after: 4 })
    await holding()
    const pP = Promise.resolve(
      adminOf(main).rpc('get_exam_sitting_summary', { p_sitting_id: b.sitting }),
    )
    await lockWait([vt, pP])
    const [vtR, p] = await Promise.all([vt, pP])
    expect(vtR.err).toBe('')
    expect(p.error).toBeNull()
    expect(await audits('exam_sitting.entry_auto_removed', b.sitting)).toHaveLength(0)
    const lv = await live(b.sitting, w.student)
    expect(lv).toHaveLength(1)
    expect(lv[0]?.id).toBe(b.entry)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(0)
  }, 60_000)

  it('R15c: a reader holding a day-ended sitting and waiting on B does not deadlock with the void', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const cDay = await sitting(main, { day: -2, hour: 9 })
    must(
      await admin
        .from('exam_sittings')
        .update({
          started_at: new Date(Date.now() - 3 * DAY).toISOString(),
          started_by: main.adminId,
        })
        .eq('id', cDay)
        .select('id'),
      'C open, day ended',
    )
    const vt = voidTx(main, w.session, { after: 4 })
    await holding()
    const readerP = Promise.resolve(
      adminOf(main).rpc('get_exam_sitting_summary', { p_sitting_id: b.sitting }),
    )
    await lockWait([vt, readerP])
    const r = await vt
    const reader = await readerP
    expect(r.err).toBe('')
    noDeadlock(reader.error?.message, reader.error?.code)
    expect(reader.error).toBeNull()
    const lv = await live(b.sitting, w.student)
    expect(lv).toHaveLength(1)
    expect(lv[0]?.id).not.toBe(b.entry)
  }, 60_000)

  it('R15b: restore under an older void transaction supersedes a removal notice written later', async () => {
    const w = await attempt()
    const b = await liveB(w)
    const vt = voidTx(main, w.session, { before: 2 })
    await holding()
    await prune(main, b.sitting)
    const removed = await audits('exam_sitting.entry_auto_removed', b.sitting)
    expect(removed).toHaveLength(1)
    expect((await vt).err).toBe('')
    const lv = await live(b.sitting, w.student)
    expect(lv).toHaveLength(1)
    expect(new Date(str(lv[0]?.added_at, 'added_at')).getTime()).toBeLessThan(
      new Date(str(removed[0]?.created_at, 'created_at')).getTime(),
    )
    const a1 = adminOf(main)
    const pending = rows(
      await a1.rpc('get_pending_removal_notices', { p_sitting_id: b.sitting }),
      'pending',
    )
    expect(pending.map((r) => r.entry_id)).not.toContain(b.entry)
    const list = must(
      await a1.rpc('list_exam_sitting_removed_entries', { p_sitting_id: b.sitting }),
      'removed',
    )
    expect(JSON.stringify(list)).not.toContain(b.entry)
  }, 60_000)

  it('R16: a subject soft-deleted by a concurrent transaction while the void waits skips the pair and the void commits', async () => {
    const c = await mkCtx('c3')
    const w = await attempt(c)
    const b = await pruned(w)
    const hold = bg(
      `BEGIN; UPDATE public.easa_subjects SET deleted_at = now() WHERE id = '${c.subject}'; SELECT pg_sleep(4); COMMIT;`,
    )
    await holding()
    const vP = Promise.resolve(endAdmin(c, w.session))
    await lockWait([hold, vP])
    const v = await vP
    expect((await hold).err).toBe('')
    expect(v.error).toBeNull()
    const s = await voided(w.session)
    expect(s.voided_at).not.toBeNull()
    expect(s.end_actor).toBe('admin')
    expect(await audits('internal_exam.attempt_ended', w.session)).toHaveLength(1)
    expect(await live(b.sitting, w.student)).toHaveLength(0)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(0)
    const codes = rows(
      await admin
        .from('internal_exam_codes')
        .select('id')
        .eq('student_id', w.student)
        .is('consumed_at', null),
      'codes',
    )
    expect(codes).toHaveLength(1)
  }, 90_000)

  it('R17: B closed while the void waits on its lock is skipped and the void commits', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const hold = bg(
      `BEGIN; SELECT id FROM public.exam_sittings WHERE id = '${b.sitting}' FOR UPDATE;
       UPDATE public.exam_sittings SET started_at = now() - interval '2 seconds', started_by = '${main.adminId}', closed_at = now() - interval '1 second', closed_by = '${main.adminId}' WHERE id = '${b.sitting}';
       SELECT pg_sleep(4); COMMIT;`,
    )
    await holding()
    const vP = Promise.resolve(endAdmin(main, w.session))
    await lockWait([hold, vP])
    const v = await vP
    expect((await hold).err).toBe('')
    expect(v.error).toBeNull()
    expect((await voided(w.session)).voided_at).not.toBeNull()
    expect(await live(b.sitting, w.student)).toHaveLength(0)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(0)
  }, 60_000)

  it('R17: an entry re-added by hand while the void waits is kept and nothing else is restored', async () => {
    const w = await attempt()
    const b = await pruned(w)
    const hold = bg(
      `BEGIN; SELECT id FROM public.exam_sittings WHERE id = '${b.sitting}' FOR UPDATE;
       INSERT INTO public.exam_sitting_entries (organization_id, sitting_id, user_id, subject_id) VALUES ('${main.org}', '${b.sitting}', '${w.student}', '${main.subject}');
       SELECT pg_sleep(4); COMMIT;`,
    )
    await holding()
    const vP = Promise.resolve(endAdmin(main, w.session))
    await lockWait([hold, vP])
    const v = await vP
    expect((await hold).err).toBe('')
    expect(v.error).toBeNull()
    expect(await live(b.sitting, w.student)).toHaveLength(1)
    expect(await audits('exam_sitting.entry_auto_restored', b.sitting)).toHaveLength(0)
  }, 60_000)

  it('T4: the migration backfill maps audit actor_role admin/instructor to admin/invigilator, no audit to invigilator, NULL stays NULL', async () => {
    const mig = readFileSync(
      join(
        __dirname,
        '../../../../supabase/migrations/20261130000890_end_actor_and_end_internal_attempt.sql',
      ),
      'utf8',
    )
    const m = mig.match(/UPDATE public\.quiz_sessions q[\s\S]*?WHERE q\.end_reason IS NOT NULL;/)
    expect(m, 'backfill statement').not.toBeNull()
    const ended = async (actor: 'admin' | 'invigilator') => {
      const w = await attempt()
      const r = await adminOf(main).rpc('end_internal_attempt', {
        p_session_id: w.session,
        p_reason: 'technical',
        p_text: 'x',
      })
      // the finished attempt is refused; end a fresh running one instead
      expect(r.error?.message).toBe('attempt_not_running')
      const key = `s${++n}`
      const student = await mkUser(main, key, 'student')
      const sit = await sitting(main, { day: 0, hour: 23, open: true })
      const entry = await enter(main, sit, student)
      const sid = idOf(
        await admin
          .from('quiz_sessions')
          .insert({
            organization_id: main.org,
            student_id: student,
            mode: 'internal_exam',
            subject_id: main.subject,
            config: { pass_mark: 75, question_ids: [] },
            total_questions: 0,
            started_at: new Date(Date.now() - 60_000).toISOString(),
          })
          .select('id')
          .single(),
        'running session',
      )
      await code(main, entry, student, sid)
      const c = actor === 'admin' ? adminOf(main) : (clients[`${main.tag}i`] as Client)
      expect(
        (
          await c.rpc('end_internal_attempt', {
            p_session_id: sid,
            p_reason: 'misconduct',
            p_text: 'x',
          })
        ).error,
      ).toBeNull()
      return sid
    }
    const sAdmin = await ended('admin')
    const sInstr = await ended('invigilator')
    const sNone = (await attempt()).session
    const sNull = (await attempt()).session
    const noAudit = rows(
      await admin
        .from('audit_events')
        .select('id')
        .eq('event_type', 'internal_exam.attempt_ended')
        .eq('resource_id', sNone),
      'no-audit precondition',
    )
    expect(noAudit, 'precondition: sNone has no attempt_ended audit').toHaveLength(0)
    const r = psql(`BEGIN;
      ALTER TABLE public.quiz_sessions DROP CONSTRAINT quiz_sessions_end_actor_reason_chk;
      UPDATE public.quiz_sessions SET end_actor = NULL WHERE id IN ('${sAdmin}', '${sInstr}');
      UPDATE public.quiz_sessions SET end_reason = 'misconduct', end_reason_text = 'x', voided_at = now(), passed = NULL, score_percentage = NULL, end_actor = NULL WHERE id = '${sNone}';
      INSERT INTO public.audit_events (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
        VALUES ('${main.org}', '${main.adminId}', 'admin', 'internal_exam.attempt_ended', 'quiz_session', '${sAdmin}', '{}'),
               ('${main.org}', '${main.instrId}', 'instructor', 'internal_exam.attempt_ended', 'quiz_session', '${sInstr}', '{}');
      ${(m as RegExpMatchArray)[0].replace('WHERE q.end_reason IS NOT NULL', `WHERE q.end_reason IS NOT NULL AND q.id IN ('${sAdmin}', '${sInstr}', '${sNone}')`)}
      SELECT q.id || '=' || coalesce(q.end_actor, 'NULL') FROM public.quiz_sessions q WHERE q.id IN ('${sAdmin}', '${sInstr}', '${sNone}', '${sNull}') ORDER BY 1;
      ROLLBACK;`)
    expect(r.err).toBe('')
    const got = new Map(
      r.out
        .split('\n')
        .filter((l) => l.includes('='))
        .map((l) => l.split('=') as [string, string]),
    )
    expect(got.get(sAdmin)).toBe('admin')
    expect(got.get(sInstr)).toBe('invigilator')
    expect(got.get(sNone)).toBe('invigilator')
    expect(got.get(sNull)).toBe('NULL')
  }, 120_000)

  it('T4: a NULL end_actor with a set end_reason is rejected', async () => {
    const w = await attempt()
    expect((await endAdmin(main, w.session)).error).toBeNull()
    expect((await voided(w.session)).end_actor, 'precondition: staff-ended').toBe('admin')
    const r = psql(`UPDATE public.quiz_sessions SET end_actor = NULL WHERE id = '${w.session}';`)
    expect(r.err).toMatch(/violates check constraint "quiz_sessions_end_actor_reason_chk"/)
    expect((await voided(w.session)).end_actor).toBe('admin')
  }, 60_000)

  it('T5: every redefined function keeps its ACL; private helpers are not executable by any caller role', () => {
    const pub = [
      'public.end_internal_attempt(uuid, text, text)',
      'public.end_finished_attempt_misconduct(uuid, text)',
      'public.list_invigilation_roster(uuid, integer, integer)',
      'public.list_my_internal_exam_history()',
      'public.list_exam_sitting_roster(uuid, text, integer, integer, text)',
      'public.list_exam_sitting_removed_entries(uuid)',
    ]
    for (const f of pub) {
      const r = psql(
        `SELECT has_function_privilege('public', '${f}'::regprocedure, 'EXECUTE') || ':' || has_function_privilege('anon', '${f}'::regprocedure, 'EXECUTE') || ':' || has_function_privilege('authenticated', '${f}'::regprocedure, 'EXECUTE');`,
      )
      expect(r.err, f).toBe('')
      expect(r.out, f).toBe('false:false:true')
    }
    for (const f of [
      'private.pending_notice_rows(uuid, uuid, boolean)',
      'private.restore_pruned_entries(uuid, uuid, uuid, uuid, uuid, uuid, text)',
    ]) {
      const r = psql(
        `SELECT has_function_privilege('public', '${f}'::regprocedure, 'EXECUTE') || ':' || has_function_privilege('anon', '${f}'::regprocedure, 'EXECUTE') || ':' || has_function_privilege('authenticated', '${f}'::regprocedure, 'EXECUTE');`,
      )
      expect(r.err, f).toBe('')
      expect(r.out, f).toBe('false:false:false')
    }
  })

  it('T6: the owner sees end_actor in own history, a peer student sees no row for it', async () => {
    const w = await attempt()
    expect((await endAdmin(main, w.session)).error).toBeNull()
    const peer = await attempt()
    const own = rows(await w.client.rpc('list_my_internal_exam_history'), 'own')
    expect(own.find((h) => h.id === w.session)?.end_actor).toBe('admin')
    const theirs = rows(await peer.client.rpc('list_my_internal_exam_history'), 'peer')
    expect(theirs.find((h) => h.id === w.session)).toBeUndefined()
    expect(theirs.find((h) => h.id === peer.session)?.end_actor).toBeNull()
  }, 60_000)
})
