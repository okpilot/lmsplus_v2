/**
 * E2E — Protractor and dividers on the chart in the figure viewer (quiz tools PR 9).
 *
 * Auth: the shared student (user.json). Hermetic as quiz-tools-annotation.spec.ts: figures
 * seeded on subject 050, afterAll nulls the marker rows; sessions reset via resetStudentQuizSessions.
 */

import { expect, type Locator, type Page, test } from '@playwright/test'
import { startStudyQuiz } from './helpers/quiz-session'
import { resetStudentQuizSessions } from './helpers/quiz-session-id'
import { getAdminClient, TEST_EMAIL } from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/user.json' })

const SVG_MARKER = 'data:image/svg+xml'
const FIGURE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#f8fafc"/><circle cx="400" cy="400" r="200" fill="#3b82f6"/><rect x="700" y="250" width="300" height="300" fill="#ef4444"/></svg>`

async function clearFigureMarkers() {
  const { error } = await getAdminClient()
    .from('questions')
    .update({ question_image_url: null })
    .like('question_image_url', `${SVG_MARKER}%`)
  if (error) throw new Error(`clear figure markers: ${error.message}`)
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

async function box(loc: Locator) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('not measurable')
  return b
}

async function openViewer(page: Page) {
  await page.getByRole('button', { name: 'Open figure viewer' }).click()
  const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
  await expect(viewer).toBeVisible()
  return viewer
}

const surfaceOf = (viewer: Locator) => viewer.getByTestId('figure-stage').locator('> div')

/** Centre of the protractor's band hit area, in page px. */
async function bandPoint(viewer: Locator) {
  const b = await box(viewer.locator('[data-part="band"]'))
  return { x: b.x + b.width / 2, y: b.y + 2 }
}

test.describe('Quiz protractor and dividers', () => {
  test.setTimeout(120_000)
  test.beforeAll(seedFigures)
  test.afterAll(clearFigureMarkers)
  test.beforeEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('desktop: stays on the same chart landmark after zoom and pan, and keeps its place when hidden and shown', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openViewer(page)
    const surface = surfaceOf(viewer)
    await viewer.getByRole('button', { name: 'Protractor' }).click()
    const tool = viewer.getByTestId('chart-protractor')
    await expect(tool).toBeVisible()
    const frac = async () => {
      const s = await box(surface)
      const t = await box(viewer.locator('[data-part="band"]'))
      return { x: (t.x + t.width / 2 - s.x) / s.width, y: (t.y + t.height / 2 - s.y) / s.height }
    }
    const before = await frac()
    const s0 = await box(surface)
    await page.mouse.move(s0.x + s0.width / 2, s0.y + s0.height / 2)
    await page.mouse.wheel(0, -300)
    const stage = viewer.getByTestId('figure-stage')
    await expect.poll(async () => Number(await stage.getAttribute('data-zoom'))).toBeGreaterThan(1)
    await page.mouse.move(s0.x + 5, s0.y + 5)
    await page.mouse.down()
    await page.mouse.move(s0.x + 45, s0.y + 35, { steps: 4 })
    await page.mouse.up()
    const after = await frac()
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.002)
    expect(Math.abs(after.y - before.y)).toBeLessThan(0.002)

    const p = await bandPoint(viewer)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(p.x + 60, p.y + 40, { steps: 4 })
    await page.mouse.up()
    const placed = await frac()
    await viewer.getByRole('button', { name: 'Protractor' }).click()
    await expect(tool).toBeHidden()
    await viewer.getByRole('button', { name: 'Protractor' }).click()
    const again = await frac()
    expect(Math.abs(again.x - placed.x)).toBeLessThan(0.001)
    expect(Math.abs(again.y - placed.y)).toBeLessThan(0.001)
  })

  test('desktop: the clear middle lets a drag draw, and a tool part sits below the calculator and the question card', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openViewer(page)
    await viewer.getByRole('button', { name: 'Protractor' }).click()
    await viewer.getByTestId('draw-toggle').click()
    const t = await box(viewer.getByTestId('chart-protractor'))
    const cx = t.x + t.width / 2
    const cy = t.y + t.height / 2
    const partAt = (x: number, y: number) =>
      page.evaluate(
        ([px, py]) =>
          (
            document.elementFromPoint(px as number, py as number)?.closest('[data-part]') as
              | HTMLElement
              | null
              | undefined
          )?.dataset.part ?? null,
        [x, y],
      )
    expect(await partAt(cx, cy)).toBe('centre')
    expect(await partAt(cx - 20, cy - 20)).toBeNull()
    await page.mouse.move(cx - 20, cy - 20)
    await page.mouse.down()
    await page.mouse.move(cx + 20, cy + 20, { steps: 4 })
    await page.mouse.up()
    await expect(viewer.getByTestId('figure-mark')).toHaveCount(1)

    await viewer.getByRole('button', { name: 'Calculator' }).click()
    const calc = page.getByRole('dialog', { name: 'Calculator' })
    await expect(calc).toBeVisible()
    const c = await box(calc)
    const top = await page.evaluate(
      ([x, y]) =>
        document
          .elementFromPoint(x as number, y as number)
          ?.closest('[data-quiz-tool]')
          ?.getAttribute('data-quiz-tool') ?? '',
      [c.x + c.width / 2, c.y + c.height / 2],
    )
    expect(top).toBe('calculator')
  })

  test.describe('phone', () => {
    test.use({ hasTouch: true })

    test('phone 375x812: both buttons are usable, a touch drag moves the protractor and the toolbar does not overflow', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await startStudyQuiz(page, 10, '050')
      const viewer = await openViewer(page)
      const prot = viewer.getByRole('button', { name: 'Protractor' })
      const div = viewer.getByRole('button', { name: 'Dividers' })
      await expect(prot).toBeVisible()
      await expect(div).toBeVisible()
      const vb = await box(viewer)
      for (const b of [prot, div]) {
        const r = await box(b)
        expect(r.x).toBeGreaterThanOrEqual(vb.x)
        expect(r.x + r.width).toBeLessThanOrEqual(vb.x + vb.width + 1)
      }
      await prot.click()
      const tool = viewer.getByTestId('chart-protractor')
      const before = await box(tool)
      const p = await bandPoint(viewer)
      await page.touchscreen.tap(p.x, p.y)
      const client = await page.context().newCDPSession(page)
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: p.x, y: p.y }],
      })
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: p.x + 30, y: p.y + 20 }],
      })
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      const after = await box(tool)
      expect(Math.round(after.x - before.x)).toBeGreaterThan(10)
    })
  })
})
