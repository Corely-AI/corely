# CRM search and favorites

Search and favorites run in the existing Backoffice and CRM module. No dedicated search service,
database schema or migration is introduced.

## Query and navigation

`GET /crm/search?q=...&type=...&limit=...` accepts 2–120 characters, an optional strict record
kind, and 1–30 results (default 20). Supported destinations are People, Companies, Leads, Deals,
Notes, Deal saved views, active pipelines and the CRM dashboard.

Party owns identity/contact queries; CRM owns Lead, Deal and Note candidates. Queries prioritize
exact, prefix and contains matches with parameterized literal wildcard escaping. Ranking uses
approved title/contact terms with deterministic tie breaking. Each kind supplies at most
`limit + 1` candidates. Inaccessible candidates may exhaust that budget; refine the query rather
than treating this as a complete index or a measured large-workspace search.

`POST /crm/search/resolve` accepts a typed target, resolves its current record and returns a
server-produced destination. It rejects arbitrary URLs, foreign records, inactive pipelines and
inaccessible saved views. Saved-view links preserve validated filters, sorting and columns.
The browser re-resolves ordinary result opens and command-palette selections.

## Access and content

Every request rechecks the authenticated active account, tenant membership, workspace membership,
CRM enablement and existing `crm.deals.read` permission. People/Companies additionally require
`party.customers.read`; Notes require `crm.activities.read` and access to every explicitly linked
record. Visibility is checked before returning record titles and again before returning the
completed result. Pagination hints derive only from authorized results.

Search uses names and approved email/phone fields. Notes are searched by subject only.
Note bodies, Party financial fields/private notes and communication/provider payloads are excluded.
`GET /crm/notes/:id` returns the owning service's safe Note DTO after current access checks.
The UI reuses the sanitized note renderer and authorized attachment/pin controls.

## Favorites

`GET /crm/favorites` returns a versioned, ordered collection. POST `add`, `remove` and `reorder`
endpoints accept strict contracts and an idempotency key. Reorder requires the current version and
an exact permutation of the current entries.

Extension storage contains at most 50 target references and their order per tenant/user/workspace.
Labels and links are hydrated from current owner records; record content is not persisted in
preferences. Archived, deleted and inaccessible destinations remain neutral removable entries.
Adding/opening revalidates the target; removal remains available after losing access to a target
when base CRM read access remains. Concurrent commands use collection locking, transactional
idempotency, audit and registered `crm.favorite.added/removed/reordered` outbox facts.

The command palette retains existing static navigation history. Dynamic CRM record titles are
ephemeral, excluded from persisted recents, and cancelled/cleared on close or workspace changes.
Queries use scope-bound cancellation; opening guards against late navigation after scope changes. Errors keep the dialog open with retry.
No external messages or workflow executions are triggered by favorites.

## Delivery evidence

See [ticket implementation and UI review](../tasks/624-crm-search-favorites.md).
Custom objects and custom-field indexing remain subject to the separate #625 design/review slice.
