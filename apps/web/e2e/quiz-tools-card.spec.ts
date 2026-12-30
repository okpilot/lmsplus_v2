// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * E2E — Floating question card in the figure viewer (quiz tools PR 6).
 *
 * Auth: the shared student (user.json). Sessions reset via resetStudentQuizSessions (soft-delete).
 * Figures seeded as in quiz-tools-viewer.spec.ts; afterAll nulls the marker rows only.
 * Short-answer, ordering and exam (Confirm Answer) cards: unit tests only (seed has no such figure question).
 */

import { expect, type Page, test } from '@playwright/test'
import { readServerAnsweredCount, startStudyQuiz } from './helpers/quiz-session'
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

async function openViewer(page: Page) {
  await page.getByRole('button', { name: 'Open figure viewer' }).click()
  const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
  await expect(viewer).toBeVisible()
  return viewer
}

async function box(loc: ReturnType<Page['locator']>) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('not measurable')
  return b
}

test.describe('Quiz figure viewer question card', () => {
  test.setTimeout(120_000)
  test.beforeAll(async () => {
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
    const { count: withoutFigure, error: countError } = await admin
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .eq('subject_id', subject.id)
      .eq('status', 'active')
      .is('deleted_at', null)
      .is('question_image_url', null)
    if (countError) throw new Error(`count figureless: ${countError.message}`)
    expect(withoutFigure).toBe(0)
    const { count: total, error: totalError } = await admin
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .eq('subject_id', subject.id)
      .eq('status', 'active')
      .is('deleted_at', null)
    if (totalError) throw new Error(`count 050: ${totalError.message}`)
    expect(total).toBeGreaterThanOrEqual(10)
  })
  test.afterAll(clearFigureMarkers)
  test.beforeEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })
  test.afterEach(async () => {
    await resetStudentQuizSessions(TEST_EMAIL)
  })

  test('desktop: card shows one answer set, answers from the card, drags, folds, hides and restores', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const pageOptions = await page.getByTestId(/^option-/).count()
    expect(pageOptions).toBeGreaterThan(1)
    const viewer = await openViewer(page)
    const toggle = viewer.getByRole('button', { name: 'Question', exact: true })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    const card = viewer.getByRole('group', { name: 'Question' })
    await expect(card).toBeVisible()

    await expect(page.getByTestId(/^option-/)).toHaveCount(pageOptions)
    await expect(viewer.getByTestId(/^option-/)).toHaveCount(pageOptions)
    await expect(card.getByRole('button', { name: /previous|next|skip/i })).toHaveCount(0)

    const stage = viewer.getByTestId('figure-stage')
    const stageBox = await box(stage)
    const start = await box(card)
    expect(
      Math.abs(start.x + start.width + 16 - (stageBox.x + stageBox.width)),
    ).toBeLessThanOrEqual(2)
    expect(
      Math.abs(start.y + start.height + 16 - (stageBox.y + stageBox.height)),
    ).toBeLessThanOrEqual(2)

    const header = card.getByText(/^Question \d+/).first()
    const hb = await box(header)
    await page.mouse.move(hb.x + 10, hb.y + 10)
    await page.mouse.down()
    await page.mouse.move(hb.x - 200, hb.y - 150, { steps: 6 })
    await page.mouse.up()
    const dragged = await box(card)
    expect(dragged.x).toBeLessThan(start.x - 100)
    expect(dragged.y).toBeLessThan(start.y - 100)
    expect(dragged.x).toBeGreaterThanOrEqual(stageBox.x - 1)
    expect(dragged.y).toBeGreaterThanOrEqual(stageBox.y - 1)

    const hb2 = await box(header)
    await page.mouse.move(hb2.x + 10, hb2.y + 10)
    await page.mouse.down()
    await page.mouse.move(hb2.x + 10, stageBox.y - 20, { steps: 6 })
    await page.mouse.up()
    const moved = await box(card)
    expect(Math.abs(moved.y - stageBox.y)).toBeLessThanOrEqual(1)

    await page.mouse.move(moved.x + 20, moved.y + 20)
    await page.mouse.wheel(0, -300)
    await expect(stage).toHaveAttribute('data-zoom', '1')

    const minimise = card.getByRole('button', { name: 'Minimise question' })
    await minimise.click()
    const folded = await box(card)
    expect(folded.height).toBeLessThan(moved.height)
    expect(Math.abs(folded.y - moved.y)).toBeLessThanOrEqual(2)
    await card.getByRole('button', { name: 'Restore question' }).click()
    expect(Math.abs((await box(card)).height - moved.height)).toBeLessThanOrEqual(2)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(card).toBeHidden()
    await toggle.click()
    await expect(card).toBeVisible()
    const again = await box(card)
    expect(Math.abs(again.x - moved.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(again.y - moved.y)).toBeLessThanOrEqual(1)

    expect(await readServerAnsweredCount()).toBe(0)
    await card
      .getByTestId(/^option-/)
      .first()
      .click()
    await card.getByTestId('submit-answer').click()
    await expect.poll(readServerAnsweredCount).toBe(1)
    await expect(card.getByTestId('submit-answer')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expect(page.getByTestId('submit-answer')).toHaveCount(0)
  })

  test('desktop: a minimised card in the lower half keeps its bottom edge', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const viewer = await openViewer(page)
    const card = viewer.getByRole('group', { name: 'Question' })
    const before = await box(card)
    await card.getByRole('button', { name: 'Minimise question' }).click()
    const after = await box(card)
    expect(Math.abs(after.y + after.height - (before.y + before.height))).toBeLessThanOrEqual(2)
    expect(after.height).toBeLessThan(before.height)
  })

  test('desktop: card state survives close and reopen and moving to the next question', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    let viewer = await openViewer(page)
    let card = viewer.getByRole('group', { name: 'Question' })
    await card.getByRole('button', { name: 'Minimise question' }).click()
    const folded = await box(card)
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await page.getByRole('button', { name: 'Next ›' }).click()
    viewer = await openViewer(page)
    card = viewer.getByRole('group', { name: 'Question' })
    await expect(card.getByRole('button', { name: 'Restore question' })).toBeVisible()
    const reopened = await box(card)
    expect(Math.abs(reopened.x - folded.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(reopened.y - folded.y)).toBeLessThanOrEqual(1)
  })

  test('desktop: calculator stacks above the card and Escape closes it before the viewer', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const figure = page.getByRole('button', { name: 'Open figure viewer' })
    const viewer = await openViewer(page)
    const card = viewer.getByRole('group', { name: 'Question' })
    await viewer.getByRole('button', { name: 'Calculator' }).click()
    const calc = page.getByRole('dialog', { name: 'Calculator' })
    await expect(calc).toBeVisible()
    const cb = await box(card)
    const cc = await box(calc)
    const left = Math.max(cb.x, cc.x)
    const right = Math.min(cb.x + cb.width, cc.x + cc.width)
    const topEdge = Math.max(cb.y, cc.y)
    const bottom = Math.min(cb.y + cb.height, cc.y + cc.height)
    if (right > left && bottom > topEdge) {
      const top = await page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest('[data-quiz-tool]')
            ?.getAttribute('data-quiz-tool') ?? '',
        { x: (left + right) / 2, y: (topEdge + bottom) / 2 },
      )
      expect(top).toBe('calculator')
    }
    await page.keyboard.press('Escape')
    await expect(calc).toBeHidden()
    await expect(card).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expect(figure).toBeFocused()
  })

  test.describe('phone', () => {
    test.use({ isMobile: true, hasTouch: true })

    test('phone: card is hidden at first open, opens as a panel under the toolbar and closes with its X', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await startStudyQuiz(page, 10, '050')
      const viewer = await openViewer(page)
      const toggle = viewer.getByRole('button', { name: 'Question', exact: true })
      const card = viewer.getByRole('group', { name: 'Question' })
      await expect(toggle).toHaveAttribute('aria-pressed', 'false')
      await expect(card).toBeHidden()
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed', 'true')
      await expect(card).toBeVisible()
      const toolbar = await box(viewer.getByRole('toolbar', { name: 'Figure tools' }))
      const panel = await box(card)
      expect(panel.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height - 1)
      expect(panel.width).toBeGreaterThanOrEqual(388)
      await expect(card.getByRole('button', { name: /minimise|restore/i })).toHaveCount(0)
      await card
        .getByTestId(/^option-/)
        .first()
        .click()
      await card.getByTestId('submit-answer').click()
      await expect.poll(readServerAnsweredCount).toBe(1)
      await card.getByRole('button', { name: 'Close question card' }).click()
      await expect(card).toBeHidden()
      await expect(viewer).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    })
  })

  test('desktop: reload returns to the same question with the viewer closed and the card back at the default corner, not minimised', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    let viewer = await openViewer(page)
    let card = viewer.getByRole('group', { name: 'Question' })
    const header = card.getByText(/^Question \d+/).first()
    const hb = await box(header)
    await page.mouse.move(hb.x + 10, hb.y + 10)
    await page.mouse.down()
    await page.mouse.move(hb.x - 200, hb.y - 150, { steps: 6 })
    await page.mouse.up()
    await card.getByRole('button', { name: 'Minimise question' }).click()
    await expect(card.getByRole('button', { name: 'Restore question' })).toBeVisible()
    const urlBefore = page.url()

    await page.reload()
    await expect(page).toHaveURL(urlBefore)
    await expect(page.getByRole('button', { name: 'Open figure viewer' })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Figure viewer' })).toBeHidden()

    viewer = await openViewer(page)
    card = viewer.getByRole('group', { name: 'Question' })
    await expect(card.getByRole('button', { name: 'Minimise question' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Restore question' })).toHaveCount(0)
    const stageBox = await box(viewer.getByTestId('figure-stage'))
    const cb = await box(card)
    expect(Math.abs(cb.x + cb.width + 16 - (stageBox.x + stageBox.width))).toBeLessThanOrEqual(2)
    expect(Math.abs(cb.y + cb.height + 16 - (stageBox.y + stageBox.height))).toBeLessThanOrEqual(2)
  })
})
