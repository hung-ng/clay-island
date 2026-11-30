# Clay Island

A hand-molded clay island floats in a soft sky. Six tiny villagers live there. You get Meteor, Lightning, Rain, Wind, and Nudge—and a journal of fifteen odd little Moments to discover.

![Meteor anticipation on the clay island](public/gameplay.gif)

## Play locally

```bash
npm ci
npm run dev
```

Drag a power from the tray onto the island to cast. On touch, you can also tap a power, then tap a spot on the island.

To play with the keyboard, press `1`, `2`, `3`, `4`, or `5` to arm a power, move the reticle with the arrow keys, and press `Enter` to cast. The journal is a focus-trapped dialog with an arrow-key tile grid.

## What makes it tick

- Vanilla Three.js, TypeScript, Vite, and `postprocessing`—no UI framework.
- Villager and prop poses are held at 12 fps while the camera, particles, and post stack stay at display rate.
- A six-minute day/night cycle drives keyframed light, stars, fireflies, and villager sleep schedules, with Auto/Day/Night overrides in Settings.
- The island, clay meshes, textures, particles, foley, ambient bed, and reactive ambient sounds are procedural. Runtime gameplay ships no model, texture, font, or audio assets.
- A complete power × target matrix makes every one of the 35 cells explicit and testable.
- Fifteen event-driven Moments persist locally. The Journal groups their illustrated prints by chapter and shows a clue or discovery note for each one.
- `prefers-reduced-motion` and `?lowfx=1` retain full keyboard play and the same readable DOM journal.

## Verify locally

```bash
npm ci
npx playwright install chromium --only-shell
npm run verify
```

On the Mini, enable the pre-push hook once per clone.

```bash
git config --local core.hooksPath .githooks
```

When pushing to `main`, the hook installs the locked dependencies in a temporary
checkout of the commit and runs the type checks, unit tests, production build,
Chromium suite, and dependency audit.
