# Take a postcard

Photo mode captures the island, lets the player edit a caption, and downloads a PNG postcard.

## Sub-features

- `photo-open` opens a postcard from the tray or with `P`.
- `photo-caption` accepts typed digits and updates the visible caption.
- `photo-save` downloads a PNG and returns to the island.
- `photo-dismiss` returns to the island without saving.

## How to get to it (user POV)

- Choose the `Take photo` button in the tray or press `P` while playing.
- Type in `Caption`, then choose `Save photo`.
- Use the close button, press `Escape`, or click the backdrop to dismiss the preview.

## Driving it with Playwright

Enter gameplay and wait for `Take photo` to be enabled.

```sh
.agents/skills/verify-clay-island/run.mjs test --project journeys --grep 'opens, captions, saves and dismisses a postcard'
```

- The journey opens each way, checks the `Your postcard` dialog and its captured canvas, and types `Day 123456` into the focused `Caption` field. The field and postcard caption contain the same text.
- For each entry point the journey awaits the browser download after `Save photo`, keeps the downloaded `clay-island-day-*.png`, and checks its PNG header and postcard dimensions. The dialog closes and focus returns to the tray. The run retains a trace, a gameplay screenshot, and a screenshot and ARIA snapshot for each postcard entry.
- The journey reopens and dismisses the dialog with `Escape`, `Close photo preview`, and a click at the edge of the backdrop. It checks the dialog closes and focus returns to `Take photo` each time.

## Gotchas

- Finish a pending capture or save before trying to dismiss the preview. Wait for `Take photo` to be available before reopening.
- Use `download.saveAs()` before Playwright closes the context. The temporary browser download is removed on teardown.
- The automated journey uses reduced effects. Use `/` if the change affects capture with enhanced rendering.
