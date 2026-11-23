import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function enterGame(page: Page): Promise<void> {
  await page.goto('/?lowfx=1')
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
}

test('can play from the opening title, unlock sound, and replay from Settings', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeAudioContext = window.AudioContext
    window.AudioContext = class extends NativeAudioContext {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        super(...args)
        const publishState = () => { document.documentElement.dataset.audioState = this.state }
        publishState()
        this.addEventListener('statechange', publishState)
      }
    }
  })
  await page.goto('/?lowfx=1')
  const play = page.getByRole('button', { name: 'Play now' })
  await expect(play).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Clay Island' })).toBeVisible()
  expect(await page.locator('html').getAttribute('data-audio-state')).toBeNull()
  await play.click()
  await expect(page.locator('html')).toHaveAttribute('data-audio-state', 'running')
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Replay intro' }).click()
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
})

test.describe('gameplay dialogs', () => {
  test.beforeEach(async ({ page }) => {
    await enterGame(page)
  })

  test('opening the Journal cancels targeting before the next keypress', async ({ page }) => {
    const target = page.locator('.target-readout')
    const meteor = page.locator('[data-power="meteor"]')
    await page.keyboard.press('1')
    await expect(target).toHaveClass(/active/)
    await page.getByRole('button', { name: /^Journal/ }).click()
    const journal = page.getByRole('dialog', { name: 'Journal' })
    await expect(journal).toBeVisible()
    await expect(target).not.toHaveClass(/active/)
    await page.keyboard.press('Escape')
    await expect(journal).toBeHidden()
    await expect(meteor).toBeEnabled()
  })

  test('the postcard accepts digits and exports a PNG', async ({ page }) => {
    await page.getByRole('button', { name: 'Take photo' }).click()
    const caption = page.getByRole('textbox', { name: 'Caption' })
    await caption.fill('')
    await caption.pressSequentially('Day 123456')
    await expect(caption).toHaveValue('Day 123456')
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Save photo' }).click()
    const download = await downloadPromise
    expect(await download.failure()).toBeNull()
    expect(download.suggestedFilename()).toMatch(/^clay-island-day-.*\.png$/)
  })
})

test('recovers the same game after WebGL context loss', async ({ page }) => {
  await enterGame(page)
  const canvas = page.locator('#app canvas')
  const photo = page.getByRole('button', { name: 'Take photo' })

  await canvas.evaluate(element => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('Missing game canvas')
    const extension = element.getContext('webgl2')?.getExtension('WEBGL_lose_context')
    if (!extension) throw new Error('Missing context loss extension')
    window.addEventListener('test-restore-webgl', () => extension.restoreContext(), { once: true })
    extension.loseContext()
  })
  await expect(page.getByRole('status').filter({ hasText: 'graphics were interrupted' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reload island' })).toBeVisible()
  await expect(page.locator('#photo-btn')).toBeDisabled()

  await page.evaluate(() => window.dispatchEvent(new Event('test-restore-webgl')))
  await expect(photo).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Reload island' })).toBeHidden()
  await page.keyboard.press('1')
  await expect(page.locator('.target-readout')).toHaveClass(/active/)
})

test('waits for the postcard to close before starting a queued celebration', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('clayisland.moments', JSON.stringify([
    'fishing-hole', 'flash-fry', 'ghost-story', 'drained', 'new-pond', 'gone-fishing',
    'wildfire', 'firefighter', 'homewrecker', 'they-rebuild', 'respects-paid', 'village-grows',
    'close-call', 'fed',
  ])))
  await enterGame(page)
  await page.keyboard.press('3')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Take photo' }).click()
  const postcard = page.getByRole('dialog', { name: 'Your postcard' })
  await expect(postcard).toBeVisible()
  const celebrate = page.locator('#journal-dialog button').filter({ hasText: /Celebrat/ }).last()
  await expect(celebrate).toHaveText('Celebration waiting…')
  await expect(page.locator('[data-power="rain"]')).toHaveJSProperty('disabled', false, { timeout: 15000 })
  await expect(celebrate).toHaveText('Celebration waiting…')

  await page.getByRole('button', { name: 'Close photo preview' }).click()
  await expect(celebrate).toHaveText('Celebrating…', { timeout: 15000 })
})
