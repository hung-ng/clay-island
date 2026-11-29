import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] },
})

test('can play from the opening title, unlock sound, and replay from Settings', async ({ page }) => {
  await page.addInitScript(() => {
    const recordStart = (kind: string): void => {
      const root = document.documentElement
      const starts = root.dataset.audioStarts
      root.dataset.audioStarts = starts ? `${starts},${kind}` : kind
    }
    const startBuffer = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      startBuffer.apply(this, args)
      recordStart(this.loop && this.buffer?.duration === 2 ? 'ambient-wind' : 'buffer')
    }
    const startOscillator = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (...args) {
      startOscillator.apply(this, args)
      recordStart('oscillator')
    }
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
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-audio-state', 'running')

  // The wordmark hides at 1.2 seconds. The growth cue plays at 1.45.
  // Count frame time with the same 100 ms clamp as the game loop.
  await expect(page.locator('#title-plaque')).toHaveAttribute('aria-hidden', 'true')
  await page.evaluate(() => new Promise<void>(resolve => {
    let previous = performance.now()
    let elapsed = 0
    const tick = (timestamp: number): void => {
      elapsed += Math.min(100, Math.max(0, timestamp - previous))
      previous = timestamp
      if (elapsed >= 500) resolve()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }))
  expect(await root.getAttribute('data-audio-starts')).toBeNull()

  await play.click()
  await expect(root).toHaveAttribute('data-audio-starts', /^ambient-wind,oscillator,oscillator(?:,|$)/)
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Replay intro' }).click()
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled()
})
