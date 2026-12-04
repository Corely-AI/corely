# 624 — CRM search and favorites

## Tracking

- Issue #624; parent #611; prerequisites #614 and #615.
- Branch: 624-crm-search-favorites.
- Temporary base: 623-crm-csv-export at 7568c025 (#648), including the CRM brand work.
- Scope is the requested epic continuation. Search/favorites are a P1 implementation outcome in
  the supplied implementation request; dynamic objects remain the separate #625 review/design slice.

## Reuse and implementation plan

Reuse Party's public sales-identity queries, CRM-owned records and access checks, saved views,
pipelines, extension storage, current actor validation and Backoffice command-palette primitives.
No search service, table, schema, customer duplicate or new deployment is needed.

1. Add strict shared query/result/navigation-target contracts. Query approved fields through
   owners with bounded exact/prefix/contains candidate selection and deterministic ranking.
2. Resolve record visibility before returning titles/snippets. Recheck current actor, workspace,
   CRM enablement and relevant record/field permissions. Search requires existing CRM deal read;
   identity results additionally require Party read and notes require Activity/related-record read.
   Exclude communication/provider payloads, private financial fields and unimplemented objects.
3. Store at most 50 favorite references/order entries per signed-in user and workspace in
   extension storage. Hydrate current labels/links rather than persisting record content.
   Revalidate opening/addition, use transactional idempotency/audit/facts, and retain neutral
   removable entries for stale or inaccessible destinations.
4. Support records, authorized notes, personal/shared Deal views, active pipelines and the CRM
   dashboard. Reuse the note owner for an addressable read-only note view. Keep custom objects
   deferred to their reviewed design.
5. Extend the existing Backoffice command palette with bounded cancellable CRM query results,
   stable server-produced navigation and an explicit stale/error result. Keep dynamic record
   titles out of persisted recents. Add branded search/favorites UI and keyboard reorder controls.
6. Verify ranking, tenant/workspace/user isolation, archived/merged/deleted targets, revocation,
   replay/concurrency, persisted ordering, stable links and keyboard/browser behavior. Attach
   actual responsive EN/DE/VI light/dark evidence to a ticket-specific Draft PR.

## Verification and UI/UX evidence

The existing 13-migration schema is unchanged. Contracts/API and Backoffice production builds
pass. API and Web Shared types pass. Web Features has the same five existing Cash/People errors;
the architecture check reports the same 53 existing findings. No aggregate green claim is made.

The combined PostgreSQL run passed 12 cases: four search, five favorites and three existing
notes/timeline regressions. They cover deterministic owner ranking, escaped wildcard input,
private-field exclusion, explicit Note links, foreign contexts, current grants, archived targets,
concurrent/replayed commands, saved-view URLs, stale versions, scoped preferences and audit rollback.
A subsequent search run passed all five cases, including a real grant change during result
hydration that verifies title and pagination-hint redaction: 13 distinct PostgreSQL cases pass
across these runs.

Thirteen shared-shell/command-palette unit cases passed, including asynchronous workspace
cancellation, closing an in-flight open, ephemeral CRM history and existing focused navigation.
The production-preview Chromium workflow exercises loaded search, long names, ordered favorites
and reload persistence, safe Note HTML, archived/unavailable entries, fresh-open rejection,
keyboard commands, real CRM disable/restore with dependency-aware fixture setup and retry.
The final screenshot matrix covers Search, Favorites, Note and the command palette in EN/DE/VI,
light/dark and 390×844/1440×900. The final run passed in 35.7 seconds (one scenario, no skips),
producing 54 screenshots: 48 matrix states and six loading/stale/revocation/interaction captures.
Twelve selected images are linked below. The final Backoffice build passed in 30.01 seconds.

The flow uses the shared CRUD layout, Table, Input, Select, Button, Dialog, typography and theme
tokens. Phone tables keep record names and actions visible, with type labels below the name.
Note actions stack below the heading on phone; long titles wrap or clamp without document
overflow. Reordering has named keyboard-operable controls and 44px touch targets. Loading uses
shared localized skeletons and reduced-motion behavior. Stale search errors are presented once.

Local runtime: owned Docker API/database/storage and production Backoffice preview on loopback
3618/5617/4620/8618. All fixture records are synthetic; no provider delivery or release occurred.
The shared lazy-route transient NotFound behavior and invalid unlinked Activity error mapping
remain recorded #628 hardening work; no link invariant was weakened to make a fixture pass.

See [API behavior and limits](../backend/crm-search-favorites.md) and
[the wider CRM brand review](./628-crm-ui-brand-review.md).

## Selected brand evidence

| State                                            | Evidence                                                                                                                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone loading, long results and stale open       | [Loading](./624-assets/search-loading-light-phone.png), [results](./624-assets/search-results-light-phone.png), [stale](./624-assets/search-stale-light-phone.png)                     |
| Persisted order and neutral unavailable entry    | [Ordered](./624-assets/favorites-ordered-light-phone.png), [German phone](./624-assets/favorites-light-de-390.png), [Vietnamese dark desktop](./624-assets/favorites-dark-vi-1440.png) |
| Safe Note and responsive action placement        | [English phone](./624-assets/note-light-en-390.png), [German dark desktop](./624-assets/note-dark-de-1440.png)                                                                         |
| Palette access loss, retry and localized results | [Revoked](./624-assets/palette-revoked-light-phone.png), [German dark phone](./624-assets/palette-dark-de-390.png), [Vietnamese desktop](./624-assets/palette-light-vi-1440.png)       |
| Search typography, borders and sidebar icons     | [Vietnamese dark desktop](./624-assets/search-dark-vi-1440.png)                                                                                                                        |

## Boundaries and limits

Use parameterized owning queries and bounded candidate sets, then resolve authorized results.
Do not imply a globally complete dedicated index or measured large-workspace latency without
evidence. Search snippets contain plain approved text and are rendered as text. External message
delivery and new workflow execution are outside this ticket.
