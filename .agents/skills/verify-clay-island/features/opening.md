# Opening and replay

The opening shows the villagers building their camp. Players can watch it through or use `Play now`. Settings can replay it during an existing game.

## Sub-features

- `opening-natural` shows the title and hands off to the playable island.
- `opening-skip` starts gameplay through `Play now` and unlocks sound on a trusted gesture.
- `opening-replay` returns to the same playable island after a replay.

## How to get to it (user POV)

- Visit the game and wait through the opening, or activate `Play now` by mouse, touch, or keyboard.
- During gameplay, open `Settings` and choose `Replay intro`. Wait through the replay or use `Play now` again.

## Driving it with Playwright

Start in a fresh context. Keep the page in the foreground for the natural handoff.

```sh
.agents/skills/verify-clay-island/run.mjs test --project game --grep 'can play from the opening title'
```

- The spec checks the `Clay Island` heading, clicks `Play now`, observes Web Audio enter `running`, then uses `Settings` → `Replay intro` → `Play now`. The toolbar returns and `Take photo` becomes enabled.
- For the natural path, open `/?lowfx=1`, check the `Clay Island` heading at the start, leave `Play now` untouched, and wait on `getByRole('button', { name: 'Take photo' })` with `toBeEnabled({ timeout: 45000 })`. Capture the title and the playable scene. Repeat after `Replay intro` when the change affects replay.
- For keyboard activation, focus `getByRole('button', { name: 'Play now' })` with `Tab` and press `Enter`. For touch, use a `hasTouch` context and `.tap()` on that button. Require the same playable state.
- To check state through replay, unlock `Flash Fry` before replay and reopen the Journal afterward. For a change to island restoration, capture an identifiable alteration in the world before replay and after the return.

## Gotchas

- The natural opening is 12 seconds of game time. Wait for the enabled control with a timeout that also fits inside the Playwright test timeout.
- Reduced motion changes the choreography. Use normal motion when judging the animated handoff.
- A `Replay intro` click proves entry into replay. Take the journey through the return to gameplay to verify restoration.
