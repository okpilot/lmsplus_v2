/**
 * Red-team: admin render gate after the proxy role check was removed (#1536).
 *
 * Vector IL — partial-render bypass of `app/app/admin/layout.tsx`. A client
 * soft-navigation RSC request carries `Next-Router-State-Tree`; Next renders only
 * the segments below the deepest layout that tree claims is mounted. A forged
 * tree claiming the admin layout is mounted makes the page's own
 * `requireAdmin()` the sole gate. Control arms: the forged request omits the
 * `/app` shell (proves the layouts were skipped) and an admin's forged request
 * still carries the page marker (proves the page rendered on that path).
 *
 * #1543 widens the targets with `/app/admin/dashboard` (marker: the server-rendered KPI label
 * "Weakest Subject"; the header description is client-component output and absent from an RSC
 * payload), the session report
 * `/app/admin/dashboard/sessions/[id]` and the internal-exam report
 * `/app/admin/internal-exams/report?session=<id>`; both use one answerless ended internal_exam
 * session of the victim, inserted by service role and soft-deleted in afterAll. The bare `/app/admin` page
 * renders nothing and only redirects (admin → dashboard, student and instructor → `/app/dashboard`;
 * signed-out never reaches it, the proxy redirects first, Vector KW), so it is a separate test
 * outside the marker loop.
 *
 * Vector IM — a soft-deleted admin with the old cookies. Control arm:
 * the same session receives admin markup before the soft-delete.
 *
 * Vector QT — docs routes render gate (`/app/docs`, `/app/docs/roles`). A non-admin gets no docs
 * markup, also under a forged router state tree. Covered by the `targets` loop in the test
 * "IL: a non-admin never receives admin page output, including via a forged router state tree
 * that skips the admin layout".
 *
 * Vector QU — the docs search index reaches admins only. Covered by the test
 * "IL: the docs search index reaches the admin only".
 */
import { type Browser, type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { cleanupFixtures, createFixtureTracker } from './helpers/cleanup'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import {
  E2E_REDTEAM_IM_SOFTDEL_ADMIN_EMAIL,
  E2E_REDTEAM_IM_SOFTDEL_ADMIN_PASSWORD,
} from './helpers/seed-markers'
import { pickSubjectWithQuestions } from './helpers/seed-quiz'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedRedTeamAdmin,
  seedRedTeamInstructor,
  seedRedTeamUsers,
} from './helpers/seed-users'

const BASE_URL = 'http://localhost:3000'
const VICTIM_FULL_NAME = 'Red Team redteam-victim'
const ATTACKER_SHELL_NAME = 'Red Team redteam-attacker'

type Credentials = { email: string; password: string; userId: string }
type Segment = string | [paramName: string, cacheKey: string, type: 'd', staticSiblings: null]
type Target = {
  path: string
  marker: string
  parent: 'admin' | 'docs'
  mountedFrom: Segment[]
}

/** Dynamic `[slug]` segment as Next 16.5 serialises it (`DynamicSegmentTuple`, app-router-types.d.ts). */
const slugSegment = (value: string): Segment => ['slug', value, 'd', null]

/** A sentence of the Roles page: on /app/docs/overview only the docs search index carries it. */
const SEARCH_INDEX_ONLY_PHRASE = 'A student cannot open an Admin page'

async function signIn(browser: Browser, creds: Credentials): Promise<BrowserContext> {
  const context = await browser.newContext({ storageState: undefined })
  const page = await context.newPage()
  await page.goto('/')
  await page.getByLabel('Email address').fill(creds.email)
  await page.getByLabel('Password', { exact: true }).fill(creds.password)
  await Promise.all([
    page.waitForURL(/\/(app\/dashboard|consent)(?:\?.*)?$/, { timeout: 30_000 }),
    page.getByRole('button', { name: 'Sign in' }).click(),
  ])
  await context.addCookies([
    { name: CONSENT_COOKIE, value: buildConsentCookieValue(creds.userId), url: BASE_URL },
  ])
  await page.close()
  return context
}

/** FlightRouterState claiming `segments` (under /app/<parent>) is the mounted page. */
function forgedTree(parent: 'admin' | 'docs', segments: Segment[]): string {
  let node: unknown = ['__PAGE__', {}]
  for (const seg of [...segments].reverse()) node = [seg, { children: node }]
  const tree = ['', { children: ['app', { children: [parent, { children: node }] }] }]
  return encodeURIComponent(JSON.stringify(tree))
}

async function fetchBody(
  context: BrowserContext,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string; location: string }> {
  let res = await context.request.fetch(path, { headers, maxRedirects: 0, timeout: 90_000 })
  const location = res.headers().location ?? ''
  // Next's cache-busting check answers an RSC request lacking a matching `_rsc` with a 307 to the
  // same path plus `_rsc`; follow that one hop only, with the same headers.
  if (res.status() === 307 && new URL(location, BASE_URL).searchParams.has('_rsc')) {
    res = await context.request.fetch(location, { headers, maxRedirects: 0, timeout: 90_000 })
  }
  return { status: res.status(), body: await res.text(), location: res.headers().location ?? '' }
}

/** The target of a redirect in the header or, after the shell streamed, in the body. */
function redirectTarget(res: { body: string; location: string }): string | undefined {
  return res.location || res.body.match(/NEXT_REDIRECT;(?:replace|push);([^;]+);/)?.[1]
}

function rscHeaders(target?: Pick<Target, 'parent' | 'mountedFrom'>): Record<string, string> {
  const h: Record<string, string> = { RSC: '1' }
  if (target) h['Next-Router-State-Tree'] = forgedTree(target.parent, target.mountedFrom)
  return h
}

async function softDeleteUser(userId: string): Promise<void> {
  const { data, error } = await getAdminClient()
    .from('users')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', userId)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`soft-delete ${userId}: ${error.message}`)
  if ((data?.length ?? 0) > 0) console.log(`[admin-render-gate] soft-deleted ${userId}`)
}

test.describe('admin render gate without the proxy role check', () => {
  test.describe.configure({ mode: 'serial', timeout: 600_000 })

  let targets: Target[] = []
  let adminCreds: Credentials
  let victimUserId = ''
  let studentCreds: Credentials
  const tracker = createFixtureTracker()

  /** An ended answerless internal_exam session of the victim; serves the session and exam report targets. */
  async function insertVictimInternalExam(ids: {
    orgId: string
    subjectId: string
  }): Promise<string> {
    const { data, error } = await getAdminClient()
      .from('quiz_sessions')
      .insert({
        organization_id: ids.orgId,
        student_id: victimUserId,
        subject_id: ids.subjectId,
        mode: 'internal_exam',
        total_questions: 0,
        correct_count: 0,
        score_percentage: 0,
        ended_at: new Date().toISOString(),
        config: { question_ids: [] },
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`insert internal_exam session: ${error?.message}`)
    return data.id as string
  }

  test.beforeAll(async () => {
    const users = await seedRedTeamUsers()
    victimUserId = users.victimUserId
    studentCreds = {
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
      userId: users.attackerUserId,
    }
    const admin = getAdminClient()
    const picked = await pickSubjectWithQuestions(admin, { orgId: users.orgId })
    const examId = await insertVictimInternalExam({
      orgId: users.orgId,
      subjectId: picked.subjectId,
    })
    tracker.sessions.add(examId)
    const { adminUserId } = await seedRedTeamAdmin()
    adminCreds = { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, userId: adminUserId }
    targets = [
      {
        path: '/app/admin/students?search=redteam-victim',
        marker: VICTIM_FULL_NAME,
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: `/app/admin/dashboard/students/${victimUserId}`,
        marker: VICTIM_FULL_NAME,
        parent: 'admin',
        mountedFrom: ['dashboard'],
      },
      {
        path: '/app/admin/questions',
        marker: 'Question Editor',
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: '/app/admin/syllabus',
        marker: 'Syllabus Manager',
        parent: 'admin',
        mountedFrom: ['questions'],
      },
      {
        path: '/app/admin/exam-config',
        marker: 'Exam Configuration',
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: '/app/admin/internal-exams',
        marker: 'Internal Exams',
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: '/app/admin/dashboard',
        marker: 'Weakest Subject',
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: `/app/admin/dashboard/sessions/${examId}`,
        marker: 'Session Report',
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: `/app/admin/internal-exams/report?session=${examId}`,
        marker: VICTIM_FULL_NAME,
        parent: 'admin',
        mountedFrom: ['syllabus'],
      },
      {
        path: '/app/docs',
        marker: 'The menu shows the pages that you can use.',
        parent: 'docs',
        mountedFrom: [slugSegment('roles')],
      },
      {
        path: '/app/docs/roles',
        marker: 'The server checks the role on each Admin page',
        parent: 'docs',
        mountedFrom: [],
      },
    ]
  })

  test.afterAll(async () => {
    await cleanupFixtures(getAdminClient(), tracker)
  })

  test('IL: a non-admin never receives admin page output, including via a forged router state tree that skips the admin layout', async ({
    browser,
  }) => {
    const { attackerUserId } = await seedRedTeamUsers()
    const instructor = await seedRedTeamInstructor()
    const adminCtx = await signIn(browser, adminCreds)
    const studentCtx = await signIn(browser, {
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
      userId: attackerUserId,
    })
    const instructorCtx = await signIn(browser, {
      email: instructor.email,
      password: instructor.password,
      userId: instructor.instructorUserId,
    })
    try {
      for (const t of targets) {
        // Control: the admin's forged partial-render request still renders the page.
        const adminForged = await fetchBody(adminCtx, t.path, rscHeaders(t))
        expect(adminForged.status, `admin forged RSC ${t.path} -> ${adminForged.location}`).toBe(
          200,
        )
        expect(adminForged.body, `control: admin forged RSC ${t.path} carries marker`).toContain(
          t.marker,
        )

        // Control: the forged tree skips the /app shell; the unforged RSC request renders it.
        const studentFull = await fetchBody(studentCtx, t.path, rscHeaders())
        expect(studentFull.body, `control: full RSC ${t.path} renders the /app shell`).toContain(
          ATTACKER_SHELL_NAME,
        )
        const studentForged = await fetchBody(studentCtx, t.path, rscHeaders(t))
        expect(studentForged.body, `control: forged RSC ${t.path} skips the layouts`).not.toContain(
          ATTACKER_SHELL_NAME,
        )

        const studentHtml = await fetchBody(studentCtx, t.path)
        for (const [label, res] of [
          ['html', studentHtml],
          ['rsc', studentFull],
          ['forged rsc', studentForged],
        ] as const) {
          expect(res.body, `student ${label} ${t.path} must not carry admin markup`).not.toContain(
            t.marker,
          )
          expect(res.body, `student ${label} ${t.path} carries the requireAdmin redirect`).toMatch(
            /NEXT_REDIRECT;(?:replace|push);\/app\/dashboard;/,
          )
        }

        const instructorForged = await fetchBody(instructorCtx, t.path, rscHeaders(t))
        const instructorLabel = `instructor forged RSC ${t.path} -> ${instructorForged.location}`
        expect(instructorForged.status, instructorLabel).toBe(200)
        expect(instructorForged.body, instructorLabel).not.toContain(t.marker)
        expect(instructorForged.body, instructorLabel).toMatch(
          /NEXT_REDIRECT;(?:replace|push);\/app\/dashboard;/,
        )
      }
    } finally {
      await adminCtx.close()
      await studentCtx.close()
      await instructorCtx.close()
    }
  })

  test('IL: the docs search index reaches the admin only', async ({ browser }) => {
    const { attackerUserId } = await seedRedTeamUsers()
    const instructor = await seedRedTeamInstructor()
    const adminCtx = await signIn(browser, adminCreds)
    const studentCtx = await signIn(browser, {
      email: ATTACKER_EMAIL,
      password: ATTACKER_PASSWORD,
      userId: attackerUserId,
    })
    const instructorCtx = await signIn(browser, {
      email: instructor.email,
      password: instructor.password,
      userId: instructor.instructorUserId,
    })
    const docsOverview: Pick<Target, 'parent' | 'mountedFrom'> = { parent: 'docs', mountedFrom: [] }
    try {
      // Control: the admin's full render of a docs page carries the index.
      const adminFull = await fetchBody(adminCtx, '/app/docs/overview', rscHeaders())
      expect(adminFull.body, 'control: admin full RSC carries the search index').toContain(
        SEARCH_INDEX_ONLY_PHRASE,
      )
      for (const [who, ctx] of [
        ['student', studentCtx],
        ['instructor', instructorCtx],
      ] as const) {
        for (const path of ['/app/docs/overview', '/app/dashboard']) {
          const responses = [
            ['html', await fetchBody(ctx, path)],
            ['rsc', await fetchBody(ctx, path, rscHeaders())],
            ['forged rsc', await fetchBody(ctx, path, rscHeaders(docsOverview))],
          ] as const
          for (const [label, res] of responses) {
            expect(
              res.body,
              `${who} ${label} ${path} must not carry the search index`,
            ).not.toContain(SEARCH_INDEX_ONLY_PHRASE)
          }
        }
      }
    } finally {
      await adminCtx.close()
      await studentCtx.close()
      await instructorCtx.close()
    }
  })

  test('IL: bare /app/admin renders nothing and only redirects by role', async ({ browser }) => {
    const adminCtx = await signIn(browser, adminCreds)
    const studentCtx = await signIn(browser, studentCreds)
    const instructor = await seedRedTeamInstructor()
    const instructorCtx = await signIn(browser, {
      email: instructor.email,
      password: instructor.password,
      userId: instructor.instructorUserId,
    })
    try {
      // The page's own redirect is thrown after the layout shell streamed, so the status is 200 and
      // the redirect travels in the body (as for requireAdmin() on the other targets).
      // Control: the admin is sent to the dashboard, the admin home.
      const adminRes = await fetchBody(adminCtx, '/app/admin')
      expect(adminRes.status).toBe(200)
      expect(adminRes.body).toMatch(/NEXT_REDIRECT;(?:replace|push);\/app\/admin\/dashboard;/)

      const studentRes = await fetchBody(studentCtx, '/app/admin')
      expect(studentRes.status).toBe(200)
      expect(studentRes.body).toMatch(/NEXT_REDIRECT;(?:replace|push);\/app\/dashboard;/)
      expect(studentRes.body).not.toMatch(/NEXT_REDIRECT;(?:replace|push);\/app\/admin\/dashboard;/)

      const instructorRes = await fetchBody(instructorCtx, '/app/admin')
      expect(instructorRes.status).toBe(200)
      expect(instructorRes.body).toMatch(/NEXT_REDIRECT;(?:replace|push);\/app\/dashboard;/)
      expect(instructorRes.body).not.toMatch(
        /NEXT_REDIRECT;(?:replace|push);\/app\/admin\/dashboard;/,
      )
    } finally {
      await adminCtx.close()
      await studentCtx.close()
      await instructorCtx.close()
    }
  })

  test.describe('IM: soft-deleted admin with a live token', () => {
    let throwawayAdminId = ''

    test.afterEach(async () => {
      if (!throwawayAdminId) return
      try {
        await softDeleteUser(throwawayAdminId)
      } finally {
        throwawayAdminId = ''
      }
    })

    test('IM: a soft-deleted admin loses admin page output on the next request', async ({
      browser,
    }) => {
      const admin = getAdminClient()
      const orgId = await getEgmontOrgId(admin)
      throwawayAdminId = await upsertUser(
        admin,
        E2E_REDTEAM_IM_SOFTDEL_ADMIN_EMAIL,
        E2E_REDTEAM_IM_SOFTDEL_ADMIN_PASSWORD,
        orgId,
        'admin',
      )
      // Revive a row a previous run left soft-deleted, so the control arm is reachable.
      const { data: revived, error: reviveError } = await admin
        .from('users')
        .update({ deleted_at: null })
        .eq('id', throwawayAdminId)
        .select('id')
      if (reviveError) throw new Error(`revive throwaway admin: ${reviveError.message}`)
      if (!revived?.length) throw new Error('revive throwaway admin: no row updated')

      const ctx = await signIn(browser, {
        email: E2E_REDTEAM_IM_SOFTDEL_ADMIN_EMAIL,
        password: E2E_REDTEAM_IM_SOFTDEL_ADMIN_PASSWORD,
        userId: throwawayAdminId,
      })
      try {
        const docsTarget = targets.find((t) => t.parent === 'docs')
        const sample = [...targets.slice(0, 3), ...(docsTarget ? [docsTarget] : [])]
        for (const t of sample) {
          const before = await fetchBody(ctx, t.path, rscHeaders(t))
          expect(before.body, `control: active admin forged RSC ${t.path}`).toContain(t.marker)
        }
        await softDeleteUser(throwawayAdminId)
        for (const t of sample) {
          // The exam gate of the proxy answers a docs path before the render. The forged tree skips
          // the shell layout, so `requireAdmin()` redirects.
          const isDocs = t.parent === 'docs'
          const shell = { status: isDocs ? 307 : 200, target: '/auth/signout' }
          const forged = isDocs ? shell : { status: 200, target: '/' }
          for (const [headers, expected] of [
            [{}, shell],
            [rscHeaders(), shell],
            [rscHeaders(t), forged],
          ] as const) {
            const after = await fetchBody(ctx, t.path, headers)
            const label = `soft-deleted admin ${t.path} ${JSON.stringify(Object.keys(headers))}`
            expect({ status: after.status, target: redirectTarget(after) }, label).toEqual(expected)
            expect(
              after.body,
              `soft-deleted admin ${t.path} ${JSON.stringify(Object.keys(headers))}`,
            ).not.toContain(t.marker)
          }
        }
      } finally {
        await ctx.close()
      }
    })
  })
})
