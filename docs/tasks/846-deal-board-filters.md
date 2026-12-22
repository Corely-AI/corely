# #846 Deal board filters and totals

[Issue #846](https://github.com/Corely-AI/corely/issues/846) is part of [#838](https://github.com/Corely-AI/corely/issues/838). [PR #860](https://github.com/Corely-AI/corely/pull/860) targets `845-deal-card-signals` from `846-deal-board-filters` during stacked review. Retarget to `development` after PR #859 lands.

The existing Deals toolbar and saved views work on Board and List. Title search and owner, status and stage filters follow the selected view and pipeline. List column and sort settings remain available in List. Board keeps stage order and shows when filters produce no matches. Moving a filtered card to another stage appends it after all cards there, including cards outside the filter.

## Verification

The PostgreSQL pipeline suite verified filtered totals across 102 deals and multiple currencies, a stage move, a literal wildcard and invalid criteria. The filtered response confirms the applied criteria. An older response cannot replace filtered totals.

The board and toolbar unit tests passed 7 cases. Web package typecheck, API build and architecture check passed. Signed-in Chromium verified saved personal and shared views, keyboard switching, a filtered count, a zero-result state, recovery from a stale page cursor, a deleted saved-view link, older totals response handling, filter clearing and English, German and Vietnamese labels. The API and database ran in Docker with a host Vite frontend.

## UI/UX evidence

- [Filtered board on desktop](./846-assets/filtered-board-desktop.png)
- [Empty filtered board on phone](./846-assets/filtered-board-phone-empty.png)
- [Phone in German](./846-assets/filtered-board-phone-de.png)
- [Phone in Vietnamese](./846-assets/filtered-board-phone-vi.png)
