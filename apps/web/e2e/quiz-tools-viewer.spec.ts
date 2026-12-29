/**
 * E2E — Figure viewer in the quiz runner (quiz tools PR 5).
 *
 * Auth: the shared student (user.json). Sessions reset via resetStudentQuizSessions (soft-delete).
 * beforeAll gives the marker SVG only to subject-050 questions without a figure; existing figures
 * are kept. afterAll nulls the marker rows only.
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

function reachFigureQuestion(page: Page) {
  return page.getByRole('button', { name: 'Open figure viewer' })
}

test.describe('Quiz figure viewer', () => {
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

  test('desktop: opens, zooms, fits, hosts the calculator, closes in two Escapes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const figure = reachFigureQuestion(page)
    const historyBefore = await page.evaluate(() => history.length)
    await figure.click()

    const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
    await expect(viewer).toBeVisible()
    expect(await page.evaluate(() => history.length)).toBe(historyBefore)
    const popup = await viewer.evaluate((el) => {
      const cs = getComputedStyle(el)
      return { transform: cs.transform, translate: cs.translate }
    })
    expect(popup.transform).toBe('none')
    expect(popup.translate).toBe('none')

    const stage = viewer.getByTestId('figure-stage')
    await expect(stage).toHaveAttribute('data-zoom', '1')
    await expect(viewer.getByRole('button', { name: 'Fit to screen' })).toContainText('Fit')
    const box = await stage.boundingBox()
    if (!box) throw new Error('stage not measurable')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -300)
    await expect.poll(async () => Number(await stage.getAttribute('data-zoom'))).toBeGreaterThan(1)
    await viewer.getByRole('button', { name: 'Fit to screen' }).click()
    await expect(stage).toHaveAttribute('data-zoom', '1')
    await page.keyboard.press('+')
    await expect(stage).toHaveAttribute('data-zoom', '1.25')
    await page.keyboard.press('0')
    await expect(stage).toHaveAttribute('data-zoom', '1')

    const toggle = viewer.getByRole('button', { name: 'Calculator' })
    await toggle.click()
    const calc = page.getByRole('dialog', { name: 'Calculator' })
    await expect(calc).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await calc.getByRole('button', { name: '2', exact: true }).click()
    await calc.getByRole('button', { name: '+', exact: true }).click()
    await calc.getByRole('button', { name: '3', exact: true }).click()
    await calc.getByRole('button', { name: '=', exact: true }).click()
    await expect(calc).toContainText('5')

    const bar = calc.getByRole('heading', { name: 'Calculator' })
    const barBox = await bar.boundingBox()
    if (!barBox) throw new Error('calculator bar not measurable')
    await page.mouse.move(barBox.x + 10, barBox.y + 10)
    await page.mouse.down()
    await page.mouse.move(barBox.x - 80, barBox.y + 60, { steps: 5 })
    await page.mouse.up()
    const moved = await calc.boundingBox()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByText(/Question 1 of/)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(calc).toBeHidden()
    await expect(viewer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expect(figure).toBeFocused()

    await figure.click()
    await toggle.click()
    expect(await page.getByRole('dialog', { name: 'Calculator' }).boundingBox()).toEqual(moved)
  })

  test('desktop: closing the calculator after the viewer returns focus to the header Calculator button', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const figureButton = reachFigureQuestion(page)
    await figureButton.click()
    const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
    await viewer.getByRole('button', { name: 'Calculator' }).click()
    const calc = page.getByRole('dialog', { name: 'Calculator' })
    await expect(calc).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(calc).toBeHidden()
    await viewer.getByRole('button', { name: 'Calculator' }).click()
    await expect(calc).toBeVisible()
    await viewer
      .getByRole('toolbar', { name: 'Figure tools' })
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await expect(viewer).toBeHidden()
    await expect(calc).toBeVisible()
    await expect(figureButton).toBeFocused()
    await calc.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.getByTestId('toolbox-calculator')).toBeFocused()
  })

  test('desktop: Escape in the calculator opened from the header leaves focus on the viewer Calculator button', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    await page.getByTestId('toolbox-calculator').click()
    const calc = page.getByRole('dialog', { name: 'Calculator' })
    await expect(calc).toBeVisible()
    await reachFigureQuestion(page).click()
    const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
    await expect(viewer).toBeVisible()
    await expect.poll(() => calc.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(calc).toBeHidden()
    await expect(viewer).toBeVisible()
    await expect(viewer.getByTestId('viewer-calculator')).toBeFocused()
  })

  test('desktop: Enter on a focused control activates it; arrows then Enter after Next still answers', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const figure = reachFigureQuestion(page)
    await page.keyboard.press('ArrowDown')
    await figure.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Figure viewer' })).toBeVisible()
    expect(await readServerAnsweredCount()).toBe(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Figure viewer' })).toBeHidden()

    await page.getByRole('button', { name: 'Next ›' }).click()
    const label =
      (await page
        .getByText(/Question \d+ of/)
        .first()
        .textContent()) ?? ''
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(readServerAnsweredCount).toBe(1)
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  })

  test('desktop: reload mid-viewer returns to the same question with the viewer closed and reopens at fit zoom', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await startStudyQuiz(page, 10, '050')
    const figure = reachFigureQuestion(page)
    await figure.click()
    const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
    await expect(viewer).toBeVisible()
    await viewer.getByRole('button', { name: 'Zoom in' }).click()
    await expect(viewer.getByTestId('figure-stage')).toHaveAttribute('data-zoom', '1.25')
    const urlBefore = page.url()

    await page.reload()
    await expect(reachFigureQuestion(page)).toBeVisible()
    await expect(page).toHaveURL(urlBefore)
    await expect(page.getByRole('dialog', { name: 'Figure viewer' })).toBeHidden()

    await reachFigureQuestion(page).click()
    await expect(
      page.getByRole('dialog', { name: 'Figure viewer' }).getByTestId('figure-stage'),
    ).toHaveAttribute('data-zoom', '1')
  })

  test.describe('phone', () => {
    test.use({ isMobile: true, hasTouch: true })

    test('phone: viewer and calculator fill the screen and the + button zooms', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await startStudyQuiz(page, 10, '050')
      const figure = reachFigureQuestion(page)
      await figure.tap()
      const viewer = page.getByRole('dialog', { name: 'Figure viewer' })
      await expect(viewer).toBeVisible()
      expect(await viewer.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 })
      await expect(viewer.getByText('Fit', { exact: true })).toBeHidden()
      await viewer.getByRole('button', { name: 'Zoom in' }).tap()
      await expect(viewer.getByTestId('figure-stage')).toHaveAttribute('data-zoom', '1.25')
      await viewer.getByRole('button', { name: 'Calculator' }).tap()
      const calc = page.getByRole('dialog', { name: 'Calculator' })
      expect(await calc.boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 })
      await expect(calc.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
    })
  })
})
