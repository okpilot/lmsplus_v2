import { expect, type Page, test } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { seedSitting } from './helpers/exam-sitting-seed'
import { getAdminClient } from './helpers/supabase'
import { skipNearUtcRollover } from './helpers/utc-rollover'

test.use({ storageState: 'e2e/.auth/admin.json', viewport: { width: 1280, height: 800 } })

const BASE = '/app/admin/internal-exams/sittings'
const NAME = 'E2E Ned Ended'

test.beforeEach(() => {
  skipNearUtcRollover()
})

test.afterEach(async () => {
  await cleanupE2eExamSittings()
})

function personRow(page: Page, name: string) {
  return page.getByRole('row').filter({ hasText: name })
}

test('admin roster shows an admin-ended attempt as Ended by administrator, not Finished, and the list does not count it finished', async ({
  page,
}) => {
  const { sittingId, people } = await seedSitting({
    status: 'open',
    people: [{ name: NAME, entries: [{ state: 'running' }] }],
  })
  const studentId = people.find((p) => p.name === NAME)?.userId
  if (!studentId) throw new Error('seeded person missing')
  const { data: session, error } = await getAdminClient()
    .from('quiz_sessions')
    .select('id')
    .eq('student_id', studentId)
    .eq('mode', 'internal_exam')
    .is('ended_at', null)
    .single()
  if (error || !session) throw new Error(`session lookup: ${error?.message}`)

  const staff = await signInAsAdmin()
  const ended = await staff.rpc('end_internal_attempt', {
    p_session_id: session.id,
    p_reason: 'misconduct',
    p_text: 'E2E: phone at the desk',
  })
  expect(ended.error).toBeNull()

  await page.goto(`${BASE}/${sittingId}`)
  await expect(personRow(page, NAME)).toBeVisible()
  await expect(personRow(page, NAME)).toContainText('1 attempt ended')
  await expect(personRow(page, NAME)).not.toContainText(/finished/i)
  await page.reload()
  await expect(personRow(page, NAME)).toContainText('1 attempt ended')
  await expect(personRow(page, NAME)).not.toContainText(/finished/i)
  await page.getByRole('button', { name: `Show exams for ${NAME}` }).click()
  await expect(page.getByText('Ended by administrator')).toBeVisible()
  await expect(page.getByText('Ended by invigilator')).toHaveCount(0)

  const closed = await staff.rpc('close_exam_sitting', { p_sitting_id: sittingId })
  expect(closed.error).toBeNull()

  await page.goto('/app/admin/internal-exams?tab=sittings&scope=past')
  const listRow = page.locator('tr', { has: page.locator(`a[href$="${sittingId}"]`) })
  await expect(listRow).toBeVisible()
  await expect(listRow).toContainText('0 finished · 0 absent · 1 ended')
})
