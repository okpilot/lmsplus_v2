import { randomUUID } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import { cleanupE2eComments, E2E_COMMENT_MARKER } from './helpers/comment-cleanup'
import { clearQuizActiveSessionKeys, startStudyQuiz } from './helpers/quiz-session'
import { cleanupStudentActiveSessions, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const COMMENT = `${E2E_COMMENT_MARKER} ${randomUUID()}`

/** Opens the tab and checks the read: the heading also shows after a failed read. */
async function openComments(page: Page) {
  const read = page.waitForResponse(
    (r) => r.request().method() === 'GET' && r.url().includes('/api/quiz/comments'),
  )
  const tab = page.getByRole('button', { name: 'Comments', exact: true })
  // A click before the page is ready is lost.
  await expect(async () => {
    await tab.click()
    await expect(tab).toHaveAttribute('aria-pressed', 'true', { timeout: 500 })
  }).toPass({ timeout: 15_000 })
  expect((await read).status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Comments' })).toBeVisible()
}

test.describe('Quiz comments', () => {
  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async ({ page }) => {
    const errors: string[] = []
    for (const step of [
      cleanupE2eComments,
      () => cleanupStudentActiveSessions(TEST_EMAIL),
      () => clearQuizActiveSessionKeys(page),
    ]) {
      try {
        await step()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test("a student's comment is there after a reload and gone after Delete", async ({ page }) => {
    const comment = page.getByText(COMMENT)
    await startStudyQuiz(page)
    await openComments(page)
    await page.getByRole('textbox', { name: 'Add a comment' }).fill(COMMENT)
    await page.getByRole('button', { name: 'Post' }).click()
    await expect(comment).toBeVisible()

    await page.reload()
    await openComments(page)
    await expect(comment).toBeVisible()

    // The row has no role, so the button is found from the parent of the text.
    await comment.locator('..').getByRole('button', { name: 'Delete' }).click()
    await expect(comment).toHaveCount(0)

    await page.reload()
    await openComments(page)
    await expect(comment).toHaveCount(0)
  })
})
