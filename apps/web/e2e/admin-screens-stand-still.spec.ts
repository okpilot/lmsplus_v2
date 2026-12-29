import { expect, type Page, test } from '@playwright/test'
import { expectNothingMoves } from './helpers/still'

/**
 * Half a window, 950 by 900: no page scrolls sideways, and a press moves nothing outside the area
 * that it changes. Known jumps carry `known` and wait for #2441.
 */
test.use({
  storageState: 'e2e/.auth/admin.json',
  viewport: { width: 950, height: 900 },
  // Playwright hides scroll bars by default; a bar that comes or goes moves the page.
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
})

/** Opens a page and waits for its loaded content, not for its skeleton. */
async function openPage(
  page: Page,
  path: string,
  role: 'button' | 'columnheader' | 'tab',
  name: string,
) {
  await page.goto(path)
  await expect(page.getByRole(role, { name }).first()).toBeVisible()
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
}

function widths(page: Page) {
  return page.evaluate(() => {
    const { clientWidth, scrollWidth } = document.documentElement
    return { bar: window.innerWidth - clientWidth, sideways: scrollWidth - clientWidth }
  })
}

const openQuestions = (page: Page) =>
  openPage(page, '/app/admin/questions', 'columnheader', 'Actions')

test('the scroll bar of a long page takes width', async ({ page }) => {
  await openQuestions(page)
  expect((await widths(page)).bar).toBeGreaterThan(0)
})

const PAGES = [
  { path: '/app/admin/dashboard', role: 'columnheader', name: 'Mastery' },
  { path: '/app/admin/exam-config', role: 'button', name: 'Meteorology' },
  { path: '/app/admin/internal-exams', role: 'tab', name: 'Sittings' },
  { path: '/app/admin/questions', role: 'columnheader', name: 'Actions' },
  { path: '/app/admin/students', role: 'columnheader', name: 'Actions' },
  { path: '/app/admin/syllabus', role: 'button', name: 'Meteorology' },
  { path: '/app/invigilation', role: 'tab', name: 'Today' },
] as const

for (const { path, role, name } of PAGES) {
  test(`${path} does not scroll sideways`, async ({ page }) => {
    await openPage(page, path, role, name)
    expect((await widths(page)).sideways).toBe(0)
  })
}

test.describe('nothing moves', () => {
  test('when a question is ticked', async ({ page }) => {
    await openQuestions(page)
    const row = page.getByRole('checkbox', { name: /^Select question/ }).first()
    await expectNothingMoves(page, row, {
      known: '#2441: the bar with the actions pushes the list down',
      press: async () => {
        await row.click()
        await expect(page.getByText('1 selected')).toBeVisible()
      },
    })
  })

  test('when the tick of a question is cleared', async ({ page }) => {
    await openQuestions(page)
    const row = page.getByRole('checkbox', { name: /^Select question/ }).first()
    await row.click()
    await expect(page.getByText('1 selected')).toBeVisible()
    await expectNothingMoves(page, row, {
      known: '#2441: the list goes up when the bar with the actions closes',
      press: async () => {
        await row.click()
        await expect(page.getByText('1 selected')).toBeHidden()
      },
    })
  })

  test('when a filter opens', async ({ page }) => {
    await openQuestions(page)
    const filter = page.getByRole('combobox', { name: 'Status' })
    await expectNothingMoves(page, filter, {
      press: async () => {
        await filter.click()
        await expect(page.getByRole('option', { name: 'Active' })).toBeVisible()
      },
    })
  })

  test('when a filter empties the list', async ({ page }) => {
    await openQuestions(page)
    const filter = page.getByRole('combobox', { name: 'Status' })
    await expectNothingMoves(page, filter, {
      known: '#2441: "New Question" goes right when the scroll bar goes away',
      press: async () => {
        await filter.click()
        const option = page.getByRole('option', { name: 'Draft' })
        await expect(option).toBeVisible()
        // Playwright scrolls the page when it clicks in a list that is still opening.
        await page.evaluate(() =>
          Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
        )
        await option.click()
        await expect(page.getByRole('listbox')).toBeHidden()
        await expect(page.getByText('No questions found')).toBeVisible()
      },
    })
  })

  test('when the tab of the students page changes', async ({ page }) => {
    await openPage(page, '/app/admin/students', 'columnheader', 'Actions')
    const tab = page.getByRole('tab', { name: 'Groups' })
    await expectNothingMoves(page, tab, {
      ignore: '[role="tabpanel"]',
      press: async () => {
        await tab.click()
        await expect(page.getByRole('button', { name: 'New Group' })).toBeVisible()
      },
    })
  })

  test('when the tab of the internal exams page changes', async ({ page }) => {
    await openPage(page, '/app/admin/internal-exams', 'tab', 'Sittings')
    const tab = page.getByRole('tab', { name: 'Codes' })
    await expectNothingMoves(page, tab, {
      ignore: '[role="tabpanel"]',
      known: '#2441: the tabs go up when "New sitting" goes away',
      press: async () => {
        await tab.click()
        await expect(page.getByRole('combobox', { name: 'Status filter' })).toBeVisible()
      },
    })
  })
})
