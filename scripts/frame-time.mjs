// npm run build -- --mode performance --sourcemap
// node scripts/frame-time.mjs output/performance/before
// CLAY_PROFILE=1 records a DevTools trace and CPU profile.
// CLAY_SESSION=1 measures the natural prologue, camera, dialogs, and a 12-villager fixture.
// CLAY_RESOLUTION=1 grows the viewport, then shrinks it to check recovery.
// CLAY_FIXED_RESOLUTION=1 locks the ceiling for a control run.
// CLAY_STRESS_WIDTH and CLAY_STRESS_HEIGHT override the 2560 × 1600 viewport.
// CLAY_STRESS_SECONDS extends the load before the final three-second sample.
// CLAY_CLOSE_VIEW=1 adds a close zoom sample for the tilt-shift pass.
// CLAY_SOAK_SECONDS=630 adds a sustained session with casts at different targets.
// CLAY_DIST can point to an already-built baseline. CLAY_GPU_SYNC=1 times GPU completion.
// CLAY_DPR=1 or CLAY_LOW_FX=1 can measure alternative rendering settings.
// CLAY_SWIFTSHADER=1 uses the Playwright shell and software WebGL.
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { preview } from 'vite'

const output = process.argv[2]
if (!output) throw new Error('Pass an output directory')
await mkdir(output, { recursive: true })
const software = process.env.CLAY_SWIFTSHADER === '1'
const deviceScaleFactor = Number(process.env.CLAY_DPR ?? 1.5)
const args = software
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--use-angle=metal', '--enable-gpu']
const profile = process.env.CLAY_PROFILE === '1'
const lowFx = process.env.CLAY_LOW_FX === '1'
const session = process.env.CLAY_SESSION === '1'
const resolution = process.env.CLAY_RESOLUTION === '1'
const fixedResolution = process.env.CLAY_FIXED_RESOLUTION === '1'
const stressViewport = {
  width: Number(process.env.CLAY_STRESS_WIDTH ?? 2560),
  height: Number(process.env.CLAY_STRESS_HEIGHT ?? 1600),
}
const stressSeconds = Number(process.env.CLAY_STRESS_SECONDS ?? 6.5)
const soakSeconds = Number(process.env.CLAY_SOAK_SECONDS ?? 0)
const viewport = session ? { width: 1440, height: 900 } : { width: 800, height: 540 }
const outDir = process.env.CLAY_DIST ?? 'dist'
const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ ...(software ? {} : { channel: 'chromium' }), args })
  const page = await browser.newPage({ viewport, deviceScaleFactor })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' || message.text().includes('switched to reduced rendering')) {
      errors.push(message.text())
    }
  })
  await page.addInitScript(() => localStorage.setItem('clayisland.autoRotate', 'false'))
  const client = await page.context().newCDPSession(page)
  const url = `http://127.0.0.1:${server.httpServer.address().port}`
  await client.send('Performance.enable')

  if (profile) {
    await client.send('Profiler.enable')
    await client.send('Profiler.start')
    await client.send('Tracing.start', {
      categories: 'devtools.timeline,v8,disabled-by-default-devtools.timeline.frame,blink.user_timing,gpu',
      transferMode: 'ReturnAsStream',
    })
  }

  const rows = {}
  const now = () => page.evaluate(() => performance.now())
  async function measure(name, start, end = Infinity) {
    const { frames, priorLinks } = await page.evaluate(([start, end]) => {
      const all = window.clayFrameProbe.frames
      const first = all.findIndex(frame => frame[0] >= start)
      if (first < 0) return { frames: [], priorLinks: 0 }
      return {
        frames: all.slice(first).filter(frame => frame[0] < end),
        priorLinks: all[first - 1]?.[8] ?? 0,
      }
    }, [start, Number.isFinite(end) ? end : Number.MAX_VALUE])
    const { metrics } = await client.send('Performance.getMetrics')
    const metricsByName = Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
    const last = frames.at(-1)
    const gpuFrames = frames.filter(frame => Number.isFinite(frame[11]))
    if (!last) throw new Error(`No frames for ${name}`)
    rows[name] = {
      frames: frames.length,
      ms: stats(frames, 1),
      drawMs: stats(frames, 2),
      simMs: stats(frames, 9),
      renderUpdateMs: stats(frames, 10),
      ...(gpuFrames.length > 0 && { gpuMs: stats(gpuFrames, 11) }),
      longFrames: frames.filter(frame => frame[1] > 33).length,
      ...(Number.isFinite(last[12]) && { pixelRatios: [...new Set(frames.map(frame => frame[12]))] }),
      ...(Number.isFinite(last[13]) && { shadowMapSizes: [...new Set(frames.map(frame => frame[13]))] }),
      calls: stats(frames, 3),
      triangles: stats(frames, 4),
      memory: {
        geometries: last[5], textures: last[6], programs: last[7],
        jsHeap: metricsByName.JSHeapUsedSize, listeners: metricsByName.JSEventListeners,
      },
      links: last[8] - priorLinks,
      world: await page.evaluate(() => window.claySessionProbe.snapshot()),
    }
    console.log(name, JSON.stringify(rows[name]))
  }

  const query = new URLSearchParams()
  if (lowFx) query.set('lowfx', '1')
  if (fixedResolution) query.set('fixed-resolution', '1')
  if (process.env.CLAY_GPU_SYNC === '1') query.set('gpu-sync', '1')
  await page.goto(`${url}/?${query}`)
  const play = page.getByRole('button', { name: 'Play now' })
  const photo = page.getByRole('button', { name: 'Take photo' })
  if (session) {
    await expect(play).toBeVisible()
  } else {
    await play.click()
  }
  await expect(photo).toBeEnabled({ timeout: 45000 })
  await page.waitForFunction(() => window.clayFrameProbe?.frames.length >= 5)
  console.log(await page.evaluate(() => ({
    renderer: window.clayFrameProbe.renderer, gpuTimer: window.clayFrameProbe.gpuTimer,
  })))

  async function sample(name, action, duration = 3000) {
    const start = await now()
    await action?.()
    const remaining = duration - ((await now()) - start)
    if (remaining > 0) await page.waitForTimeout(remaining)
    await measure(name, start)
  }

  let resolutionChanges
  if (resolution) {
    const ceiling = await page.evaluate(() => window.clayFrameProbe.frames[0][12])
    await sample('Small viewport')
    const loadStart = await now()
    await page.setViewportSize(stressViewport)
    await page.waitForTimeout(stressSeconds * 1000)
    const steady = await now()
    await page.waitForTimeout(3000)
    const lightStart = await now()
    await page.setViewportSize(viewport)
    if (!fixedResolution) {
      await page.waitForFunction(ratio => window.clayFrameProbe.frames.at(-1)?.[12] === ratio,
        ceiling, { timeout: 35000 })
    }
    const recovered = await now()
    await page.waitForTimeout(3000)
    resolutionChanges = await page.evaluate(start => {
      const frames = window.clayFrameProbe.frames.filter(frame => frame[0] >= start)
      return frames.filter((frame, i) => frame[12] !== frames[i - 1]?.[12] || frame[13] !== frames[i - 1]?.[13])
        .map(frame => ({ at: frame[0] - start, ratio: frame[12], shadowMapSize: frame[13] }))
    }, loadStart)
    console.log('Resolution changes', resolutionChanges)
    const firstChange = resolutionChanges[1]
    await measure('Large viewport before scaling', loadStart, firstChange ? loadStart + firstChange.at : steady)
    await measure('Large viewport steady', steady, lightStart)
    if (recovered - lightStart > 100) await measure('Recovery', lightStart, recovered)
    await measure('Small viewport recovered', recovered)
    await writeFile(`${output}/resolution.json`, JSON.stringify({
      fixedResolution, stressViewport, loadStart, lightStart, changes: resolutionChanges,
    }, null, 2))
    if (!fixedResolution && !resolutionChanges.some(change => change.ratio < ceiling)) {
      errors.push('The large viewport never caused a downshift. Increase CLAY_STRESS_WIDTH and CLAY_STRESS_HEIGHT.')
    }
  } else if (session) {
    await measure('Natural prologue', 0)
    await page.evaluate(() => window.claySessionProbe.populate())
    await expect.poll(() => page.evaluate(() => window.claySessionProbe.snapshot().villagers)).toBe(12)
    await page.waitForTimeout(1800)
    await sample('Full village, day activities')

    const { width, height } = viewport
    const cx = width / 2
    const cy = height * 0.42
    await sample('Orbit, zoom and pan', async () => {
      await page.mouse.move(cx, cy)
      await page.mouse.down()
      await page.mouse.move(cx + 180, cy + 70, { steps: 35 })
      await page.mouse.up()
      await page.mouse.wheel(0, -300)
      await page.waitForTimeout(400)
      await page.mouse.down({ button: 'right' })
      await page.mouse.move(cx + 230, cy + 20, { steps: 15 })
      await page.mouse.up({ button: 'right' })
      await page.mouse.wheel(0, 200)
    })
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
    if (process.env.CLAY_CLOSE_VIEW === '1') {
      await page.mouse.move(cx, cy)
      await page.mouse.wheel(0, -2200)
      await page.waitForTimeout(900)
      await sample('Close-up, full village')
      await page.mouse.wheel(0, 2200)
      await page.waitForTimeout(900)
    }
    await sample('Journal open', async () => {
      await page.getByRole('button', { name: /^Journal/ }).click()
      await expect(page.getByRole('dialog', { name: 'Journal' })).toBeVisible()
    })
    await page.keyboard.press('Escape')
    await sample('Settings open', async () => {
      await settings.click()
      await expect(dialog).toBeVisible()
    })
    await dialog.getByRole('button', { name: 'Reset camera' }).click()
    await settings.click()
    await sample('Day to night', async () => {
      await dialog.getByRole('radio', { name: 'Night', exact: true }).check()
      await page.keyboard.press('Escape')
    }, 3800)
    await sample('Night sky')
    await sample('Postcard capture and dialog', async () => {
      await photo.click()
      await expect(page.getByRole('dialog', { name: 'Your postcard' })).toBeVisible()
    })
    await page.keyboard.press('Escape')
    await settings.click()
    await dialog.getByRole('radio', { name: 'Auto', exact: true }).check()
    await page.keyboard.press('Escape')
  } else {
    const idle = await now()
    await page.waitForTimeout(3000)
    await measure('Idle', idle)
    for (const [key, name] of ['Meteor', 'Lightning', 'Rain', 'Wind', 'Nudge', 'Meteor again'].entries()) {
      const meteor = name.startsWith('Meteor')
      const button = page.getByRole('button', { name: meteor ? 'Meteor' : name })
      await expect(button).toBeEnabled({ timeout: 20000 })
      if (name === 'Nudge') {
        const box = await button.boundingBox()
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
      } else {
        await page.keyboard.press(meteor ? '1' : String(key + 1))
      }
      const start = await now()
      if (name === 'Nudge') {
        await page.mouse.move(400, 220, { steps: 12 })
        await page.mouse.up()
      } else {
        await page.keyboard.press('Enter')
      }
      await expect(button).toBeDisabled()
      if (meteor) {
        const impact = await page.waitForFunction(t =>
          window.clayFrameProbe.events.find(event => event.name === 'meteor:power:impact' && event.at >= t)?.at,
        start).then(result => result.jsonValue())
        if (key === 0) await page.screenshot({ path: `${output}/meteor-impact.png` })
        await page.waitForFunction(t => performance.now() >= t, impact + 2200)
        await measure(`${name} approach`, start, impact)
        await measure(`${name} impact`, impact, impact + 2200)
      } else {
        await page.waitForFunction(t => performance.now() >= t, start + 2500)
        await measure(name, start, start + 2500)
      }
    }
    await page.waitForTimeout(8000)
    const recovered = await now()
    await page.waitForTimeout(4000)
    await measure('Settled after casts', recovered)
  }

  if (profile) {
    const { profile } = await client.send('Profiler.stop')
    await writeFile(`${output}/game.cpuprofile`, JSON.stringify(profile))
    const complete = new Promise(resolve => client.once('Tracing.tracingComplete', resolve))
    await client.send('Tracing.end')
    const { stream } = await complete
    const chunks = []
    let chunk
    do {
      chunk = await client.send('IO.read', { handle: stream })
      chunks.push(chunk.data)
    } while (!chunk.eof)
    await client.send('IO.close', { handle: stream })
    await writeFile(`${output}/game.trace.json`, chunks.join(''))
  }

  if (soakSeconds > 0) {
    async function checkpoint(name) {
      await client.send('HeapProfiler.collectGarbage')
      await page.waitForTimeout(1000)
      await sample(name)
      await writeFile(`${output}/checkpoints.json`, JSON.stringify(rows, null, 2))
    }
    await checkpoint('Start of soak')
    const started = await now()
    const powers = ['Meteor', 'Lightning', 'Rain', 'Wind', 'Nudge']
    const aim = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']
    for (let wave = 0; await now() < started + soakSeconds * 1000; wave++) {
      const start = await now()
      for (const [i, name] of powers.entries()) {
        const button = page.getByRole('button', { name })
        await expect(button).toBeEnabled({ timeout: 30000 })
        await page.keyboard.press(String(i + 1))
        for (let j = 0; j < 1 + wave % 4; j++) await page.keyboard.press(aim[(wave + i) % aim.length])
        await page.keyboard.press('Enter')
        await expect(button).toBeDisabled()
        await page.waitForTimeout(1400)
      }
      const next = Math.min(start + 60000, started + soakSeconds * 1000)
      await page.waitForTimeout(Math.max(0, next - await now()))
      await measure(`Soak wave ${wave + 1}`, start)
      await checkpoint(`Soak checkpoint ${wave + 1}`)
    }
    await measure('Whole soak', started)
  }

  const probe = await page.evaluate(() => window.clayFrameProbe)
  await writeFile(`${output}/frames.json`, JSON.stringify({ ...probe, rows, args, viewport, deviceScaleFactor, lowFx, soakSeconds, resolutionChanges, errors }, null, 2))
  if (errors.length) throw new Error(errors.join('\n'))
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}

function stats(frames, column) {
  const values = frames.map(frame => frame[column]).sort((a, b) => a - b)
  return {
    avg: values.reduce((sum, value) => sum + value, 0) / values.length,
    p95: values[Math.ceil(values.length * 0.95) - 1],
    worst: values.at(-1),
  }
}
