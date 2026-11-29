// npm run build -- --mode performance --sourcemap
// node scripts/frame-time.mjs output/performance/before
// CLAY_PROFILE=1 records a DevTools trace and CPU profile.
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
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ ...(software ? {} : { channel: 'chromium' }), args })
  const page = await browser.newPage({ viewport: { width: 800, height: 540 }, deviceScaleFactor })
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
  await page.goto(lowFx ? `${url}/?lowfx=1` : url)
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page.getByRole('button', { name: 'Take photo' })).toBeEnabled({ timeout: 30000 })
  await page.waitForFunction(() => window.clayFrameProbe?.frames.length >= 5)
  console.log(await page.evaluate(() => window.clayFrameProbe.renderer))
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
    const frames = await page.evaluate(([start, end]) =>
      window.clayFrameProbe.frames.filter(frame => frame[0] >= start && frame[0] < end),
    [start, Number.isFinite(end) ? end : Number.MAX_VALUE])
    const { metrics } = await client.send('Performance.getMetrics')
    const metricsByName = Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
    const [first, last] = [frames[0], frames.at(-1)]
    if (!last) throw new Error(`No frames for ${name}`)
    rows[name] = {
      frames: frames.length,
      ms: stats(frames, 1),
      drawMs: stats(frames, 2),
      longFrames: frames.filter(frame => frame[1] > 33).length,
      calls: stats(frames, 3),
      triangles: stats(frames, 4),
      memory: {
        geometries: last[5], textures: last[6], programs: last[7],
        jsHeap: metricsByName.JSHeapUsedSize, listeners: metricsByName.JSEventListeners,
      },
      links: last[8] - first[8],
    }
    console.log(name, JSON.stringify(rows[name]))
  }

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

  const probe = await page.evaluate(() => window.clayFrameProbe)
  await writeFile(`${output}/frames.json`, JSON.stringify({ ...probe, rows, args, deviceScaleFactor, lowFx, errors }, null, 2))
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
