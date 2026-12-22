# #848 Edit and close Deals on the board

[Issue #848](https://github.com/Corely-AI/corely/issues/848) is part of [#838](https://github.com/Corely-AI/corely/issues/838). [PR #862](https://github.com/Corely-AI/corely/pull/862) targets `847-deal-card-outreach` from `848-deal-board-edit-close` during stacked review. Retarget to `development` after PR #861 lands.

The action menu on an eligible deal opens the existing cell editors for title, amount, probability and expected close date. Mark Won, Mark Lost and a drop into either outcome column use the same confirmation dialog. Cancel leaves the record and position unchanged. Confirm checks the version captured when the dialog opened and delegates to the existing outcome commands. The existing loss policy still validates the reason.

The board retains open-stage drag and keyboard moves. Archived or retired stages and closed deals do not expose card edits. The backend applies the same active-stage rule to the existing field edit command.

## Verification

The PostgreSQL pipeline and saved-view suites passed all 9 tests, including stale writes, atomic field updates, idempotent retries and durable ordering. Web package typecheck, API build and architecture check passed.

Signed-in Chromium verified normal keyboard and pointer moves, a Won drop followed by cancellation, invalid and valid title edits, both confirmed outcomes and refreshed stage counts. The run rendered the English, German and Vietnamese confirmation flows. The API and database used Docker with a host Vite frontend.

## UI/UX evidence

- [Won confirmation after pointer drop, 1600 × 900](./848-assets/board-outcome-pointer-desktop.png)
- [Inline field edit on the combined board, 1600 × 900](./848-assets/board-inline-edit-desktop.png)
- [Loss reason on phone, 390 × 844](./848-assets/board-outcome-phone.png)
- [Won confirmation in German](./848-assets/board-outcome-phone-de.png)
- [Won confirmation in Vietnamese](./848-assets/board-outcome-phone-vi.png)
