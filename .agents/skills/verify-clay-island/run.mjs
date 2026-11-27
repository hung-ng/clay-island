#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { preview } from 'vite'
import project from '../../../playwright.config.ts'

const [command, ...args] = process.argv.slice(2)
if ((command === 'doctor' && args.length) || (command === 'test' && !args.length)
  || !['doctor', 'test'].includes(command)) {
  console.error('Usage: run.mjs doctor | run.mjs test <Playwright spec or filter> [options]')
  process.exit(2)
}

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)))

async function run(executable, args, env = process.env) {
  const child = spawn(executable, args, { stdio: 'inherit', env })
  const interrupt = () => child.kill('SIGINT')
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    const [code, signal] = await once(child, 'exit')
    if (code !== 0) throw new Error(`${executable} ${args.join(' ')} exited with ${signal ?? code}`)
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

async function doctor(baseURL, outDir) {
  const { launchOptions, reducedMotion, viewport } = project.use
  const browser = await chromium.launch(launchOptions)
  try {
    const page = await browser.newPage({ reducedMotion, viewport })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const response = await page.goto(`${baseURL}/?lowfx=1`)
    assert.equal(response?.status(), 200)
    assert.equal(await response.text(), await readFile(join(outDir, 'index.html'), 'utf8'))
    await expect(page).toHaveTitle('Clay Island — Mischief in Clay')
    await expect(page.locator('#app canvas')).toBeVisible()
    await page.getByRole('button', { name: 'Play now' }).click({ trial: true })
    assert.deepEqual(errors, [])
    return `Doctor passed at ${baseURL} using Chromium ${browser.version()}. Play now is actionable.`
  } finally {
    await browser.close()
  }
}

const evidenceRoot = join(process.cwd(), 'output', 'playwright')
await mkdir(evidenceRoot, { recursive: true })
const evidence = await mkdtemp(join(evidenceRoot, 'clay-island-'))
const receipt = join(evidence, 'run.txt')
const outDir = join(evidence, 'dist')
const note = async message => {
  console.log(message)
  await appendFile(receipt, `${message}\n`)
}

let server
try {
  await note(`Evidence: ${evidence}`)
  const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim()
  await note(`Source: ${git(['rev-parse', 'HEAD'])}\n${git(['status', '--short']) || 'Clean checkout'}`)
  await note(`Node: ${process.version}\nCommand: ${JSON.stringify([command, ...args])}`)
  await run('npm', ['run', 'build', '--', '--outDir', outDir])
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
  const baseURL = server.resolvedUrls.local[0].replace(/\/$/, '')
  await note(await doctor(baseURL, outDir))

  if (command === 'test') {
    const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'))
    const config = fileURLToPath(new URL('playwright.config.ts', import.meta.url))
    await run(process.execPath, [cli, 'test', ...args, '--config', config,
      '--reporter', 'list,json', '--trace', 'on', '--output', join(evidence, 'results')], {
      ...process.env,
      CLAY_VERIFY_URL: baseURL,
      PLAYWRIGHT_JSON_OUTPUT_FILE: join(evidence, 'report.json'),
    })
  }
  await note('Passed.')
} catch (error) {
  await note(error.stack ?? String(error))
  process.exitCode = 1
} finally {
  try {
    await server?.close()
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
}
