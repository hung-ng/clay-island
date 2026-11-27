import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('opens, captions, saves and dismisses a postcard', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/?lowfx=1')
  await page.getByRole('button', { name: 'Play now' }).click()
  const photo = page.getByRole('button', { name: 'Take photo' })
  const postcard = page.getByRole('dialog', { name: 'Your postcard' })
  await expect(photo).toBeEnabled()
  await page.screenshot({ path: testInfo.outputPath('island.png') })

  for (const entry of ['tray', 'keyboard'] as const) {
    await test.step(`Open with ${entry === 'tray' ? 'Take photo' : 'P'} and save PNG`, async () => {
      if (entry === 'tray') await photo.click()
      else await page.keyboard.press('p')
      await expect(postcard.locator('.photo-preview-shot canvas')).toBeVisible()
      const caption = postcard.getByRole('textbox', { name: 'Caption' })
      await expect(caption).toBeFocused()
      await caption.fill('')
      await caption.pressSequentially('Day 123456')
      await expect(caption).toHaveValue('Day 123456')
      await expect(postcard.locator('.photo-preview-caption')).toHaveText('Day 123456')
      await page.screenshot({ path: testInfo.outputPath(`${entry}-postcard.png`) })
      await writeFile(testInfo.outputPath(`${entry}-postcard.aria.txt`), await postcard.ariaSnapshot())

      const pendingDownload = page.waitForEvent('download')
      await postcard.getByRole('button', { name: 'Save photo' }).click()
      const download = await pendingDownload
      expect(download.suggestedFilename()).toMatch(/^clay-island-day-.*\.png$/)
      const path = testInfo.outputPath(`${entry}-${download.suggestedFilename()}`)
      await download.saveAs(path)
      const png = await readFile(path)
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(png.readUInt32BE(16)).toBeGreaterThan(800)
      expect(png.readUInt32BE(20)).toBeGreaterThan(540)
      await expect(postcard).toBeHidden()
      await expect(photo).toBeFocused()
    })
  }

  for (const dismiss of ['Escape', 'Close photo preview', 'backdrop'] as const) {
    await test.step(`Dismiss with ${dismiss}`, async () => {
      await photo.click()
      await expect(postcard.getByRole('textbox', { name: 'Caption' })).toBeFocused()
      if (dismiss === 'Escape') await page.keyboard.press('Escape')
      else if (dismiss === 'backdrop') {
        await page.locator('.photo-preview-backdrop').click({ position: { x: 4, y: 4 } })
      } else await postcard.getByRole('button', { name: dismiss }).click()
      await expect(postcard).toBeHidden()
      await expect(photo).toBeFocused()
    })
  }
  expect(errors).toEqual([])
})
