/**
 * E2E — Mark eraser in the figure viewer (quiz tools PR 7).
 *
 * Auth: the shared student (user.json). Sessions reset via resetStudentQuizSessions (soft-delete).
 * Figures seeded as in quiz-tools-annotation.spec.ts; afterAll nulls the marker rows only.
 */

import { expect, type Page, test } from '@playwright/test'
import { startStudyQuiz } from './helpers/quiz-session'
import { resetStudentQuizSessions } from './helpers/quiz-session-id'
import { getAdminClient, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const SVG_MARKER = 'data:image/svg+xml'
const FIGURE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#f8fafc"/><g stroke="#94a3b8" stroke-width="2">${Array.from({ length: 11 }, (_, i) => `<line x1="${(i + 1) * 100}" y1="0" x2="${(i + 1) * 100}" y2="800"/>`).join('')}${Array.from({ length: 7 }, (_, i) => `<line x1="0" y1="${(i + 1) * 100}" x2="1200" y2="${(i + 1) * 100}"/>`).join('')}</g><circle cx="400" cy="400" r="200" fill="#3b82f6"/><rect x="700" y="250" width="300" height="300" fill="#ef4444"/></svg>`

async function clearFigureMarkers() {
  const { error } = await getAdminClient()
    .from('questions')
    .update({ question_image_url: null })
    .like('question_image_url', `${SVG_MARKER}%`)
  if (error) throw new Error(`clear figure markers: ${error.message}`)
}

async function box(loc: ReturnType<Page['locator']>) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('not measurable')
  return b
}

async function seedFigures() {
  await clearFigureMarkers()
  const admin = getAdminClient()
  const { data: subject, error: subjectError } = await admin
    .from('easa_subjects')
    .select('id')
    .eq('code', '050')
    .single()
  if (subjectError) throw new Error(`subject 050: ${subjectError.message}`)
  const { error } = await admin
    .from('questions')
    .update({ question_image_url: `${SVG_MARKER},${encodeURIComponent(FIGURE_SVG)}` })
    .eq('subject_id', subject.id)
    .is('question_image_url', null)
  if (error) throw new Error(`seed figures: ${error.message}`)
}

async function openDraw(page: Page) {
  await page.getByRole('button', { name: 'Open figure viewer' }).click()
  const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
  await expect(viewer).toBeVisible()
  const toggle = viewer.getByTestId('draw-toggle')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  return viewer
}

const surfaceOf = (viewer: ReturnType<Page['locator']>) =>
  viewer.getByTestId('figure-stage').locator('> div')

type Loc = ReturnType<Page['locator']>

async function lineAt(page: Page, surface: Loc, yFrac: number) {
  const r = await box(surface)
  await page.mouse.move(r.x + r.width * 0.2, r.y + r.height * yFrac)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width * 0.8, r.y + r.height * yFrac, { steps: 8 })
  await page.mouse.up()
}

async function threeLines(page: Page, viewer: Loc) {
  const surface = surfaceOf(viewer)
  await viewer.getByRole('button', { name: 'Line', exact: true }).click()
  for (const y of [0.2, 0.5, 0.8]) await lineAt(page, surface, y)
  await expect(viewer.getByTestId('figure-mark')).toHaveCount(3)
  return surface
}

test.describe('Quiz figure eraser', () => {
  test.setTimeout(120_000)
  test.beforeAll(seedFigures)
  test.afterAll(clearFigureMarkers)
  test.beforeEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('desktop: dragging the Eraser across two of three marks removes them, Ctrl+Z restores them and the Pen draws again', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const surface = await threeLines(page, viewer)
    const marks = viewer.getByTestId('figure-mark')
    const eraser = viewer.getByRole('button', { name: 'Eraser', exact: true })
    await eraser.click()
    await expect(eraser).toHaveAttribute('aria-pressed', 'true')
    const r = await box(surface)
    await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.1)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.55, { steps: 30 })
    await page.mouse.up()
    await expect(marks).toHaveCount(1)
    await page.keyboard.press('Control+z')
    await expect(marks).toHaveCount(3)
    await viewer.getByRole('button', { name: 'Pen', exact: true }).click()
    await page.mouse.move(r.x + r.width * 0.3, r.y + r.height * 0.35)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.4, { steps: 6 })
    await page.mouse.up()
    await expect(marks).toHaveCount(4)
  })

  test('phone 390x844 with touch: the Eraser fits in the bar rows and a tap erases a mark', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({
      storageState: 'e2e/.auth/user.json',
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    })
    const page = await ctx.newPage()
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const bar = viewer.getByRole('toolbar', { name: 'Drawing tools' })
    const eraser = bar.getByRole('button', { name: 'Eraser', exact: true })
    await expect(eraser).toBeVisible()
    const barBox = await box(bar)
    const eraserBox = await box(eraser)
    expect(eraserBox.x).toBeGreaterThanOrEqual(barBox.x - 1)
    expect(eraserBox.x + eraserBox.width).toBeLessThanOrEqual(barBox.x + barBox.width + 1)
    expect(eraserBox.height).toBeGreaterThanOrEqual(36)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    const surface = surfaceOf(viewer)
    const r = await box(surface)
    const cdp = await ctx.newCDPSession(page)
    const touch = async (
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      x?: number,
      y?: number,
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined || y === undefined ? [] : [{ x, y, id: 1 }],
      })
    await viewer.getByRole('button', { name: 'Line', exact: true }).click()
    const y = r.y + r.height * 0.5
    await touch('touchStart', r.x + r.width * 0.2, y)
    await touch('touchMove', r.x + r.width * 0.8, y)
    await touch('touchEnd')
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(1)
    await eraser.click()
    await touch('touchStart', r.x + r.width * 0.5, y)
    await touch('touchEnd')
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(0)
    await ctx.close()
  })
})
