// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * Red Team Spec: the proxy exam block gate during a live internal exam (#1397) — RE, RF, RG, RH
 *
 * RE (auth-bypass): GET/HEAD path, header and dot-segment variants of the student's old report
 *     answer 307 to /app/exam-running.
 * RF (answer-oracle): POST/PUT/PATCH/DELETE skip the gate and render the page; the body carries no
 *     answer key and no explanation.
 * RG (sibling-guard-gap): the exempt /app/quiz/session/<id> with an ended session id carries no old
 *     answer and ends on the exam-running screen.
 * RH (privilege-escalation): the exempt staff prefixes render no staff page for the student.
 *     CONTROL (each): the same request with no live exam, or as an admin, shows the content.
 */

import { request as httpRequest } from 'node:http'
import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { clearOpenSessions } from './helpers/clear-open-sessions'
import {
  cleanupLiveExamFixtures,
  insertOpenSession,
  type LiveExamContext,
  seedEndedPractice,
  setupLiveExamContext,
} from './helpers/live-exam-fixtures'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedRedTeamAdmin,
} from './helpers/seed-users'
import { signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'
const EXAM_RUNNING = '/app/exam-running'
const KEY_TOKEN = 'correctOptionId'
const TAG = 'exam-block-gate'

type Headers = Record<string, string>
type RawResponse = { status: number; path: string; body: string }

/** Sends the path byte-for-byte: fetch and Playwright normalise dot segments before sending. */
async function rawRequest(
  ctx: BrowserContext,
  opts: { path: string; method?: string; headers?: Headers },
): Promise<RawResponse> {
  const cookie = (await ctx.cookies(BASE_URL)).map((c) => `${c.name}=${c.value}`).join('; ')
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: 'localhost',
        port: 3000,
        path: opts.path,
        method: opts.method ?? 'GET',
        headers: { cookie, ...opts.headers },
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('error', reject)
        res.on('end', () => {
          const location = res.headers.location
          resolve({
            status: res.statusCode ?? 0,
            path: location ? new URL(location, BASE_URL).pathname : '',
            body,
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function signedInContext(
  browser: Browser,
  user: { id: string; email: string; password: string },
): Promise<BrowserContext> {
  const ctx = await browser.newContext({ storageState: undefined })
  await ctx.addCookies([
    { name: CONSENT_COOKIE, value: buildConsentCookieValue(user.id), url: BASE_URL },
  ])
  const page = await ctx.newPage()
  await signInViaForm(page, user)
  await page.close()
  return ctx
}

async function landingPath(ctx: BrowserContext, path: string, expected: string): Promise<void> {
  const page = await ctx.newPage()
  try {
    await page.goto(`${BASE_URL}${path}`)
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toBe(expected)
  } finally {
    await page.close()
  }
}

test.describe('Red Team: exam block gate during a live internal exam (#1397)', () => {
  test.setTimeout(120_000)

  let ctx: LiveExamContext
  let student: BrowserContext
  let endedId: string

  test.beforeAll(async ({ browser }) => {
    ctx = await setupLiveExamContext()
    // A live exam left by another spec would send the sign-in to the exam-running screen.
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    student = await signedInContext(browser, {
      id: ctx.studentId,
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
    })
  })

  test.afterAll(async () => {
    await student?.close()
  })

  test.beforeEach(async () => {
    await clearOpenSessions(ctx.admin, ctx.studentId, TAG)
    endedId = await seedEndedPractice(ctx)
  })

  test.afterEach(async () => {
    await cleanupLiveExamFixtures(ctx.admin, ctx.studentId)
  })

  function expectOldAnswers(body: string, label: string): void {
    expect(body.includes(KEY_TOKEN), `${label} key`).toBe(true)
    expect(body.includes(ctx.questions[0].explanation), `${label} explanation`).toBe(true)
  }

  function expectNoOldAnswers(body: string, label: string): void {
    expect(body.includes(KEY_TOKEN), `${label} key`).toBe(false)
    for (const q of ctx.questions)
      expect(body.includes(q.explanation), `${label} explanation`).toBe(false)
  }

  test('RE: no GET or HEAD variant of an app page passes the gate', async () => {
    const query = `?session=${endedId}`
    const report = `/app/quiz/report${query}`
    const variants: { path: string; method?: string; headers?: Headers }[] = [
      { path: report },
      { path: report, method: 'HEAD' },
      { path: report, headers: { rsc: '1' } },
      { path: report, headers: { rsc: '1', 'next-router-prefetch': '1' } },
      { path: report, headers: { rsc: '1', 'next-router-segment-prefetch': '/_tree' } },
      { path: report, headers: { purpose: 'prefetch', 'sec-purpose': 'prefetch' } },
      { path: report, headers: { 'x-http-method-override': 'POST' } },
      { path: report, headers: { 'x-matched-path': EXAM_RUNNING, 'x-invoke-path': EXAM_RUNNING } },
      { path: report, headers: { 'x-original-url': EXAM_RUNNING, 'x-rewrite-url': EXAM_RUNNING } },
      { path: `/app/quiz/session/../report${query}` },
      { path: `/app/quiz/session/%2e%2e/report${query}` },
      { path: `/app/exam-running/../quiz/report${query}` },
      { path: `/app/admin/%2e%2e/quiz/report${query}` },
    ]

    // CONTROL: no variant is sent to the screen, and the HTML ones show the answers, with no live exam.
    for (const v of variants) {
      const label = `control ${JSON.stringify(v)}`
      const res = await rawRequest(student, v)
      expect(res.path, label).not.toBe(EXAM_RUNNING)
      if (v.method !== 'HEAD' && !v.headers?.rsc) {
        expect(res.status, label).toBe(200)
        expectOldAnswers(res.body, label)
      }
    }

    await insertOpenSession(ctx, 'internal_exam')

    for (const v of variants) {
      const label = `live ${JSON.stringify(v)}`
      const res = await rawRequest(student, v)
      expect({ status: res.status, path: res.path }, label).toEqual({
        status: 307,
        path: EXAM_RUNNING,
      })
      expectNoOldAnswers(res.body, label)
    }
  })

  test('RF: a page rendered through a non-GET method carries no old answer', async () => {
    const path = `/app/quiz/report?session=${endedId}`
    const methods = ['POST', 'PUT', 'PATCH', 'DELETE']
    // CONTROL: the same requests render the old answers with no live exam.
    for (const method of methods) {
      const res = await rawRequest(student, { path, method })
      expect(res.status, `control ${method}`).toBe(200)
      expectOldAnswers(res.body, `control ${method}`)
    }

    await insertOpenSession(ctx, 'internal_exam')

    // CONTROL: the gate itself is active for this session.
    expect((await rawRequest(student, { path })).path).toBe(EXAM_RUNNING)
    for (const method of methods) {
      const res = await rawRequest(student, { path, method })
      expectNoOldAnswers(res.body, `live ${method}`)
    }
  })

  test('RG: the exempt session page does not open an ended session', async () => {
    const path = `/app/quiz/session/${endedId}`
    // CONTROL: with no live exam the ended session id opens its report.
    await landingPath(student, path, '/app/quiz/report')

    await insertOpenSession(ctx, 'internal_exam')

    const res = await rawRequest(student, { path })
    expectNoOldAnswers(res.body, 'live session page')
    await landingPath(student, path, EXAM_RUNNING)
  })

  test('RH: the exempt staff areas stay closed to the student', async ({ browser }) => {
    const { adminUserId } = await seedRedTeamAdmin()
    const targets = [
      { path: '/app/admin/students', marker: 'Student Management' },
      { path: '/app/invigilation', marker: 'Exam invigilation' },
    ]
    await insertOpenSession(ctx, 'internal_exam')
    const adminCtx = await signedInContext(browser, {
      id: adminUserId,
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    })
    try {
      for (const { path, marker } of targets) {
        // CONTROL: staff see the marker on the same path.
        expect((await rawRequest(adminCtx, { path })).body, `admin ${path}`).toContain(marker)
        expect((await rawRequest(student, { path })).body, `student ${path}`).not.toContain(marker)
        await landingPath(student, path, EXAM_RUNNING)
      }
    } finally {
      await adminCtx.close()
    }
  })
})
