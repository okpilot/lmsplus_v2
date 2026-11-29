/**
 * E2E — a student waits for admission on an open sitting; the instructor admits; Start enables
 * by itself, with no navigation.
 *
 * Student context: e2e/.auth/internal-exam-student.json. Instructor: a second context.
 */

import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { seedSittingFor } from './helpers/sitting-code'
import { getAdminClient, INTERNAL_EXAM_STUDENT_EMAIL } from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

const ADMIT = /ID checked — admit|ID and room checked — admit/
const WAITING = 'Waiting for your invigilator to admit you. This page updates by itself.'

test.beforeAll(async () => {
  await ensureInstructorTestUser()
})

test.beforeEach(() => {
  skipNearUtcRollover()
})

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

test.describe('waiting for admission', () => {
  test.setTimeout(90_000)

  test('Start enables within 20 s of the instructor admitting, with no navigation', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { code, sittingId, studentName } = await seedSittingFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: 'Meteorology',
      admitted: false,
      invigilatorId: userId,
    })
    if (code === null) throw new Error('seed returned no code')
    const codeRow = await getAdminClient()
      .from('internal_exam_codes')
      .select('id')
      .eq('code', code)
      .single()
    if (codeRow.error) throw new Error(codeRow.error.message)
    const studentContext = await browser.newContext({
      storageState: 'e2e/.auth/internal-exam-student.json',
      viewport: { width: 1280, height: 900 },
    })
    const instructorPage = await signInAsInstructor(browser)
    try {
      const page = await studentContext.newPage()
      await page.goto('/app/internal-exam')
      await expect(page).toHaveURL(/\/app\/internal-exam$/)
      const row = page.getByTestId(`available-row-${codeRow.data.id}`)
      await expect(row.getByText(WAITING)).toBeVisible()
      await expect(row.getByTestId('start-button')).toBeDisabled()
      await page.reload()
      await expect(row.getByText(WAITING)).toBeVisible()
      await expect(row.getByTestId('start-button')).toBeDisabled()
      await page.evaluate(() => {
        ;(window as unknown as { __marker: string }).__marker = 'alive'
      })

      await instructorPage.goto(`/app/invigilation/${sittingId}`)
      await expect(instructorPage).toHaveURL(new RegExp(`/app/invigilation/${sittingId}$`))
      const rosterRow = instructorPage.locator('tbody tr').filter({ hasText: studentName })
      await rosterRow.getByRole('button', { name: ADMIT }).click()
      await expect(rosterRow).toContainText('Admitted')

      await expect(row.getByTestId('start-button')).toBeEnabled({ timeout: 20_000 })
      await expect(row.getByText('Works while the sitting is open.')).toBeVisible()
      expect(await page.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBe(
        'alive',
      )
    } finally {
      await studentContext.close()
      await instructorPage.context().close()
    }
  })
})

test.describe('entry-status route, unauthenticated', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('answers 401 JSON with no-store', async ({ request }) => {
    const res = await request.get('/api/internal-exam/entry-status')
    expect(res.status()).toBe(401)
    expect(res.headers()['cache-control']).toContain('no-store')
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
  })
})
