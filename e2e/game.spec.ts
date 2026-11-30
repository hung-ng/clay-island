import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function enterGame(page: Page): Promise<void> {
  await page.goto('/?lowfx=1')
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
}

test('refreshes the sky when Settings changes the time of day', async ({ page }) => {
  await page.addInitScript(() => {
    const fillRect = CanvasRenderingContext2D.prototype.fillRect
    let redraws = 0
    CanvasRenderingContext2D.prototype.fillRect = function (x, y, width, height) {
      fillRect.call(this, x, y, width, height)
      if (this.canvas.width === 2 && this.canvas.height === 256) {
        document.documentElement.dataset.skyRedraws = String(++redraws)
        document.documentElement.dataset.skyRed = String(this.getImageData(0, 0, 1, 1).data[0])
      }
    }
  })
  await enterGame(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const root = page.locator('html')
  const skyRed = async () => Number(await root.getAttribute('data-sky-red'))

  for (const mode of ['Night', 'Day', 'Auto']) {
    const before = Number(await root.getAttribute('data-sky-redraws'))
    const radio = settings.getByRole('radio', { name: mode, exact: true })
    await radio.check()
    await expect(radio).toBeChecked()
    await expect.poll(async () => Number(await root.getAttribute('data-sky-redraws'))).toBeGreaterThan(before)
    if (mode === 'Night') await expect.poll(skyRed).toBeLessThan(40)
    if (mode === 'Day') await expect.poll(skyRed).toBeGreaterThan(140)
  }
})

for (const layout of ['desktop', 'phone'] as const) {
  test.describe(`${layout} Moment toast`, () => {
    const phone = layout === 'phone'
    test.use({
      viewport: phone ? { width: 390, height: 844 } : { width: 800, height: 540 },
      isMobile: phone,
      hasTouch: phone,
    })

    test('stays centered and clears Settings and the Journal', async ({ page }) => {
      await enterGame(page)
      await page.keyboard.press('2')
      await page.keyboard.press('Enter')
      const toast = page.locator('.moment-toast.show')
      await expect(toast).toContainText('Flash Fry')
      const box = (await toast.boundingBox())!
      const settings = page.getByRole('button', { name: 'Settings' })
      expect(box.x + box.width / 2).toBeCloseTo(page.viewportSize()!.width / 2)
      if (phone) {
        const tray = (await page.getByRole('toolbar', { name: 'Island controls' }).boundingBox())!
        expect(box.y).toBeGreaterThan(page.viewportSize()!.height / 2)
        expect(box.y + box.height).toBeLessThan(tray.y)
      } else {
        const hud = (await settings.boundingBox())!
        expect(box.y).toBeGreaterThan(hud.y + hud.height)
      }

      await settings.click()
      await expect(toast).toHaveCSS('visibility', 'hidden')
      await page.keyboard.press('Escape')
      await expect(toast).toBeVisible()
      await page.getByRole('button', { name: /^Journal/ }).click()
      await expect(toast).toHaveCSS('visibility', 'hidden')
    })

    test('clears during a Meteor strike and returns after impact', async ({ page }) => {
      await enterGame(page)
      await page.keyboard.press('2')
      await page.keyboard.press('Enter')
      const toast = page.locator('.moment-toast.show')
      await expect(toast).toContainText('Flash Fry')
      await page.keyboard.press('1')
      await page.keyboard.press('Enter')
      await expect(toast).toHaveCSS('visibility', 'hidden')
      await expect(toast).toBeVisible()
    })
  })
}

test('teaches keyboard casting until the first Meteor cast and remembers it on reload', async ({ page }) => {
  await enterGame(page)
  const status = page.locator('.target-readout')
  const target = status.locator('.target-name')
  const instruction = status.locator('.target-instruction')
  await expect(status).toHaveAttribute('aria-live', 'polite')
  await expect(instruction).toHaveText('Drag a power onto the island')

  await page.keyboard.press('1')
  await expect(target).toHaveText('over the campfire')
  await expect(target).toHaveCSS('position', 'fixed')
  await expect(instruction).toHaveText('Arrows to aim · Enter to cast')
  await page.keyboard.press('Escape')
  await expect(instruction).toHaveText('Drag a power onto the island')

  await page.keyboard.press('1')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Meteor' })).toBeDisabled()
  await expect(instruction).toBeEmpty()

  await enterGame(page)
  await expect(instruction).toBeEmpty()
  await page.keyboard.press('1')
  await expect(target).toHaveText('over the campfire')
})

test('casts Wind with motion enabled and re-enables it after the gust', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await enterGame(page)
  const wind = page.getByRole('button', { name: 'Wind' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await page.keyboard.press('4')
  await expect(page.locator('.target-name')).toHaveText('over the campfire')
  await page.keyboard.press('Enter')
  await expect(wind).toBeDisabled()
  await expect(wind).toBeEnabled({ timeout: 12000 })
  expect(errors).toEqual([])
})

test('casts a drag onto the island and cancels a drag back to the tray', async ({ page }) => {
  await enterGame(page)
  const nudge = page.getByRole('button', { name: 'Nudge' })
  const box = (await nudge.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const status = page.locator('.target-readout')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(400, 220)
  const name = status.locator('.target-name')
  await expect(name).toHaveText(/^over /)
  await expect.poll(() => name.evaluate(element => {
    const box = element.getBoundingClientRect()
    return Math.hypot(box.x + box.width / 2 - 400, box.y + box.height / 2 - 220)
  })).toBeLessThan(65)
  await page.mouse.move(x, y)
  await expect(name).toHaveText('Release to cancel')
  await expect(name).not.toHaveCSS('position', 'fixed')
  await page.mouse.up()
  await expect(nudge).toBeEnabled()

  await page.mouse.down()
  await page.mouse.move(400, 220)
  await page.mouse.up()
  await expect(nudge).toBeDisabled()
  await expect(status.locator('.target-instruction')).toBeEmpty()
})

test.describe('touch casting', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('arms a tapped power and casts on the next island tap', async ({ page }) => {
    await enterGame(page)
    const nudge = page.getByRole('button', { name: 'Nudge' })
    const instruction = page.locator('.target-instruction')
    const labels = page.getByRole('group', { name: 'Powers' }).locator('.power-label')
    await expect(labels).toHaveCount(5)
    expect(await labels.evaluateAll(elements => elements.every(label => {
      const range = document.createRange()
      range.selectNodeContents(label)
      const text = range.getBoundingClientRect()
      const shell = label.closest('.power-shell')!.getBoundingClientRect()
      return getComputedStyle(label).fontSize === '11px'
        && text.left > shell.left && text.right < shell.right
    }))).toBe(true)
    await nudge.tap()
    await expect(instruction).toHaveText('Tap the island to cast')
    await expect(nudge).toBeEnabled()
    await page.touchscreen.tap(195, 390)
    await expect(nudge).toBeDisabled()
    await expect(instruction).toBeEmpty()
  })

  test('cancels an island drag after tapping a power and still casts a drag from the tray', async ({ page }) => {
    await enterGame(page)
    const nudge = page.getByRole('button', { name: 'Nudge' })
    const instruction = page.locator('.target-instruction')
    const input = await page.context().newCDPSession(page)
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
      await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }

    await nudge.tap()
    await expect(instruction).toHaveText('Tap the island to cast')
    await drag({ x: 195, y: 390 }, { x: 257, y: 390 })
    await expect(nudge).toBeEnabled()
    await expect(instruction).toHaveText('Drag a power onto the island')

    const box = (await nudge.boundingBox())!
    await drag({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: 195, y: 390 })
    await expect(nudge).toBeDisabled()
  })

  test('keeps a tapped Journal clue until another print is chosen', async ({ page }) => {
    await enterGame(page)
    await page.getByRole('button', { name: /^Journal/ }).tap()
    const clue = page.locator('.journal-hint')
    await expect(clue).toHaveText('Bare earth perks up after a shower.')

    const first = page.locator('[data-moment="windfall"]')
    await first.tap()
    await expect(first).toHaveAttribute('aria-selected', 'true')
    const firstClue = "Ripe fruit doesn't hold on so well in a gust."
    await expect(clue).toHaveText(firstClue)
    const heading = (await page.getByRole('heading', { name: 'Journal' }).boundingBox())!
    await page.touchscreen.tap(heading.x + heading.width / 2, heading.y + heading.height / 2)
    await expect(clue).toHaveText(firstClue)

    const second = page.locator('[data-moment="flash-fry"]')
    await second.tap()
    await expect(first).toHaveAttribute('aria-selected', 'false')
    await expect(second).toHaveAttribute('aria-selected', 'true')
    await expect(clue).toHaveText('The campfire likes sparks and strong breezes.')
  })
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
    const trigger = page.getByRole('button', { name: /^Journal/ })
    await trigger.click()
    const journal = page.getByRole('dialog', { name: 'Journal' })
    await expect(journal).toBeVisible()
    await expect(target).not.toHaveClass(/active/)
    await page.keyboard.press('Escape')
    await expect(journal).toBeHidden()
    await expect(trigger).toBeFocused()
    await expect(meteor).toBeEnabled()
  })

  test('browses Journal clues and reads a discovery after reload', async ({ page }) => {
    const trigger = page.getByRole('button', { name: /^Journal/ })
    const journal = page.getByRole('dialog', { name: 'Journal' })
    const close = journal.getByRole('button', { name: 'Close journal' })
    const clue = journal.locator('.journal-hint')
    const bloom = journal.locator('[data-moment="first-bloom"]')
    const flash = journal.locator('[data-moment="flash-fry"]')

    await trigger.click()
    await expect(close).toBeFocused()
    await expect(journal.getByRole('gridcell')).toHaveCount(15)
    await flash.hover()
    await expect(clue).toHaveText('The campfire likes sparks and strong breezes.')
    await close.hover()
    await expect(clue).toHaveText('Bare earth perks up after a shower.')
    await page.keyboard.press('Tab')
    await expect(bloom).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(journal.locator('[data-moment="new-pond"]')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowDown')
    await expect(flash).toBeFocused()
    await expect(flash).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()

    await page.keyboard.press('2')
    await expect(page.locator('.target-name')).toHaveText('over the campfire')
    await page.keyboard.press('Enter')
    await expect(page.locator('.moment-toast.show')).toContainText('Flash Fry')

    const expectDiscovery = async (): Promise<void> => {
      await trigger.click()
      await expect(journal.getByText('1 of 15 moments')).toBeVisible()
      await expect(journal.getByRole('gridcell', { name: 'Flash Fry', exact: true })).toHaveAttribute('aria-selected', 'true')
      await expect(clue).toHaveText('The campfire roared a little higher.')
      await expect(journal.getByText('Pick an empty print for a clue.', { exact: true })).toHaveCount(0)
    }
    await expectDiscovery()
    await enterGame(page)
    await expectDiscovery()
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

async function removeFloatSupportOnRestore(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const context = WebGL2RenderingContext.prototype
    context.getExtension = new Proxy(context.getExtension, {
      apply(getExtension, receiver, [name]) {
        const floatColor = name === 'EXT_color_buffer_float' || name === 'EXT_color_buffer_half_float'
        if (floatColor && sessionStorage.getItem('test.noFloatColor')) return null
        return Reflect.apply(getExtension, receiver, [name])
      },
    })
  })
}

async function restoreAfterRemovingFloatSupport(page: Page): Promise<void> {
  await page.locator('#app canvas').evaluate(element => {
    const gl = (element as HTMLCanvasElement).getContext('webgl2')!
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Expected float support before context loss')
    const extension = gl.getExtension('WEBGL_lose_context')!
    window.addEventListener('test-restore-without-float', () => {
      sessionStorage.setItem('test.noFloatColor', 'true')
      extension.restoreContext()
    }, { once: true })
    extension.loseContext()
  })
  await expect(page.locator('#splash-message')).toContainText('graphics were interrupted')
  await expect(page.locator('#photo-btn')).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event('test-restore-without-float')))
}

test('asks for a reload when Enhanced loses float support, then boots Reduced', async ({ page }) => {
  test.setTimeout(90000)
  const framebufferErrors: string[] = []
  page.on('console', message => {
    if (message.text().includes('INVALID_FRAMEBUFFER_OPERATION')) framebufferErrors.push(message.text())
  })
  await removeFloatSupportOnRestore(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
  await page.evaluate(() => localStorage.setItem('clayisland.visualQuality', 'enhanced'))

  await restoreAfterRemovingFloatSupport(page)
  await expect(page.locator('#splash-message')).toContainText('couldn’t start its graphics')
  await expect(page.locator('#photo-btn')).toBeDisabled()
  await page.getByRole('button', { name: 'Reload island' }).click()
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
  await page.getByRole('button', { name: 'Settings' }).click()
  const reduced = page.getByRole('radio', { name: 'Reduced (required)' })
  await expect(reduced).toBeChecked()
  await expect(reduced).toBeDisabled()
  expect(await page.evaluate(() => localStorage.getItem('clayisland.visualQuality'))).toBe('enhanced')
  expect(framebufferErrors).toEqual([])
})

test('recovers Reduced after losing float support', async ({ page }) => {
  await removeFloatSupportOnRestore(page)
  await enterGame(page)
  await restoreAfterRemovingFloatSupport(page)
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Reload island' })).toBeHidden()
  await page.keyboard.press('1')
  await expect(page.locator('.target-readout')).toHaveClass(/active/)
})

test('waits for the postcard to close before starting a queued celebration', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('clayisland.moments', JSON.stringify([
    'windfall', 'flash-fry', 'ghost-story', 'drained', 'new-pond', 'gone-fishing',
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
