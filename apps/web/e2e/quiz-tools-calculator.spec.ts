/**
 * E2E — Calculator window in the quiz runner (quiz tools PR 4).
 *
 * Auth: the shared student (user.json). Hermetic via resetStudentQuizSessions (soft-delete).
 */

import { expect, test } from '@playwright/test'
import { startStudyQuiz } from './helpers/quiz-session'
import { resetStudentQuizSessions } from './helpers/quiz-session-id'
import { TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json', viewport: { width: 1280, height: 900 } })

test.describe('Quiz calculator', () => {
  test.setTimeout(90_000)

  test.beforeEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('opens, drags, calculates, survives Next, closes on Escape without moving the layout', async ({
    page,
  }) => {
    const total = await startStudyQuiz(page, 10)
    const column = page.locator('[data-quiz-column]')
    const before = await column.boundingBox()
    expect(before).not.toBeNull()

    const toggle = page.getByRole('button', { name: 'Calculator' })
    await toggle.click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await expect(dialog).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(dialog).toBeHidden()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(dialog).toBeVisible()
    expect(await column.boundingBox()).toEqual(before)

    const start = await dialog.boundingBox()
    const bar = page.getByRole('heading', { name: 'Calculator' })
    const barBox = await bar.boundingBox()
    if (!start || !barBox) throw new Error('calculator window not measurable')
    await page.mouse.move(barBox.x + 10, barBox.y + 10)
    await page.mouse.down()
    await page.mouse.move(barBox.x - 60, barBox.y + 70, { steps: 5 })
    await page.mouse.up()
    const moved = await dialog.boundingBox()
    expect(moved).not.toEqual(start)
    const viewport = page.viewportSize()
    const barAfter = await bar.boundingBox()
    if (!moved || !viewport || !barAfter) throw new Error('calculator window not measurable')
    expect(moved.x).toBeGreaterThanOrEqual(0)
    expect(moved.y).toBeGreaterThanOrEqual(0)
    expect(moved.x + moved.width).toBeLessThanOrEqual(viewport.width)
    expect(moved.y + barAfter.height).toBeLessThanOrEqual(viewport.height)
    expect(await column.boundingBox()).toEqual(before)

    await dialog.focus()
    await page.keyboard.type('2+3')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('calculator-result')).toHaveText('5')

    const tab = page
      .getByRole('group', { name: 'Question view' })
      .getByRole('button', { pressed: true })
    const tabName = await tab.first().textContent()
    await page.keyboard.press('q')
    await page.keyboard.press('e')
    await expect(tab.first()).toHaveText(tabName ?? '')
    await expect(page.getByText(`Question 1 of ${total}`)).toBeVisible()

    await page.getByRole('button', { name: /^Next/ }).click()
    await expect(page.getByText(`Question 2 of ${total}`)).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('calculator-result')).toHaveText('5')

    await dialog.focus()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(toggle).toBeFocused()
  })

  test('resumes the same quiz after a reload with the calculator closed and cleared', async ({
    page,
  }) => {
    const total = await startStudyQuiz(page, 10)
    const sessionUrl = page.url()
    const toggle = page.getByRole('button', { name: 'Calculator' })
    await toggle.click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await dialog.focus()
    await page.keyboard.type('2+3')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('calculator-result')).toHaveText('5')

    await page.reload()
    await expect(page).toHaveURL(sessionUrl)
    await expect(page.getByText(`Question 1 of ${total}`)).toBeVisible({ timeout: 10_000 })
    await expect(dialog).toBeHidden()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')

    await toggle.click()
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('calculator-result')).toHaveText('0')
  })

  test('keeps = reachable and Close visible when the short-screen window body scrolls', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 })
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Calculator' }).click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await expect(dialog).toBeVisible()
    const equals = dialog.getByRole('button', { name: '=', exact: true })
    await equals.scrollIntoViewIfNeeded()
    await expect(equals).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport()
    await equals.click()
    await expect(dialog).toBeVisible()
  })

  test('fills the phone screen with the keypad: = is at least 44 px tall and the last row ends at the bottom', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Calculator' }).click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await expect(dialog).toBeVisible()
    const equals = await dialog.getByRole('button', { name: '=', exact: true }).boundingBox()
    if (!equals) throw new Error('= key not measurable')
    expect(equals.height).toBeGreaterThanOrEqual(44)
    expect(844 - (equals.y + equals.height)).toBeLessThanOrEqual(24)
  })

  test('opens below the sticky session header after the page was scrolled', async ({ page }) => {
    await startStudyQuiz(page, 10)
    await page.evaluate(() => window.scrollTo(0, 400))
    await page.getByRole('button', { name: 'Calculator' }).click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await expect(dialog).toBeVisible()
    const header = await page.locator('[data-session-header]').boundingBox()
    const box = await dialog.boundingBox()
    if (!header || !box) throw new Error('header or calculator window not measurable')
    expect(box.y).toBeGreaterThanOrEqual(header.y + header.height)
  })

  test('fits long results and the error message inside the result line', async ({ page }) => {
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Calculator' }).click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await expect(dialog).toBeVisible()
    await dialog.focus()
    const result = page.getByTestId('calculator-result')
    const cases: [string, string][] = [
      ['1/3/100000000', '0'],
      ['-1.234567891*10^-99', '-'],
      ['123456789*7000', '8'],
      ['1+', 'S'],
    ]
    for (const [expression, firstChar] of cases) {
      await page.keyboard.press('Delete')
      await page.keyboard.type(expression)
      await page.keyboard.press('Enter')
      await expect(result).toHaveText(new RegExp(`^${firstChar}`))
      const fit = await result.evaluate((output) => {
        const span = output.querySelector('span') ?? output
        return { scroll: span.scrollWidth, client: output.clientWidth }
      })
      expect(fit.scroll).toBeLessThanOrEqual(fit.client)
    }
  })

  test('keeps the input line and font sizes unchanged between idle, editing, result and error', async ({
    page,
  }) => {
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Calculator' }).click()
    const dialog = page.getByRole('dialog', { name: 'Calculator' })
    await expect(dialog).toBeVisible()
    await dialog.focus()
    const input = page.getByTestId('calculator-input')
    const result = page.getByTestId('calculator-result')
    const size = (l: typeof input) => l.evaluate((el) => getComputedStyle(el).fontSize)
    const idleSize = await size(input)
    expect(await size(result)).toBe(idleSize)
    const textLeftGap = (l: typeof input) =>
      l.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const cs = getComputedStyle(el)
        const edge = el.getBoundingClientRect().left + Number.parseFloat(cs.paddingLeft)
        return Math.abs(range.getBoundingClientRect().left - edge)
      })
    await page.keyboard.type('123')
    expect(await textLeftGap(input)).toBeLessThanOrEqual(2)
    const before = await input.boundingBox()
    await page.keyboard.press('Enter')
    await expect(result).toHaveText('123')
    expect(await input.boundingBox()).toEqual(before)
    expect(await size(input)).toBe(idleSize)
    const ib = await input.boundingBox()
    const rb = await result.boundingBox()
    if (!ib || !rb) throw new Error('not measurable')
    expect(ib.y).toBeLessThan(rb.y)
    expect(await textLeftGap(input)).toBeLessThanOrEqual(2)
    for (const expression of ['1/0', '-1/300000000']) {
      await page.keyboard.press('Delete')
      await page.keyboard.type(expression)
      await page.keyboard.press('Enter')
      expect(await size(input)).toBe(idleSize)
      expect(await size(result)).toBe(idleSize)
    }
    const long = await result.evaluate((output) => {
      const span = output.querySelector('span') ?? output
      return { scroll: span.scrollWidth, client: output.clientWidth }
    })
    expect(long.scroll).toBeLessThanOrEqual(long.client)
  })
})
