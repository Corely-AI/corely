# #849 Personalize the Deals board

[Issue #849](https://github.com/Corely-AI/corely/issues/849) extends the [Deals board epic](https://github.com/Corely-AI/corely/issues/838) after #846. The draft targets development.

Reps can show, hide and reorder customer, owner, deal value, expected close and next activity on their cards. The title stays visible. The settings dialog previews the layout and restores the default fields. Preferences use browser storage scoped to the signed-in user, workspace and pipeline. Customer and activity permissions still determine which fields can be shown.

The board starts grouped by stage. The optional owner grouping preserves the pipeline and filters, shows each card's stage, and supports unassigned deals. Owners outside the available workspace membership list have a neutral label. Dragging is available in stage view. Group counts and currency totals cover all matching records, including pages that have yet to load.

## Verification

- The web package typecheck, API build and architecture check passed. All 58 CRM frontend tests passed, including personal preference scoping and invalid stored fields.
- PostgreSQL checks covered pipeline and saved-view behavior, exact owner and unassigned totals across 102 deals, separate currencies, and filter parity.
- Signed-in Chromium verified keyboard opening, focus restoration, reordered fields, hiding and resetting, owner group totals, unavailable-owner labels, reload persistence, and pipeline isolation. The phone customization dialog was checked in German and Vietnamese.
- Native-device and cross-browser testing were outside this run.

## UI evidence

- [Desktop card settings with the live preview](./849-assets/desktop-card-settings.png)
- [Desktop owner grouping](./849-assets/desktop-owner-groups.png)
- [German phone card settings](./849-assets/phone-card-settings-de.png)
- [Vietnamese phone card settings](./849-assets/phone-card-settings-vi.png)
