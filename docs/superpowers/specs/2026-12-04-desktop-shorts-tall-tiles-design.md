# Desktop Shorts as tall tiles

Status: approved and implemented. Date: 2026-12-04. Branch: `feat/feed-component-split-errors` (PR #8).

## Intent

On desktop, Shorts do not mix well with videos: a narrow 220px portrait card stretches its row and leaves gaps. Make Shorts part of the same grid. Phones look fine and must not change.

## Goals

- Above 640px, a Short fills one grid column and two grid rows. Videos fill in around it.
- A Short's thumbnail and player are never shorter than 9:16 of the column width, and stretch to fill the two rows.
- A Short never collapses when no video shares its rows (for example three Shorts side by side).

## Non-goals

- No change at 640px and below.
- No change to ranking, the API, the database, feedback behaviour or the card's controls.
- No Shorts shelf, swipe player or new settings.

## Approaches

| Approach | Trade-off |
|---|---|
| A. Shorts shelf | Even grid, but Shorts leave their ranked positions |
| B. Same-size 16:9 boxes | Keeps ranked order, but Shorts look small |
| **C. Tall tiles (chosen)** | Shorts are large and mixed in, but they dominate the page and some cards move |

The owner picked C from the mock-ups.

## Design

The layout is CSS only, in `app/globals.css`:

- `.feed` (desktop): `grid-auto-flow: row dense`; items stretch to their row height.
- `.card.short` (desktop): `grid-row: span 2`, full column width (drop the 220px cap).
- `.card.short > .thumb` and `> .player`: `aspect-ratio: 9/16; flex: 1 0 auto`, and no `max-height`.
- The `max-width: 640px` block resets every property above, so phones render as today.

## Accepted limits

- `dense` placement lets a later card move up into a gap, so visual order can differ slightly from ranked order. Keyboard and screen-reader order stay ranked.
- The end of the list can have empty cells.
- Short thumbnails may look soft. The app uses `hqdefault.jpg` (480x360), and a tall tile enlarges it. Changing the image source is out of scope.
- A tall player (about 610px or more at three columns) may not fit fully in a low browser window.

## Added: landscape videos are not Shorts

Found while testing: detection was by length only, so landscape videos of 3 minutes or less got tall tiles (4 of 9 picks on 2026-12-05). The owner approved fixing it here.

- A Short is 180s or less and not landscape. Square counts as a Short. Unknown orientation falls back to length.
- Orientation comes from the player size in the existing `videos.list` call (`part=player`, `maxHeight`), so no extra calls.
- New nullable column `videos.vertical`. On first open of an older database, short videos are queued once to be checked again.
- This also changes the Shorts share in ranking, from the next page built. This supersedes the "no change to ranking or database" non-goal, and the "no change at 640px and below" one: phone styles are unchanged, but landscape videos now show there as normal cards.
- Tests: `tests/shorts.test.ts`.

## Checks

- `npm run typecheck`, `npm test`, `npm run build` pass.
- Browser screenshots at 1280px and 800px (3 and 2 columns): normal mix, three adjacent Shorts, a playing Short.
- Screenshot at 390px matches the current phone layout.
