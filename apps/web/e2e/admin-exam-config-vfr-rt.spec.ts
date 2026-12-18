/**
 * E2E — Admin → Exam configuration, VFR RT: fixed settings, pool status, and the first enable
 * through the dedicated dialog. Questions only are seeded; the RT exam_config row is created by
 * the UI and soft-deleted afterwards.
 */
import { expect, test } from '@playwright/test'
import {
  countActiveSubjectExamConfigs,
  softDeleteSubjectExamConfigs,
} from './helpers/exam-config-cleanup'
import { getAdminClient, TEST_EMAIL } from './helpers/supabase'
import { seedVfrRtQuestions } from './helpers/vfr-rt-questions'
import { getEgmontOrgId } from './redteam/helpers/seed-core'
import { cleanupVfrRtPool } from './redteam/helpers/seed-vfr-rt-pool'

test.use({ storageState: 'e2e/.auth/admin.json' })

const RT_NAME = 'VFR Radiotelephony (Slovenia)'

let testStart = ''
let orgId = ''
let seeded = false

async function liveP3SubtopicCount(): Promise<number> {
  const admin = getAdminClient()
  const { data: subject, error: sErr } = await admin
    .from('easa_subjects')
    .select('id')
    .eq('code', 'RT')
    .single()
  if (sErr || !subject) throw new Error(`RT subject: ${sErr?.message}`)
  const { data: topic, error: tErr } = await admin
    .from('easa_topics')
    .select('id')
    .eq('subject_id', subject.id)
    .eq('code', 'P3_MC')
    .is('deleted_at', null)
    .single()
  if (tErr || !topic) throw new Error(`P3 topic: ${tErr?.message}`)
  const { count, error } = await admin
    .from('easa_subtopics')
    .select('id', { count: 'exact', head: true })
    .eq('topic_id', topic.id)
    .is('deleted_at', null)
  if (error) throw new Error(`P3 subtopics: ${error.message}`)
  return count ?? 0
}

test.describe('Admin Exam Config — VFR RT', () => {
  test.setTimeout(90_000)

  test.beforeEach(async () => {
    testStart = new Date().toISOString()
    expect(await countActiveSubjectExamConfigs('RT')).toBe(0)
    const admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    const { data, error } = await admin.from('users').select('id').eq('email', TEST_EMAIL).single()
    if (error || !data) throw new Error(`beforeEach student lookup: ${error?.message}`)
    await seedVfrRtQuestions({ admin, orgId, adminUserId: data.id })
    seeded = true
  })

  test.afterEach(async () => {
    if (!seeded) return
    seeded = false
    const errors: string[] = []
    try {
      await cleanupVfrRtPool({ admin: getAdminClient(), orgId, pool: { configCreated: false } })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await softDeleteSubjectExamConfigs('RT', testStart)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test('shows fixed settings and pool status, and turns exam mode on for the first time', async ({
    page,
  }) => {
    const subtopics = await liveP3SubtopicCount()
    expect(subtopics).toBeGreaterThan(0)
    const total = 17 + 2 * subtopics

    await page.goto('/app/admin/exam-config')
    await page.getByRole('button', { name: new RegExp(RT_NAME.replace(/[()]/g, '\\$&')) }).click()
    const dialog = page.getByRole('dialog')

    await expect(dialog.getByText('Fixed exam settings')).toBeVisible()
    await expect(dialog.getByText('Time limit: 30 minutes')).toBeVisible()
    await expect(dialog.getByText('Pass: 75 % or more in each part.')).toBeVisible()
    await expect(
      dialog.getByText(
        `Questions: ${total}. Part 1: 8. Part 2: 9. Part 3: 2 from each of ${subtopics} sub-topics.`,
      ),
    ).toBeVisible()
    await expect(dialog.getByLabel('Total Questions')).toHaveCount(0)
    await expect(dialog.getByText(/distribution/i)).toHaveCount(0)

    await expect(dialog.getByRole('button', { name: 'Save Config' })).toBeDisabled()
    await expect(
      dialog.getByText('There is no VFR RT exam to turn off. Turn on exam mode to save.'),
    ).toBeVisible()

    await dialog.getByRole('switch', { name: 'Enable exam mode for this subject' }).click()
    await expect(dialog.getByText('All question pools are full.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Save Config' }).click()
    await expect(dialog).toBeHidden()

    await page.reload()
    const card = page.getByRole('button', { name: new RegExp(RT_NAME.replace(/[()]/g, '\\$&')) })
    await expect(card).toContainText(`${total} Q · 30 min · 75 % each part`)
    await expect(page.getByText('Enabled').first()).toBeVisible()
  })
})
