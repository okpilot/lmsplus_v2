/**
 * E2E — Flight computer window in the quiz runner (quiz tools PR 8).
 *
 * Auth: the shared student (user.json). Hermetic via resetStudentQuizSessions (soft-delete).
 */

import { expect, test } from '@playwright/test'
import { startStudyQuiz } from './helpers/quiz-session'
import { resetStudentQuizSessions } from './helpers/quiz-session-id'
import { TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json', viewport: { width: 1280, height: 900 } })

test.describe('Quiz flight computer', () => {
  test.setTimeout(90_000)

  test.beforeEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('opens, closes by toggle, X and Escape, and keeps size, zoom and marks on reopen', async ({
    page,
  }) => {
    await startStudyQuiz(page, 10)
    const toggle = page.getByRole('button', { name: 'Flight computer' })
    const dialog = page.getByRole('dialog', { name: 'Flight computer' })
    await toggle.click()
    await expect(dialog).toBeVisible()
    await toggle.click()
    await expect(dialog).toBeHidden()
    await toggle.click()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()
    await toggle.click()
    await dialog.focus()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(toggle).toBeFocused()

    await toggle.click()
    const clip = dialog.locator('[data-zoom]')
    const box = await clip.boundingBox()
    if (!box) throw new Error('clip not measurable')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const scrollBefore = await page.evaluate(() => window.scrollY)
    await page.mouse.wheel(0, -300)
    const zoom = Number(await clip.getAttribute('data-zoom'))
    expect(zoom).toBeGreaterThan(1)
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)

    const before = await dialog.evaluate((el) => el.style.getPropertyValue('--fc-size'))
    const grip = dialog.getByRole('separator', { name: 'Resize flight computer' })
    const g = await grip.boundingBox()
    if (!g) throw new Error('grip not measurable')
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + 80, g.y + 80, { steps: 5 })
    await page.mouse.up()
    const after = await dialog.evaluate((el) => el.style.getPropertyValue('--fc-size'))
    expect(after).not.toBe(before)
    const width = (await dialog.boundingBox())?.width
    await toggle.click()
    await toggle.click()
    expect(await dialog.evaluate((el) => el.style.getPropertyValue('--fc-size'))).toBe(after)
    expect(Number(await clip.getAttribute('data-zoom'))).toBeCloseTo(zoom, 6)
    expect((await dialog.boundingBox())?.width).toBe(width)
  })

  test('draws a magenta mark, undoes, redoes and clears it, and drops it on reload', async ({
    page,
  }) => {
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Flight computer' }).click()
    const dialog = page.getByRole('dialog', { name: 'Flight computer' })
    const clip = dialog.locator('[data-zoom]')
    const marks = dialog.locator('[data-fc-mark]')
    const box = await clip.boundingBox()
    if (!box) throw new Error('clip not measurable')
    await dialog.getByRole('button', { name: 'Pencil', exact: true }).click()
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 })
    await page.mouse.up()
    await expect(marks).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(marks).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled()
    await dialog.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(marks).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Clear pencil marks' }).click()
    await expect(marks).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(marks).toHaveCount(1)

    await page.reload()
    await page.getByRole('button', { name: 'Flight computer' }).click()
    await expect(page.locator('[data-fc-mark]')).toHaveCount(0)
  })

  test('turns a disc by the pointer angle and never turns one on a wheel', async ({ page }) => {
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Flight computer' }).click()
    const dialog = page.getByRole('dialog', { name: 'Flight computer' })
    const clip = dialog.locator('[data-zoom]')
    const box = await clip.boundingBox()
    if (!box) throw new Error('clip not measurable')
    const layer = dialog.locator('[data-fc-layer]').first()
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.wheel(0, 100)
    expect(await layer.evaluate((el) => (el as HTMLElement).style.transform)).toBe('')
    await page.mouse.move(cx + box.width * 0.4, cy)
    await page.mouse.down()
    await page.mouse.move(cx, cy + box.height * 0.4, { steps: 8 })
    await page.mouse.up()
    const turned = await dialog
      .locator('[data-fc-layer]')
      .evaluateAll((els) => els.map((e) => (e as HTMLElement).style.transform))
    expect(turned.some((t) => /rotate\((9\d|8\d)(\.\d+)?deg\)/.test(t))).toBe(true)
  })

  test('puts the clicked window in front of the other', async ({ page }) => {
    await startStudyQuiz(page, 10)
    await page.getByRole('button', { name: 'Calculator' }).click()
    await page.getByRole('button', { name: 'Flight computer' }).click()
    const calc = page.getByRole('dialog', { name: 'Calculator' })
    const fc = page.getByRole('dialog', { name: 'Flight computer' })
    const z = (l: typeof calc) => l.evaluate((el) => Number(getComputedStyle(el).zIndex))
    expect(await z(fc)).toBeGreaterThan(await z(calc))
    await calc.getByRole('heading', { name: 'Calculator' }).click()
    expect(await z(calc)).toBeGreaterThan(await z(fc))
  })

  test('requests only flight computer images after the window opens', async ({ page }) => {
    await startStudyQuiz(page, 10)
    const urls: string[] = []
    page.on('request', (r) => urls.push(new URL(r.url()).pathname))
    // biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: place from before R-TEST-06, it proves that nothing happens (#2282)
    await page.waitForTimeout(500)
    expect(urls.filter((u) => u.startsWith('/quiz-tools/fc/'))).toEqual([])
    const mark = urls.length
    await page.getByRole('button', { name: 'Flight computer' }).click()
    await expect(page.getByRole('dialog', { name: 'Flight computer' })).toBeVisible()
    // biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: place from before R-TEST-06, it proves that nothing happens (#2282)
    await page.waitForTimeout(1000)
    const fresh = urls.slice(mark)
    expect(fresh.filter((u) => u.startsWith('/quiz-tools/fc/')).length).toBeGreaterThan(0)
    expect(
      fresh.filter((u) => !u.startsWith('/quiz-tools/fc/') && !u.startsWith('/_next/')),
    ).toEqual([])
  })

  test('hides the flight computer button and help row on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await startStudyQuiz(page, 10)
    await expect(page.getByRole('button', { name: 'Flight computer' })).toHaveCount(0)
    await page.getByRole('button', { name: 'How to use the tools' }).first().click()
    await expect(page.getByTestId('tool-help-card')).toBeVisible()
    await expect(page.getByTestId('tool-help-card')).not.toContainText('Flight computer')
  })
})
