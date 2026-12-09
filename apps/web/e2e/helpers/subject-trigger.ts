import { expect, type Locator, type Page } from '@playwright/test'

export type QuizModeLabel = 'Discovery' | 'Study' | 'Practice Exam'

export function subjectTrigger(page: Page, mode: QuizModeLabel): Locator {
  return page
    .getByTestId('tabpanel-new')
    .filter({ has: page.getByRole('button', { name: mode, exact: true, pressed: true }) })
    .getByTestId('subject-trigger')
    .filter({ visible: true })
}

/** Clicks a quiz mode button and waits until it reports aria-pressed. Works on /app/quiz and /app/vfr-rt. */
export async function selectMode(page: Page, mode: QuizModeLabel): Promise<void> {
  const button = page
    .getByRole('group', { name: 'Mode', exact: true })
    .getByRole('button', { name: mode, exact: true })
  await expect(button).toBeEnabled({ timeout: 15_000 })
  await expect(async () => {
    await button.click({ timeout: 5_000 })
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
}
