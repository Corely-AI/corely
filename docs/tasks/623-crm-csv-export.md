# 623 — Authorized CRM CSV export

## Tracking and outcome

- Issue: #623; parent #611; prerequisite #619.
- Branch: 623-crm-csv-export.
- Intended temporary PR base: 628-crm-brand-alignment at c81a202f (#647).
- Outcome: export approved People, Companies, Leads and Deal fields from a validated current
  query or an authorized Deal saved view through background execution and private Documents.
- Delivery is implementation and a linked Draft PR; no deployment or live provider action.

## Reuse and plan

The CRM import implementation already owns private tabular Documents, extension-store job
metadata, transactional audit/outbox commands, current actor reauthorization and retention
handlers. Reuse those public ports and the shared formula-safe CSV serializer. The generic
synchronous CSV interceptor does not provide the required job, retention or field allowlist.

Use existing Party sales-identity queries and Deal filters/sorting. Lead reads need a bounded
repository page method; preserve the existing public list route while adding that owner query.
Do not read Party tables from CRM, duplicate identities or introduce a database schema/table.

1. Define strict wire queries and approved field IDs for the four supported record kinds.
   Resolve saved views server-side with personal/shared scope and expected version.
2. Persist actor/workspace-scoped jobs in extension storage. Enqueue through the transactional
   outbox, reauthorize current account/membership/module/record permissions during execution and
   download, and keep artifact downloads behind the authenticated owning endpoint.
3. Bound each export to 1,000 records and the existing 2 MB Documents limit. Use a fixed 24-hour
   retention deadline, deterministic fingerprints, safe retries/cancellation and a registered
   expiration handler. Reject an artifact if its query/results changed before download.
4. Add shared-control UI for request, status, retry, cancellation and private download; launch it
   from the relevant current record list and Deal view. Keep field choices explicit and localized.
5. Verify filtering/allowlists, zero/empty values, formula escaping, foreign contexts, revoked
   access, changed records/views, retention and storage/outbox failures on isolated PostgreSQL.
   Render the actual browser download and responsive/theme/error states.

Approved export fields are a bounded subset of the existing CRM wire records. Custom attributes,
private personnel information, financial-only Party fields and raw Activity/provider payloads are
outside this export contract. Typed metadata extensions remain #625 work.

## Verification

The implementation uses the existing 13-migration schema without a migration. Contracts and
API builds passed; API and Web Shared types passed. Web Features reports only the five known
Cash/People baseline type errors, with no CRM error. Architecture reports the same 53 existing
findings; this is not an aggregate green check.

Fresh PostgreSQL runs cover filtering/approved fields, zero/money values, formula-safe output,
server-resolved saved views, stale downloads, retrying identical bytes, storage failures,
checksum corruption, byte/row bounds, actor/workspace/tenant isolation, revoked grants/accounts/
CRM enablement, active-history quotas, cancellation and expiration. A scoped outbox-failure
regression passes after correcting the fixture to intercept all registered port instances.
The final combined run passed all 15 cases (seven export, four export access and four import
access). A subsequent access rerun passed five cases, including the new redacted-removal case:
12 distinct export cases now pass across these runs.

The shared-access refactor passed four import access/retention regressions, and three import
preview/restart cases passed after the Documents export-revision change. Two export handler
unit cases and the existing formula-safe CSV serializer case passed.

The final Chromium export flow passed against the owned Docker production preview in
41.7 seconds (one scenario, no skips). It checks a filtered private CSV download, excluded fields,
stale-download rejection, retry, confirmed removal, keyboard checkbox selection, Escape/focus,
loading/reduced motion and error recovery. All 36 locale/theme/viewport page/dialog states now
wait for their expected loaded localized titles, statuses and enabled controls. Six additional
phone captures prove the long field chooser can scroll its submit control fully into view.
The final run produced 48 screenshots; 13 selected synthetic-data images are linked below.

Fresh final builds: Backoffice 31.35 seconds; API 8.72 seconds; Contracts 18.91 seconds.
API types pass after the redacted-removal change. Web Features still has exactly the same five
Cash/People errors and no CRM errors. No global typecheck or architecture success is claimed.
The browser runtime was the guarded owned Docker API/database/storage and a mounted production
Backoffice build on loopback ports 3618/5617/4620/8618. The exact-job driver proves the selected
background use case, not the scheduler's lease/recovery behavior.

Earlier browser attempts caught a stale development surface, two incorrect fixture labels and
an in-flight route-gate teardown. Those fixture/environment issues were corrected before the
passing production-preview run. The later outbox fixture initially intercepted only one DI port
instance; intercepting every registered instance verifies actual completion rollback.

## UI/UX evidence

The list uses the shared CRUD layout, table skeleton, empty state and row actions. The field
chooser uses shared Dialog/Checkbox/Select controls; status uses semantic badges and removal
uses ConfirmDeleteDialog. The optional shared Dialog close-label prop preserves existing callers
and provides translated close controls in this flow. Header padding protects the localized title
and description from that close target. No custom palette, font or button system is introduced.

Routes: /crm/exports, /crm/exports/:id and the current-query launch controls in CRM lists.
The final matrix covers 390×844 and 1440×900, light/dark, EN/DE/VI. Loading, empty, ready, stale,
removed and recoverable error states are checked. Backend denied-access cases are covered by
the PostgreSQL suite; this record does not claim a browser screenshot for every denied role.
The shared Backoffice emitted transient NotFound logs during lazy route composition; expected
loaded-title/status assertions passed. Global route-loading composition remains #628 work.
See also [the prior brand review](./628-crm-ui-brand-review.md).

| State                                           | Evidence                                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Initial list and field loading, reduced motion  | [List](./623-assets/export-loading-light-phone.png), [fields](./623-assets/export-field-loading-light-phone.png) |
| Phone field choices and ready download          | [Fields](./623-assets/export-fields-light-phone.png), [ready](./623-assets/export-ready-light-phone.png)         |
| Changed records and recoverable service failure | [Stale](./623-assets/export-stale-light-phone.png), [error](./623-assets/export-error-dark-desktop.png)          |
| German dark phone, scrollable submit            | [Top](./623-assets/export-dialog-dark-de-390.png), [bottom](./623-assets/export-dialog-bottom-dark-de.png)       |
| Light desktop chooser/list                      | [Chooser](./623-assets/export-dialog-light-en-1440.png), [list](./623-assets/export-list-light-en-1440.png)      |
| Vietnamese dark list and removed detail         | [List](./623-assets/export-list-dark-vi-1440.png), [phone detail](./623-assets/export-detail-dark-vi-390.png)    |
| German light removed detail                     | [Detail](./623-assets/export-detail-light-de-1440.png)                                                           |

## Impact and remaining work

Keep the job deadline fixed across retries. Saved-view and result fingerprints protect against
downloading stale data. A bounded export is not a large-workspace or multi-instance benchmark.
The wider CRM epic and broader record-table capabilities remain open.
