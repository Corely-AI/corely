# 619 — CRM table views and inline editing

## Implementation steps

1. Extend the existing Deal list API with bounded typed filters, stable sorting and scoped cursor validation.
2. Add personal and tenant-shared table views in extension storage using stable field IDs and a versioned schema. Enforce shared-view administration separately from record editing.
3. Render a keyboard-accessible deal table with URL state, column visibility, selection, cursor paging and versioned inline edits. Refresh related detail, table and board caches after writes.
4. Verify permission boundaries, concurrent updates, replay, rollback, invalid fields, saved-view sharing and responsive interactions.

## Delivery

Branch 619-crm-saved-views. Temporary base 618-crm-board-ordering (#637), which includes #617 (#635). Related to #619, parent #611, access prerequisites #614. Retarget and recheck after prerequisites integrate.

## Verification

- API build and API typecheck passed after generating the current Prisma client.
- Fresh Docker PostgreSQL suite: 3 passed. Personal/shared view isolation, sharing grant before
  replay, same-tenant colleague visibility, concurrent updates, field/filter bounds, stable schema
  defaults, scoped paging, edit rollback, concurrent retry, stale conflict and nullable date editing.
- Web Features typecheck has the existing five Cash Management/People test errors; no CRM errors.
- Docker API and Backoffice: Chromium paging, selection, personal/shared views, reloads, hidden
  columns, keyboard editing, simulated conflict recovery and durable successful edits passed.
- English desktop 1440×900 and phone 390×844 screenshots inspected. Other locale browsers,
  broader denied-access browser states and full accessibility audit remain outstanding.

## UI evidence

- [Desktop table](619-assets/table-desktop.png)
- [Phone table](619-assets/table-mobile.png)

## Empty-response deletion check

The shared client skips JSON parsing for successful view deletion responses, including an empty
HTTP 200 response. A fresh Chromium run on the current table branch with the local integrated
Docker API passed deletion, selection reset and reload, as well as the existing paging/edit/view
journey. This is a client follow-up; earlier backend checks above were not rerun for it.

## Remaining limits

This change delivers Deal tables and title editing on Deal details. People/Companies directory
views and additional record types are not added by this branch. Table filters do not constrain
manual board totals. Keep Draft pending prerequisite integration, required CI and broader review.
