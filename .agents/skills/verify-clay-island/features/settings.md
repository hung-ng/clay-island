# Settings and camera

Players can control sound, time of day, motion, and visual quality. They can also move the camera around the island and reset it from Settings.

## Sub-features

- `settings-time` switches among Auto, Day, and Night and updates the sky.
- `settings-preferences` changes sound, auto-rotate, reduced motion, and quality.
- `camera-explore` orbits, pans, and zooms the view, then resets framing.

## How to get to it (user POV)

- Open `Settings` during gameplay. Use `Sound on` or `Sound off`, `Auto-rotate on` or `Auto-rotate off`, `Reduced motion on` or `Reduced motion off`, and the Time of day radios.
- Under Quality, select `Enhanced` or `Reduced`, then choose `Keep current` or `Remold and reload`.
- Drag the island view to orbit, right-drag to pan, and scroll to zoom. On touch, drag with one finger to orbit and use two fingers to zoom or pan. Choose `Reset camera` in Settings to return home.

## Driving it with Playwright

Enter gameplay. Start on `/` for quality, and use normal motion for camera or motion checks.

```sh
.agents/skills/verify-clay-island/run.mjs test --project game --grep 'refreshes the sky when Settings changes the time of day'
```

- The time spec selects `Night`, `Day`, and `Auto` in the `Settings` dialog. It checks each radio and verifies that the sky redraws with different colors. For persistence, choose `Night`, reload in the same context, enter gameplay, and reopen `Settings`. Require the `Night` radio checked and capture the dark sky.
- In the `Settings` dialog click the buttons named `/^Sound /`, `/^Auto-rotate /`, and `/^Reduced motion /`. Assert each `aria-pressed` value flips. Reload in the same context and check each preference again.
- Unlock a Moment to verify quality preserves discoveries. On `/`, choose the unselected `Enhanced` or `Reduced` radio and click `Keep current`. Require the old radio checked. Choose the other radio again and click `Remold and reload`. Wait for `Play now`, enter, then reopen Settings and Journal to confirm the new radio and the earlier Moment. Report a disabled quality control as a blocked precondition.
- For camera input, use `#app canvas` and capture before and after a drag or wheel event. Use `page.mouse` for left and right drags. Use a touch context and Chromium `Input.dispatchTouchEvent` for one- and two-finger gestures, as in the touch casting spec. Click `Settings` → `Reset camera`, verify the dialog closes, and compare the resulting framing with the initial frame.

## Gotchas

- `?lowfx=1` forces reduced quality. The Quality radios can also be disabled when the renderer falls back to reduced effects on that machine.
- Reduced motion suppresses auto-rotation. Verify movement with normal motion before judging the toggle's effect on the view.
- The camera pauses while a dialog is open or a power is aimed. Close the dialog or cancel targeting before driving it.
- The [opening and replay entry](opening.md) covers `Replay intro`.
