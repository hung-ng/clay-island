# Clay Island verification map

Use the [launch and evidence instructions](../SKILL.md) and read the entries that cover the change. Run each listed entry point affected by the task and record its own result. The focused commands run existing coverage. Where an entry gives additional Playwright steps, use them to cover the paths the specs leave open.

## Baseline

- Start with a fresh context and enter via `Play now` unless the recipe checks the natural opening.
- Wait for `Take photo` to become enabled before sending input to the island. Use the same context when testing persistence across reload.
- Use roles and names for controls. Use the canvas or test viewport coordinates for actions that target the island.
- Retain a trace and any screenshots or downloads. Name the feature and entry point in the result. Report paths blocked by missing game state as such.

## Features

- [Opening and replay](opening.md) covers the title, the natural handoff and `Play now`, plus replay from Settings.
- [Aim and cast powers](powers.md) covers keyboard, mouse, touch, cancellation, and cooldown.
- [Discover Moments](journal.md) covers the Journal, clues, persisted discoveries, and the completion celebration.
- [Take a postcard](photo.md) covers both photo shortcuts, caption editing, export, and dismissal.
- [Settings and camera](settings.md) covers time, sound, motion, quality, and camera controls.
