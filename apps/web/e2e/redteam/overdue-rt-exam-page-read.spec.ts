/**
 * Red Team Spec: the page read that ends an overdue VFR RT exam (#1403) — Vectors UD, UE, UF
 *
 * Surface: getActiveExamSession on /app/quiz and /app/vfr-rt calls complete_overdue_exam_session.
 *
 * UD (idor): the attacker opens each page, also with the victim's ids in the address. The victim's
 *     overdue exam stays open and its id is not on the page.
 *     CONTROL: the same request ends the attacker's own overdue exam and shows its id.
 * UE (race): many page reads at the same time end the exam once: one audit event, no failed read.
 * UF (answer-oracle): a page read inside the 30 s of grace does not end the exam, and the results
 *     stay closed.
 *     CONTROL: past the grace, the same read ends the same exam and the results open.
 *
 * Status: Expected to PASS.
 */

import { type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_OVERDUE_RT_MARKER as MARKER } from './helpers/seed-markers'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD, seedRedTeamUsers } from './helpers/seed-users'
import { signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const PAGES = ['/app/quiz', '/app/vfr-rt']
const TAG = 'overdue-rt'
const LIMIT_S = 600
const PAST_GRACE_S = LIMIT_S + 300
const INSIDE_GRACE_S = LIMIT_S + 5
const ROUNDS = 5

const secondsAgo = (s: number) => new Date(Date.now() - s * 1000).toISOString()

test.describe('Red Team: the page read that ends an overdue VFR RT exam (UD, UE, UF)', () => {
  test.setTimeout(180_000)

  let admin: ReturnType<typeof getAdminClient>
  let attacker: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let ctx: BrowserContext
  let orgId: string
  let victimUserId: string
  let attackerUserId: string
  let rtSubjectId: string

  test.beforeAll(async ({ browser }) => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    victimUserId = seed.victimUserId
    attackerUserId = seed.attackerUserId
    const { data, error } = await admin.from('easa_subjects').select('id').eq('code', 'RT').single()
    if (error || typeof data?.id !== 'string') throw new Error(`RT subject: ${error?.message}`)
    rtSubjectId = data.id
    attacker = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    ctx = await browser.newContext({ storageState: undefined })
    await ctx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(attackerUserId), url: BASE_URL },
    ])
    const page = await ctx.newPage()
    await signInViaForm(page, { email: ATTACKER_EMAIL, password: ATTACKER_PASSWORD })
    await page.close()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(admin, victimUserId, TAG)
    await clearOpenSessions(admin, attackerUserId, TAG)
  })

  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .update({ deleted_at: new Date().toISOString() })
      .eq('config->>e2e_marker', MARKER)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`afterEach: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[${TAG}] soft-deleted ${data?.length} session(s)`)
  })

  test.afterAll(async () => {
    await ctx?.close()
  })

  const seedExam = async (studentId: string, startedSecondsAgo: number): Promise<string> => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'vfr_rt_exam',
        subject_id: rtSubjectId,
        config: { question_ids: [], pass_mark: 75, e2e_marker: MARKER },
        total_questions: 1,
        time_limit_seconds: LIMIT_S,
        started_at: secondsAgo(startedSecondsAgo),
      })
      .select('id')
      .single()
    if (error || typeof data?.id !== 'string') throw new Error(`seedExam: ${error?.message}`)
    return data.id
  }

  const readExam = async (id: string) => {
    const { data, error } = await admin
      .from('quiz_sessions')
      .select('ended_at, score_percentage, passed')
      .eq('id', id)
      .single()
    if (error || !data) throw new Error(`readExam: ${error?.message}`)
    return data
  }

  const countExpiredEvents = async (id: string): Promise<number | null> => {
    const { count, error } = await admin
      .from('audit_events')
      .select('id', { count: 'exact', head: true })
      .eq('event_type', 'vfr_rt_exam.expired')
      .eq('resource_id', id)
    if (error) throw new Error(`countExpiredEvents: ${error.message}`)
    return count
  }

  const open = async (path: string): Promise<string> => {
    const response = await ctx.request.get(`${BASE_URL}${path}`, { maxRedirects: 0 })
    expect(response.status(), path).toBe(200)
    return response.text()
  }

  for (const path of PAGES) {
    test(`UD: opening ${path} does not end or show the overdue exam of another student`, async () => {
      const foreign = await seedExam(victimUserId, PAST_GRACE_S)
      const own = await seedExam(attackerUserId, PAST_GRACE_S)

      const body = await open(`${path}?student_id=${victimUserId}&userId=${victimUserId}`)

      // CONTROL: the read ends the attacker's own exam and shows it.
      expect(body).toContain(own)
      expect((await readExam(own)).ended_at).not.toBeNull()
      expect(body).not.toContain(foreign)
      expect(await readExam(foreign)).toEqual({
        ended_at: null,
        score_percentage: null,
        passed: null,
      })
      expect(await countExpiredEvents(foreign)).toBe(0)
    })

    test(`UF: opening ${path} inside the grace does not end the exam or open its results`, async () => {
      const own = await seedExam(attackerUserId, INSIDE_GRACE_S)

      const body = await open(path)

      expect(body).not.toContain(own)
      expect((await readExam(own)).ended_at).toBeNull()
      const closed = await attacker.rpc('get_vfr_rt_exam_results', { p_session_id: own })
      expect(closed.error).not.toBeNull()
      expect(closed.data).toBeNull()

      // CONTROL: past the grace, the same read ends the same exam and the results open.
      const { data, error } = await admin
        .from('quiz_sessions')
        .update({ started_at: secondsAgo(PAST_GRACE_S) })
        .eq('id', own)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
      expect(await open(path)).toContain(own)
      expect(await readExam(own)).toMatchObject({ score_percentage: 0, passed: false })
      const opened = await attacker.rpc('get_vfr_rt_exam_results', { p_session_id: own })
      expect(opened.error).toBeNull()
      expect(opened.data).not.toBeNull()
    })
  }

  test('UE: page reads at the same time end an overdue exam once', async () => {
    let shown = 0
    for (let round = 0; round < ROUNDS; round++) {
      const own = await seedExam(attackerUserId, PAST_GRACE_S)
      expect(await countExpiredEvents(own)).toBe(0)

      const bodies = await Promise.all([...PAGES, ...PAGES, ...PAGES].map(open))

      const showing = bodies.filter((body) => body.includes(own)).length
      expect(showing).toBeGreaterThanOrEqual(1)
      shown += showing
      for (const body of bodies) expect(body).not.toContain('check for active exams right now')
      const ended = await readExam(own)
      expect(ended).toMatchObject({ score_percentage: 0, passed: false })
      expect(ended.ended_at).not.toBeNull()
      expect(await countExpiredEvents(own)).toBe(1)

      // A later read changes nothing.
      expect(await open('/app/quiz')).not.toContain(own)
      expect(await readExam(own)).toEqual(ended)
      expect(await countExpiredEvents(own)).toBe(1)
    }
    console.info(`[${TAG}] ${shown} reads ended or found the exam in ${ROUNDS} rounds`)
  })
})
