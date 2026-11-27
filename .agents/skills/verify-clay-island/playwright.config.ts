import { resolve } from 'node:path'
import { defineConfig } from '@playwright/test'
import project from '../../../playwright.config'

const baseURL = process.env.CLAY_VERIFY_URL
if (!baseURL) throw new Error('Start verification with run.mjs')

export default defineConfig({
  ...project,
  webServer: undefined,
  use: { ...project.use, baseURL },
  projects: [
    { name: 'game', testDir: resolve(import.meta.dirname, '../../../e2e') },
    { name: 'journeys', testDir: import.meta.dirname, testMatch: 'postcard.spec.ts' },
  ],
})
