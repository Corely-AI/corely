# #845 Deal card signals

[Issue #845](https://github.com/Corely-AI/corely/issues/845) is part of [#838](https://github.com/Corely-AI/corely/issues/838). [PR #859](https://github.com/Corely-AI/corely/pull/859) targets `844-deals-board-default` from `845-deal-card-signals` during stacked review. Retarget to `development` after PR #858 lands.

The board shows the customer or company, workspace owner, value, probability, expected close and next scheduled activity. It distinguishes overdue deadlines, deadlines later today, future deadlines and missing or unavailable activity data. A past close date has its own warning. The inactivity label uses the dashboard's ten-day threshold and permitted activity history.

The board reads card context in one bounded request per loaded page. The API limits that read to the requested deals within the current tenant and pipeline. Customer names and activity data require their existing permissions. Mail content remains behind its existing mailbox routes.

## Verification

- The PostgreSQL integration test passed for two deals at the same customer, earliest scheduled activity selection, tenant isolation, permission revocation and the batch limit.
- The time helper tests passed near local midnight and at the inactivity boundary. Web package typecheck, API build and architecture check passed.
- Signed-in Chromium verified both cards, EUR and USD values, zero probability, the close-date and overdue activity labels, keyboard navigation, completion refresh, unavailable data and the DE and VI labels. The API and database ran in Docker with a host Vite frontend.

## UI/UX evidence

- [Desktop, 1440 × 900](./845-assets/deal-card-signals-desktop.png)
- [Phone, 390 × 844](./845-assets/deal-card-signals-phone.png)
- [Unavailable activity on phone](./845-assets/deal-card-signals-outage-phone.png)
- [Phone in German](./845-assets/deal-card-signals-phone-de.png)
- [Phone in Vietnamese](./845-assets/deal-card-signals-phone-vi.png)
