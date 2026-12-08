import type { Locator, Page } from '@playwright/test'

export function subjectTrigger(page: Page): Locator {
  return page.getByTestId('tabpanel-new').getByTestId('subject-trigger').filter({ visible: true })
}
