---
name: verify-clay-island
description: Verify Clay Island's browser game through real Playwright input. Use for gameplay, the prologue, Journal, postcards, Settings, camera, or WebGL recovery checks.
---

# Verify Clay Island

Read the [feature map](features/README.md) and the entries affected by the task. Clay Island runs entirely in the browser. The opening generates the island and villagers. A fresh browser context starts with empty local storage and needs no account, database, or seed command.

## Launch

Run from the repository root with the Node version in `.node-version`. Set up a fresh checkout with `npm ci` and `npx playwright install chromium --only-shell`.

```sh
.agents/skills/verify-clay-island/run.mjs test --project journeys --grep 'opens, captions, saves and dismisses a postcard'
```

Use the command in the relevant feature entry for other journeys. `run.mjs` runs `npm run build` into a disposable directory and starts Vite preview on a new loopback port. Each invocation has its own build, port, and evidence directory. Playwright uses a fresh browser context per test. Wait for `Doctor passed` before using the instance.

## Doctor

Each test run first compares the served HTML with its build and checks that the island canvas is visible and `Play now` accepts input. It uses a trial action in a fresh context. Run the same check on its own to diagnose a startup issue.

```sh
.agents/skills/verify-clay-island/run.mjs doctor
```

On the Mini, retry the same command with sandbox approval for local loopback and Chromium if Vite fails with `listen EPERM` on `127.0.0.1` or Chromium reports `MachPortRendezvousServer` permission denied. If the canvas fails to start, retain the error in `run.txt` and check Chromium and SwiftShader before driving a feature.

## Drive

Use the repo's [Playwright configuration](../../../playwright.config.ts) and [game specs](../../../e2e/game.spec.ts) via the runner. `--project game` selects repo specs. `--project journeys` selects the postcard evidence spec shipped here. Run focused checks with `--grep`.

For a new probe, put a scratch `.spec.ts` in `e2e/` and pass its filename before `--project`, which reads following words as project names. Remove the scratch file after the run.

```sh
.agents/skills/verify-clay-island/run.mjs test e2e/scratch.spec.ts --project game
```

The default headless setup uses an 800 × 540 viewport, reduced motion, and SwiftShader for WebGL. Most existing specs enter at `/?lowfx=1`, select `Play now`, and wait for `Take photo` to become enabled. Use `/` for quality changes and `page.emulateMedia({ reducedMotion: 'no-preference' })` for motion-sensitive behavior. Follow the phone context in the game specs for touch input.

For graphics recovery, run the command below. The spec interrupts the browser's WebGL context, checks the recovery banner, restores the context, and verifies that keyboard targeting works again.

```sh
.agents/skills/verify-clay-island/run.mjs test --project game --grep 'recovers the same game after WebGL context loss'
```

## Evidence

The runner prints its `output/playwright/clay-island-*/` path. `run.txt` records the source, command, doctor result, and exit status. `report.json` records the Playwright results. `results/` keeps Playwright traces with actions, snapshots, and frames. The postcard journey also keeps ARIA snapshots, screenshots, and the downloaded PNGs there.

For each mapped entry point, use real browser input and record the action and its observable result. Reopen the Journal after reload to verify persistence. Save the actual browser download to verify export. Add a screenshot for canvas changes and check the relevant app errors in the trace. For a test that preloads saved Moments, say which state was preloaded and which actions ran through the game. Report a missing precondition as a failed or blocked path with the observed reason.

## Cleanup

The doctor closes its browser and Playwright closes its test browsers. On completion or test failure, the runner closes its Vite preview and removes its `dist` directory. Use Ctrl-C in the runner's terminal to cancel a run. Check the loopback port printed in `run.txt` is closed and the reports, traces, and any downloads remain in the evidence directory. Remove any scratch specs you created.

## Helpers

The executable `run.mjs` takes `doctor` for the startup check or `test` followed by Playwright filters. Use `test` for a feature proof with a retained trace.
