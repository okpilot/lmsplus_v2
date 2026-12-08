import type { Locator, Page } from '@playwright/test'

export type QuizModeLabel = 'Discovery' | 'Study' | 'Practice Exam'

export function subjectTrigger(page: Page, mode: QuizModeLabel): Locator {
  return page
    .getByTestId('tabpanel-new')
    .filter({ has: page.getByRole('button', { name: mode, exact: true, pressed: true }) })
    .getByTestId('subject-trigger')
    .filter({ visible: true })
}
