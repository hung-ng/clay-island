# Discover Moments

Powers and village events uncover Moments. The Journal gives clues for locked prints, records discoveries, and offers a celebration after the fifteenth Moment.

## Sub-features

- `journal-clue` shows or selects clues in the Journal grid.
- `journal-discover` announces a discovery and keeps it across reload.
- `journal-celebrate` starts a celebration on completion and offers `Celebrate Again` afterward.

## How to get to it (user POV)

- Open the `Journal` button in the tray. Hover or choose a print with the mouse, use `Tab` then arrow keys in the grid, or tap a print on a phone.
- Trigger a world event that matches a clue. `Flash Fry` comes from casting Lightning at the campfire.
- Discover all 15 Moments to trigger the first celebration. Open the completed Journal and choose `Celebrate Again` to replay it.

## Driving it with Playwright

Use an empty Journal for the clue and first-discovery paths.

```sh
.agents/skills/verify-clay-island/run.mjs test --project game --grep 'Moment toast|keeps a tapped Journal clue|queued celebration'
```

- Open `getByRole('button', { name: /^Journal/ })`. The `Journal` dialog contains the `Journal moments` grid. Hover `[data-moment="fishing-hole"]` or tab from `Close journal` to that first print. `.journal-hint` reads `Electricity and water. What could go wrong.` Move right or tap `[data-moment="flash-fry"]` to show `The fire was already lit. It could be more lit.` A tap sets `aria-selected="true"`. Check `Escape` closes the dialog and restores focus to the tray button.
- In a new game press `2`, confirm `.target-name` reads `over the campfire`, and press `Enter`. `.moment-toast.show` contains `Flash Fry`. Open the Journal and assert `1 of 15 moments` and `getByRole('gridcell', { name: 'Flash Fry', exact: true })`. Reload and enter the island again in that same context, then reopen the Journal and assert both again.
- The queued-celebration spec starts with 14 saved Moments and casts Rain with `3`, `Enter` to complete the Journal. It opens a postcard and checks `Celebration waiting…` changes to `Celebrating…` after the postcard closes. For manual replay, open the completed Journal, wait for `Celebrate Again` to become enabled, and click it. Capture the fireworks, then reopen the Journal and check that `Celebrate Again` becomes available after the show. Report the 14 saved Moments as a fixture when using this setup.
- For fireworks framing, replay from the default camera at 800 × 540 with Reduced Motion on. Check the opening bursts and finale in the trace. The camera should stay fixed and the bursts should fit below the top edge. Repeat with normal motion when changing the camera choreography.

## Gotchas

- The Moment toast lasts three seconds and hides under dialogs and during a Meteor strike. The Journal is the durable state check.
- For a claim about earning all 15 Moments, drive all required world events. If you lack the setup for one, report the missing condition and the Moment affected. The 14-Moment fixture exercises the final unlock and queue.
