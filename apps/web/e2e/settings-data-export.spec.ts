/**
 * E2E: the downloaded data export lists the answers of a voided attempt without their result (R-ASSESS-04).
 * Seed: apps/web/scripts/seed-e2e.ts. Auth: the student of auth.setup.ts.
 */
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { must } from './helpers/narrow'
import { removeVoidedAttempt, seedRightAnswer, seedVoidedAttempt } from './helpers/voided-attempt'

test.use({ storageState: 'e2e/.auth/user.json' })

type AnswerRow = { session_id: string; question_id: string; is_correct?: boolean }
type Export = {
  quiz_answers: AnswerRow[]
  voided_exam_answers?: AnswerRow[]
  notes?: string[]
  warnings: unknown[]
}

test.describe('settings: data export with a voided attempt', () => {
  let seededId: string | null = null

  test.beforeEach(() => {
    seededId = null
  })

  test.afterEach(async () => {
    if (!seededId) return
    try {
      await removeVoidedAttempt(seededId)
    } finally {
      seededId = null
    }
  })

  // Reload (R-TEST-10 case 8) does not apply: each export is a new read, with no client state.
  test('the downloaded export lists an answer of a voided attempt without right or wrong', async ({
    page,
  }) => {
    const attempt = await seedVoidedAttempt()
    const { sessionId, questionId } = attempt
    seededId = sessionId
    await seedRightAnswer(attempt)

    await page.goto('/app/settings')
    await expect(page).toHaveURL(/\/app\/settings$/)
    const downloading = page.waitForEvent('download', { timeout: 20_000 })
    await page.getByRole('button', { name: 'Export My Data' }).click()
    const download = await downloading

    expect(download.suggestedFilename()).toMatch(/^lmsplus-data-export-\d{4}-\d{2}-\d{2}\.json$/)
    await expect(page.getByText('Data exported successfully')).toBeVisible()
    const path = must(await download.path(), 'download path')
    const data = JSON.parse(await readFile(path, 'utf8')) as Export
    expect(data.warnings).toEqual([])

    const listed = (data.voided_exam_answers ?? []).filter((r) => r.session_id === sessionId)
    expect(listed.map((r) => r.question_id)).toEqual([questionId])
    expect(listed[0]).not.toHaveProperty('is_correct')
    expect(data.quiz_answers.filter((r) => r.session_id === sessionId)).toEqual([])
    expect(data.notes).toHaveLength(1)
    expect(data.notes?.[0]).toContain('voided')
  })
})
