import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'

// The main path of the site: drop a video, cut a part out, export, get a shorter video back.
const sample = fileURLToPath(new URL('./fixtures/sample.webm', import.meta.url)) // 4 s, VP9 + Opus

test('drop a video, cut a part out and export it', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')
  await expect(page.locator('h1')).toContainText('the most effortless video editor')

  await page.locator('input[type="file"]').first().setInputFiles(sample)
  const exportButton = page.locator('.export-main')
  await expect(exportButton).toBeEnabled({ timeout: 30_000 })
  // The switch from the home page to the editor is a cross-fade (View Transitions): the page ignores the
  // pointer until it ends.
  await page.waitForTimeout(1000)

  // Drag across the second quarter of the timeline to select that passage, then delete it.
  const timeline = page.getByLabel(/^Timeline\./)
  const box = (await timeline.boundingBox())!
  const y = box.y + box.height * 0.6
  await page.mouse.move(box.x + box.width * 0.25, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 10 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: 'Delete' })).toBeEnabled()
  await page.keyboard.press('Delete')

  const download = page.waitForEvent('download', { timeout: 60_000 })
  await exportButton.click()
  const file = await (await download).path()

  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(await readFile(file)) })
  const duration = await input.computeDuration()
  expect(duration).toBeGreaterThan(1)
  expect(duration).toBeLessThan(3.7)
  expect(await input.getPrimaryVideoTrack()).not.toBeNull()

  // A file that is missing on purpose in some builds (the headline font, see scripts/fetch-fonts.mjs) is not a failure.
  expect(errors.filter((e) => !e.includes('404'))).toEqual([])
})

test('the keyboard reaches the drop zone first', async ({ page }) => {
  await page.goto('/')
  await page.keyboard.press('Tab')
  await expect(page.locator('.skip-link')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#drop')).toBeFocused()
})

test('an unknown address is a real 404', async ({ request }) => {
  expect((await request.get('/no-such-page')).status()).toBe(404)
})
