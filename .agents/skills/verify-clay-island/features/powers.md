# Aim and cast powers

The tray offers Meteor, Lightning, Rain, Wind, and Nudge. Players aim at the island, cast, and wait for the power to become available again.

## Sub-features

- `cast-keyboard` arms, aims, casts, and remembers the first-cast lesson.
- `cast-mouse` casts a drag onto the island and cancels a drag back to the tray.
- `cast-touch` supports a tap followed by an island tap, or a drag from the tray.
- `cast-cooldown` blocks repeated casts until the power is ready.

## How to get to it (user POV)

- Press `1` through `5` for Meteor, Lightning, Rain, Wind, and Nudge in that order. Tab to a power and press `Enter` or `Space` to arm it from the tray. Aim with the arrow keys. Press `Enter` to cast or `Escape` to cancel.
- Drag a power from the tray to a spot on the island. Return to its tray button before releasing to cancel.
- On a phone, tap a power, then tap the island. You can also drag directly from the tray.

## Driving it with Playwright

Start on the playable island, with no modal open and the target power enabled. For first-cast hints, use a context with no prior casts.

```sh
.agents/skills/verify-clay-island/run.mjs test --project game --grep 'teaches keyboard casting|casts Wind|casts a drag|touch casting.*(tapped power|island drag)|Journal cancels targeting'
```

- Keyboard Meteor starts `over the campfire` in `.target-name`. `Escape` restores `Drag a power onto the island`. Cast with `Enter` and require `Meteor` disabled, then reload in the same context and check the hint stays gone. For arrow aim or tray keyboard activation, tab to `Meteor`, press `Space`, then press `ArrowRight` before `Enter`. Capture the reticle before and after the arrow and confirm the cast at the new position.
- Mouse Nudge starts at the center of the `Nudge` button. At 800 × 540, `(400, 220)` is the test island target. `.target-name` starts with `over ` on the island and reads `Release to cancel` on return to the button. Cancellation leaves `Nudge` enabled. Release on the island to enter cooldown.
- Phone Nudge uses the 390 × 844 touch context and `(195, 390)` as the test target. A tap on the button shows `Tap the island to cast`. A tap at the target starts cooldown. The existing touchscreen drag spec covers cancellation of an island drag after arming and casting a direct drag from the tray.
- Wind uses `4` and `Enter` with normal motion. Check that `Wind` disables and then re-enables after the gust. For changes to an impact, also capture the effect on the target or the resulting Moment.

## Gotchas

- Canvas target coordinates depend on the viewport and camera. Use the known test coordinates with the default camera or locate the target in a fresh screenshot.
- Opening the Journal or Settings cancels active targeting. Check the readout and cooldown together to tell a cancellation from a cast.
- Reload remolds the island. The first-cast hint preference and Journal entries persist in the same context.
