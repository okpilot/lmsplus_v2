import { expect, test } from '@playwright/test'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { signInAsInstructor } from './helpers/instructor-sign-in'
import { ensureInstructorTestUser } from './helpers/instructor-supabase'
import { getAdminClient } from './helpers/supabase'

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

async function seedFinishedAndRunning(invigilatorId?: string) {
  const seeded = await seedSitting({
    status: 'open',
    ...(invigilatorId ? { invigilatorId } : {}),
    people: [
      { name: 'E2E Report Done', entries: [{ state: 'finished_passed' }] },
      { name: 'E2E Report Running', entries: [{ state: 'running' }] },
    ],
  })
  const done = seeded.people.find((p) => p.name === 'E2E Report Done')
  const { data, error } = await getAdminClient()
    .from('quiz_sessions')
    .select('id')
    .eq('student_id', done?.userId ?? '')
    .eq('mode', 'internal_exam')
    .not('ended_at', 'is', null)
    .single()
  expect(error).toBeNull()
  return { sittingId: seeded.sittingId, sessionId: data?.id ?? '' }
}

test.describe('Invigilator attempt report (#1924)', () => {
  test.setTimeout(120_000)

  test('an invigilating instructor opens a finished candidate report while another candidate is still running', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId, sessionId } = await seedFinishedAndRunning(userId)
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}`)

    const running = page.locator('tbody tr').filter({ hasText: 'E2E Report Running' })
    await running.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await expect(page.getByRole('link', { name: 'View report' })).toHaveCount(0)

    const done = page.locator('tbody tr').filter({ hasText: 'E2E Report Done' })
    await done.getByRole('button', { name: /^(Show|Hide) details for / }).click()
    await page.getByRole('link', { name: 'View report' }).click()

    await expect(page).toHaveURL(
      new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
    )
    await expect(page.getByText('E2E Report Done').first()).toBeVisible()
    await expect(page.getByText('Passed').first()).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(
      new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
    )
    await expect(page.getByText('E2E Report Done').first()).toBeVisible()
    await page.context().close()
  })

  test('an invigilator opens a voided attempt report with the question, the student answer and the correct answer, and no score', async ({
    browser,
  }) => {
    const { userId } = await ensureInstructorTestUser()
    const { sittingId, sessionId } = await seedFinishedAndRunning(userId)
    const admin = getAdminClient()
    const { data: sess, error: sErr } = await admin
      .from('quiz_sessions')
      .select('subject_id, organization_id')
      .eq('id', sessionId)
      .single()
    expect(sErr).toBeNull()
    const { data: q, error: qErr } = await admin
      .from('questions')
      .select('id, question_text, options, correct_option_id')
      .eq('organization_id', sess?.organization_id ?? '')
      .eq('subject_id', sess?.subject_id ?? '')
      .eq('question_type', 'multiple_choice')
      .not('correct_option_id', 'is', null)
      .is('deleted_at', null)
      .limit(1)
      .single()
    expect(qErr).toBeNull()
    const options = (q?.options ?? []) as { id: string; text: string }[]
    const wrong = options.find((o) => o.id !== q?.correct_option_id)
    const right = options.find((o) => o.id === q?.correct_option_id)
    const upd = await admin
      .from('quiz_sessions')
      .update({
        voided_at: new Date().toISOString(),
        score_percentage: null,
        passed: null,
        correct_count: null,
      })
      .eq('id', sessionId)
    expect(upd.error).toBeNull()
    const ins = await admin.from('quiz_session_answers').insert({
      session_id: sessionId,
      question_id: q?.id,
      selected_option_id: wrong?.id,
      is_correct: false,
      response_time_ms: 1000,
    })
    expect(ins.error).toBeNull()

    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}/report?session=${sessionId}`)
    await expect(page.getByText('Voided').first()).toBeVisible()
    await expect(page.getByText(/\d+%/)).toHaveCount(0)
    await expect(page.getByText(q?.question_text ?? '', { exact: false }).first()).toBeVisible()
    await expect(page.getByText('Your answer').first()).toBeVisible()
    await expect(page.getByText(right?.text ?? '', { exact: false }).first()).toBeVisible()
    await expect(page.getByText('Correct', { exact: false }).first()).toBeVisible()
    await page.context().close()
  })

  test('an instructor who does not invigilate the sitting sees not-found on the report URL', async ({
    browser,
  }) => {
    await ensureInstructorTestUser()
    const { sittingId, sessionId } = await seedFinishedAndRunning()
    const page = await signInAsInstructor(browser)
    await page.goto(`/app/invigilation/${sittingId}/report?session=${sessionId}`)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByText('E2E Report Done')).toHaveCount(0)
    await page.context().close()
  })

  test.describe('as admin', () => {
    test.use({ storageState: 'e2e/.auth/admin.json' })

    test('an admin opens the report of a finished candidate from the roster link', async ({
      page,
    }) => {
      const { sittingId, sessionId } = await seedFinishedAndRunning()
      await page.goto(`/app/invigilation/${sittingId}`)
      await page
        .locator('tbody tr')
        .filter({ hasText: 'E2E Report Done' })
        .getByRole('button', { name: /^(Show|Hide) details for / })
        .click()
      await page.getByRole('link', { name: 'View report' }).click()
      await expect(page).toHaveURL(
        new RegExp(`/app/invigilation/${sittingId}/report\\?session=${sessionId}`),
      )
      await expect(page.getByText('E2E Report Done').first()).toBeVisible()
    })
  })
})
