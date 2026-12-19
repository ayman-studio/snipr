import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, type Page, test } from '@playwright/test'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'

// A sound edited alone: drop an MP3 or a WAV (no video), cut a part out, export, get a shorter sound back.
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

/** Opens a sound, removes the second quarter of it, and returns the page's errors and the cuts it saved. */
async function cutAQuarterOut(page: Page, file: string) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto('/')
  await page.locator('input[type="file"]').first().setInputFiles(file)
  await expect(page.locator('.export-main')).toBeEnabled({ timeout: 30_000 })
  // The switch from the home page to the editor is a cross-fade: the page ignores the pointer until it ends.
  await page.waitForTimeout(1000)

  // The waveform is the timeline: drag across its second quarter, then delete.
  const timeline = page.getByLabel(/^Timeline\./)
  const box = (await timeline.boundingBox())!
  const y = box.y + box.height * 0.6
  await page.mouse.move(box.x + box.width * 0.25, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 10 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: 'Delete' })).toBeEnabled()
  await page.keyboard.press('Delete')

  const clips = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('snipr:edit:'))!
    return (JSON.parse(localStorage.getItem(key)!) as { clips: [number, number][] }).clips
  })
  return { errors, clips }
}

async function exported(page: Page) {
  const download = page.waitForEvent('download', { timeout: 60_000 })
  await page.locator('.export-main').click()
  const got = await download
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(await readFile(await got.path())) })
  const audio = (await input.getPrimaryAudioTrack())!
  return { name: got.suggestedFilename(), input, audio }
}

// A file that is missing on purpose in some builds (the headline font, see scripts/fetch-fonts.mjs) is not a failure.
const real = (errors: string[]) => errors.filter((e) => !e.includes('404'))

test('drop an MP3, cut a part out and export an MP3', async ({ page }) => {
  const { errors } = await cutAQuarterOut(page, fixture('sample.mp3')) // 4 s
  // No picture: no subtitles to burn, and the export says how the sound is cut.
  await expect(page.getByRole('button', { name: 'Subtitles' })).toHaveCount(0)
  await expect(page.locator('.export-main')).toContainText('exact')

  // The default: cut to the sample and encoded again as an MP3 (the encoder is fetched on the way).
  const { name, input, audio } = await exported(page)
  expect(name).toMatch(/\.mp3$/)
  expect(await input.getPrimaryVideoTrack()).toBeNull()
  expect(await audio.getCodec()).toBe('mp3')
  const duration = await input.computeDuration()
  expect(duration).toBeGreaterThan(2.7)
  expect(duration).toBeLessThan(3.4)

  // The other way: the packets copied as they are.
  await page.locator('.export-more').click()
  await page.getByText('Fast, lossless').click()
  const copy = await exported(page)
  expect(await copy.audio.getCodec()).toBe('mp3')
  expect(Math.abs((await copy.input.computeDuration()) - duration)).toBeLessThan(0.1)

  expect(real(errors)).toEqual([])
})

test('a WAV is cut to the exact sample', async ({ page }) => {
  const { errors, clips } = await cutAQuarterOut(page, fixture('sample.wav')) // 3 s, 16 kHz
  await expect(page.locator('.export-main')).toContainText('lossless')

  const { name, input, audio } = await exported(page)
  expect(name).toMatch(/\.wav$/)
  const rate = await audio.getSampleRate()
  const kept = clips.reduce((sum, [start, end]) => sum + Math.round(end * rate) - Math.round(start * rate), 0)
  expect(kept).toBeLessThan(3 * rate * 0.8)
  expect(Math.round((await input.computeDuration()) * rate)).toBe(kept)

  expect(real(errors)).toEqual([])
})
