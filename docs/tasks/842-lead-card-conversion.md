# Convert a lead from the board

## Tracking and outcome

- [Issue #842](https://github.com/Corely-AI/corely/issues/842) is part of [#837](https://github.com/Corely-AI/corely/issues/837) and builds on [#839](https://github.com/Corely-AI/corely/issues/839).
- Branch `842-lead-card-conversion` targets `development`.

Open **CRM → Leads → Board** and select **Convert lead** on a card. The dialog uses the lead's current person and company links. You can select an existing record, create a person if permitted, associate a company, and optionally create a deal with an editable title. The result links to the resulting records and offers a return to the same board. Converted cards appear under **Show closed leads**.

## Reuse and scope

The board opens the shared lead-detail conversion dialog and uses the existing versioned conversion routes. If another user changes lead links or converts first, the dialog reloads the record and presents the latest links or the completed conversion. The existing transaction handles duplicate requests. Both routes use the same permission requirements as lead detail. Qualification stays a separate action.

## Verification

The signed-in Chromium conversion test uses synthetic leads with local Docker PostgreSQL and Redis. It covers successful contact-only and deal outcomes, a stale link edit, the winning outcome from a second signed-in rep, duplicate replay, revoked party access, and return navigation. It also checks keyboard cancellation and focus restoration. Conversion opens in English, German and Vietnamese. The PostgreSQL integration suite exercises conversion, transaction recovery and replay independently of the browser.

## UI evidence

- [Desktop conversion form at 1440 × 900](./842-assets/conversion-desktop.png)
- [Phone conversion form at 390 × 844](./842-assets/conversion-mobile.png)
- [Phone conversion result at 390 × 844](./842-assets/conversion-result.png)

## Compatibility

This change uses the existing Party records, conversion routes and persistence. It requires no migration.
