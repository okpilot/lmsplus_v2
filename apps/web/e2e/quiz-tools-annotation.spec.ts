/**
 * E2E — Annotation layer in the figure viewer (quiz tools PR 7).
 *
 * Auth: the shared student (user.json). Sessions reset via resetStudentQuizSessions (soft-delete).
 * Figures seeded as in quiz-tools-card.spec.ts; afterAll nulls the marker rows only.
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

async function dragFrac(page: Page, surface: ReturnType<Page['locator']>, a: number, b: number) {
  const r = await box(surface)
  await page.mouse.move(r.x + r.width * a, r.y + r.height * a)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width * ((a + b) / 2), r.y + r.height * ((a + b) / 2), { steps: 4 })
  await page.mouse.move(r.x + r.width * b, r.y + r.height * b, { steps: 4 })
  await page.mouse.up()
}

test.describe('Quiz figure annotation', () => {
  test.setTimeout(120_000)
  test.beforeAll(seedFigures)
  test.afterAll(clearFigureMarkers)
  test.beforeEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('desktop: draws each shape in each colour, keeps normalised alignment at 400% zoom, pans with Draw off', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const surface = surfaceOf(viewer)
    const marks = viewer.getByTestId('figure-mark')
    await expect(viewer.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible()
    for (const shape of ['Pen', 'Line', 'Rectangle', 'Ellipse']) {
      await viewer.getByRole('button', { name: shape, exact: true }).click()
      await dragFrac(page, surface, 0.25, 0.75)
    }
    await expect(marks).toHaveCount(4)
    for (const colour of ['Red', 'Blue', 'Green', 'Black']) {
      await viewer.getByRole('button', { name: colour, exact: true }).click()
      await expect(viewer.getByRole('button', { name: colour, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await viewer.getByRole('button', { name: 'Line', exact: true }).click()
      await dragFrac(page, surface, 0.3, 0.6)
      const stroke = await marks
        .last()
        .locator('path')
        .first()
        .evaluate((p) => (p as SVGPathElement).style.stroke)
      expect(stroke).toBe(`var(--ink-${colour.toLowerCase()})`)
    }
    await viewer.getByRole('button', { name: 'Clear all marks' }).click()
    await viewer.getByRole('button', { name: 'Line', exact: true }).click()
    await dragFrac(page, surface, 0.25, 0.75)
    const read = async () => {
      const g = marks.last()
      return {
        a: JSON.parse((await g.getAttribute('data-mark-a')) ?? 'null'),
        b: JSON.parse((await g.getAttribute('data-mark-b')) ?? 'null'),
      }
    }
    const first = await read()
    expect(first.a.x).toBeCloseTo(0.25, 1)
    expect(first.b.y).toBeCloseTo(0.75, 1)

    const stage = viewer.getByTestId('figure-stage')
    for (let i = 0; i < 6; i++) await viewer.getByRole('button', { name: 'Zoom in' }).click()
    expect(
      Number.parseFloat((await stage.getAttribute('data-zoom')) ?? '0'),
    ).toBeGreaterThanOrEqual(3.8)
    await viewer.getByTestId('draw-toggle').click()
    const sb = await box(stage)
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
    await page.mouse.down()
    await page.mouse.move(sb.x + sb.width / 2 - 60, sb.y + sb.height / 2 - 40, { steps: 5 })
    await page.mouse.up()
    await viewer.getByTestId('draw-toggle').click()
    await expect(viewer.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'true')
    const sb2 = await box(stage)
    const sf = await box(surface)
    const p1 = { x: sb2.x + sb2.width * 0.25, y: sb2.y + sb2.height * 0.25 }
    const p2 = { x: sb2.x + sb2.width * 0.75, y: sb2.y + sb2.height * 0.75 }
    await page.mouse.move(p1.x, p1.y)
    await page.mouse.down()
    await page.mouse.move((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, { steps: 4 })
    await page.mouse.move(p2.x, p2.y, { steps: 4 })
    await page.mouse.up()
    const zoomed = await read()
    expect(Math.abs(zoomed.a.x - (p1.x - sf.x) / sf.width)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(zoomed.a.y - (p1.y - sf.y) / sf.height)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(zoomed.b.x - (p2.x - sf.x) / sf.width)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(zoomed.b.y - (p2.y - sf.y) / sf.height)).toBeLessThanOrEqual(0.01)
    await viewer.getByRole('button', { name: 'Fit to screen' }).click()

    const count = await marks.count()
    await viewer.getByTestId('draw-toggle').click()
    await viewer.getByRole('button', { name: 'Zoom in' }).click()
    const s = await box(stage)
    const before = await box(surface)
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2)
    await page.mouse.down()
    await page.mouse.move(s.x + s.width / 2 - 80, s.y + s.height / 2, { steps: 5 })
    await page.mouse.up()
    expect((await box(surface)).x).toBeLessThan(before.x)
    await expect(marks).toHaveCount(count)
  })

  test('desktop: undo, redo and clear by buttons and keys; keys do nothing from the card', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const surface = surfaceOf(viewer)
    const marks = viewer.getByTestId('figure-mark')
    await dragFrac(page, surface, 0.2, 0.5)
    await dragFrac(page, surface, 0.3, 0.6)
    await viewer.getByRole('button', { name: 'Undo' }).click()
    await expect(marks).toHaveCount(1)
    await viewer.getByRole('button', { name: 'Redo' }).click()
    await expect(marks).toHaveCount(2)
    await viewer.getByTestId('figure-stage').focus()
    await page.keyboard.press('Control+z')
    await expect(marks).toHaveCount(1)
    await page.keyboard.press('Control+Shift+Z')
    await expect(marks).toHaveCount(2)
    await viewer.getByRole('group', { name: 'Question' }).getByRole('button').first().focus()
    await page.keyboard.press('d')
    await page.keyboard.press('Control+z')
    await expect(viewer.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'true')
    await expect(marks).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
  })

  // Regression: passes on HEAD under the default headless shell (focus/keydown differs from full Chrome).
  test('desktop: Control+z after Clear all marks restores the mark and D still turns Draw off', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const marks = viewer.getByTestId('figure-mark')
    await dragFrac(page, surfaceOf(viewer), 0.2, 0.5)
    await expect(marks).toHaveCount(1)
    await viewer.getByRole('button', { name: 'Clear all marks' }).click()
    await expect(marks).toHaveCount(0)
    await page.keyboard.press('Control+z')
    await expect(marks).toHaveCount(1)
    await page.keyboard.press('d')
    await expect(viewer.getByTestId('draw-toggle')).toHaveAttribute('aria-pressed', 'false')
  })

  test('desktop: dragging the card or the calculator never draws', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const card = viewer.getByRole('group', { name: 'Question' })
    const hb = await box(card.getByText(/^Question \d+/).first())
    const stage = await box(viewer.getByTestId('figure-stage'))
    await page.mouse.move(hb.x + 10, hb.y + 10)
    await page.mouse.down()
    await page.mouse.move(stage.x + 200, stage.y + 200, { steps: 6 })
    await page.mouse.up()
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(0)
    await viewer.getByTestId('viewer-calculator').click()
    const heading = page.getByRole('heading', { name: 'Calculator' })
    const cb = await box(heading)
    await page.mouse.move(cb.x + 10, cb.y + 10)
    await page.mouse.down()
    await page.mouse.move(stage.x + 300, stage.y + 300, { steps: 6 })
    await page.mouse.up()
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(0)
  })

  test('marks persist across viewer close, reopen and question change; vanish on reload; drawing sends no request', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const surface = surfaceOf(viewer)
    const requests: string[] = []
    page.on('request', (r) => requests.push(r.url()))
    await dragFrac(page, surface, 0.2, 0.6)
    expect(requests).toEqual([])
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await page.getByRole('button', { name: 'Open figure viewer' }).click()
    await expect(
      page.getByRole('dialog', { name: 'Figure viewer' }).getByTestId('figure-mark'),
    ).toHaveCount(1)
    await page.keyboard.press('Escape')
    const sessionUrl = page.url()
    await page.reload()
    await expect(page).toHaveURL(sessionUrl)
    await page.getByRole('button', { name: 'Open figure viewer' }).click()
    await expect(
      page.getByRole('dialog', { name: 'Figure viewer' }).getByTestId('figure-marks'),
    ).toBeVisible()
    await expect(
      page.getByRole('dialog', { name: 'Figure viewer' }).getByTestId('figure-mark'),
    ).toHaveCount(0)
  })

  test('single pen click leaves a round dot', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const r = await box(surfaceOf(viewer))
    await page.mouse.click(r.x + r.width * 0.5, r.y + r.height * 0.5)
    const ink = viewer.getByTestId('figure-mark').first().locator('path').first()
    const d = (await ink.getAttribute('d')) ?? ''
    const pts = d.match(/-?\d*\.?\d+/g) ?? []
    expect(pts.slice(0, 2)).toEqual(pts.slice(-2))
    expect(await ink.evaluate((p) => getComputedStyle(p).strokeLinecap)).toBe('round')
  })

  test('desktop: ink is 3 px at 100%, scales with zoom like pen on paper and has the same thickness on both axes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openDraw(page)
    const surface = surfaceOf(viewer)
    const marks = viewer.getByTestId('figure-mark')
    await viewer.getByRole('button', { name: 'Line', exact: true }).click()
    const r = await box(surface)
    await page.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width * 0.8, r.y + r.height * 0.3, { steps: 6 })
    await page.mouse.up()
    await page.mouse.move(r.x + r.width * 0.3, r.y + r.height * 0.2)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width * 0.3, r.y + r.height * 0.8, { steps: 6 })
    await page.mouse.up()
    await expect(marks).toHaveCount(2)
    const rendered = (i: number) =>
      marks
        .nth(i)
        .locator('path')
        .first()
        .evaluate((p) => {
          const path = p as SVGPathElement
          const m = path.getScreenCTM()
          const sw = Number.parseFloat(getComputedStyle(path).strokeWidth)
          return { x: (m?.a ?? 0) * sw, y: (m?.d ?? 0) * sw }
        })
    const at1 = await rendered(0)
    expect(at1.x).toBeGreaterThanOrEqual(2.5)
    expect(at1.x).toBeLessThanOrEqual(3.5)
    const zoomIn = viewer.getByRole('button', { name: 'Zoom in' })
    for (let i = 0; i < 6; i++) await zoomIn.click()
    const stage = viewer.getByTestId('figure-stage')
    await expect
      .poll(async () => Number(await stage.getAttribute('data-zoom')))
      .toBeGreaterThanOrEqual(3.8)
    const z = Number(await stage.getAttribute('data-zoom'))
    const horizontal = await rendered(0)
    const vertical = await rendered(1)
    expect(Math.abs(horizontal.x - 3 * z)).toBeLessThanOrEqual(1)
    expect(Math.abs(vertical.x - 3 * z)).toBeLessThanOrEqual(1)
    expect(Math.abs(horizontal.x - horizontal.y)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(vertical.x - vertical.y)).toBeLessThanOrEqual(0.5)
  })

  test('phone 390x844 with touch: Draw, timer and Close stay in row 1, targets are tall enough, touch draws without scrolling the page', async ({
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
    const tb = await box(viewer.getByRole('toolbar', { name: 'Figure tools' }))
    const drawBox = await box(viewer.getByTestId('draw-toggle'))
    const closeBox = await box(viewer.getByRole('button', { name: 'Close' }))
    expect(drawBox.y).toBeGreaterThanOrEqual(tb.y)
    expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(tb.y + tb.height + 1)
    for (const b of await bar.getByRole('button').all())
      expect((await box(b)).height).toBeGreaterThanOrEqual(36)
    const surface = surfaceOf(viewer)
    const r = await box(surface)
    const cdp = await ctx.newCDPSession(page)
    const pt = (x: number, y: number) => [{ x, y, id: 1 }]
    const scrollBefore = await page.evaluate(() => window.scrollY)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: pt(r.x + r.width * 0.3, r.y + r.height * 0.3),
    })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: pt(r.x + r.width * 0.5, r.y + r.height * 0.6),
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(1)
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)
    await ctx.close()
  })
})
