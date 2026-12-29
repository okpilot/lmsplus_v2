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

const TABLE = '[data-slot="table-container"]'
/** The row with "New Question", directly above the table. */
const ABOVE_TABLE = `:has(+ ${TABLE})`
const QUESTION_LIST = `${ABOVE_TABLE}, ${TABLE}, ${TABLE} ~ *`
const SOON = { timeout: 2_000 }

function firstQuestion(page: Page) {
  const row = page.getByRole('checkbox', { name: /^Select question/ }).first()
  const count = page.getByText('1 selected')
  return {
    row,
    tick: async () => {
      await row.check(SOON)
      await expect(count).toBeVisible(SOON)
    },
    clear: async () => {
      await row.uncheck(SOON)
      await expect(count).toBeHidden(SOON)
    },
  }
}

test.describe('nothing moves', () => {
  test('when a question is ticked', async ({ page }) => {
    await openQuestions(page)
    const { row, tick } = firstQuestion(page)
    await expectNothingMoves(page, row, {
      known: { issue: '#2441: the bar with the actions moves the list', area: QUESTION_LIST },
      press: tick,
    })
  })

  test('when the tick of a question is cleared', async ({ page }) => {
    await openQuestions(page)
    const { row, tick, clear } = firstQuestion(page)
    await expect(tick).toPass({ timeout: 10_000 })
    await expectNothingMoves(page, row, {
      known: { issue: '#2441: the bar with the actions moves the list', area: QUESTION_LIST },
      press: clear,
    })
  })

  test('when a filter opens', async ({ page }) => {
    await openQuestions(page)
    const filter = page.getByRole('combobox', { name: 'Status' })
    await expectNothingMoves(page, filter, {
      press: async () => {
        if (!(await page.getByRole('listbox').isVisible())) await filter.click(SOON)
        await expect(page.getByRole('option', { name: 'Active' })).toBeVisible(SOON)
      },
    })
  })

  test('when a search empties the list', async ({ page }) => {
    await openQuestions(page)
    const search = page.getByRole('searchbox', { name: 'Search questions' })
    await expectNothingMoves(page, search, {
      known: { issue: '#2441: the scroll bar goes away', area: ABOVE_TABLE },
      press: async () => {
        await search.fill('no question holds this text')
        await search.press('Enter')
        await expect(page.getByText('No questions found')).toBeVisible(SOON)
      },
    })
  })

  test('when the tab of the students page changes', async ({ page }) => {
    await openPage(page, '/app/admin/students', 'columnheader', 'Actions')
    const tab = page.getByRole('tab', { name: 'Groups' })
    await expectNothingMoves(page, tab, {
      ignore: '[role="tabpanel"]',
      press: async () => {
        await tab.click(SOON)
        await expect(page.getByRole('button', { name: 'New Group' })).toBeVisible(SOON)
      },
    })
  })

  test('when the tab of the internal exams page changes', async ({ page }) => {
    await openPage(page, '/app/admin/internal-exams', 'tab', 'Sittings')
    const tab = page.getByRole('tab', { name: 'Codes' })
    await expectNothingMoves(page, tab, {
      ignore: '[role="tabpanel"]',
      known: { issue: '#2441: "New sitting" goes away', area: '[role="tablist"]' },
      press: async () => {
        await tab.click(SOON)
        await expect(page.getByRole('combobox', { name: 'Status filter' })).toBeVisible(SOON)
      },
    })
  })
})
