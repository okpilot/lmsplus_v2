import { expect, type Page, test } from '@playwright/test'

// Read-only spec: creates and mutates no rows, so no cleanup is required.
// Headless Chromium hides scroll bars by default. A hidden scroll bar takes no room, so this spec
// keeps them shown.
test.use({
  storageState: { cookies: [], origins: [] },
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
})

const headingLeft = async (page: Page) => {
  const box = await page.getByRole('heading', { name: 'LMS Plus' }).boundingBox()
  if (!box) throw new Error('heading has no box')
  return box.x
}

const scrollState = (page: Page) =>
  page.evaluate(() => ({
    scrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight,
    barWidth: window.innerWidth - document.documentElement.clientWidth,
  }))

test('keeps the page in place when a scroll bar appears', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto('/')
  await expect(page).toHaveURL(/\/$/)
  expect((await scrollState(page)).scrolls).toBe(false)
  const withoutBar = await headingLeft(page)

  await page.setViewportSize({ width: 1280, height: 200 })
  await expect.poll(async () => (await scrollState(page)).scrolls).toBe(true)
  expect((await scrollState(page)).barWidth).toBeGreaterThan(0)

  expect(await headingLeft(page)).toBe(withoutBar)
})
