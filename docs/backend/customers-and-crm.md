# Customers and CRM

Customers keeps customer information organized across business apps. CRM tracks leads, deals, and
follow-ups using the same Party identities. Both are provisioned for new organizations.

## Ownership and access

- Party (`parties`) owns people, organizations, contact details, addresses, roles, tags, and supported
  relationships and custom fields. `/customers` lists the customer role. Existing supplier and
  other Party roles keep their routes and permissions.
- CRM (`crm`) owns leads, deals, pipeline stages, activities, and sales communication. A deal
  refers to a Party ID. Lead conversion can link a selected customer or contact. Creating a
  contact during conversion keeps the contact role and leaves customer classification to its own
  workflow. A matching email prompts an explicit choice and never merges records.
- Core customer and sales records use their existing tenant scope. Requests using a workspace
  selector must pass membership checks. Workspace-specific records, including CRM channel
  templates, continue to use their workspace scope.
- Invoices owns issued invoice snapshots and Booking owns appointments. Changes to live Party
  details do not update previously issued snapshots.

| Grant                    | Access                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `party.customers.read`   | Read customer details and use Party selectors.                                                                                              |
| `party.customers.manage` | Create, edit, or archive Party records through authorized operations.                                                                       |
| `crm.deals.read`         | Read CRM deals and leads, and see related deals on the customer detail page.                                                                |
| `crm.deals.manage`       | Manage deals and leads. Selecting an existing customer also needs Party read. Creating a contact during conversion also needs Party manage. |
| `crm.pipelines.manage`   | Create and configure tenant-wide deal pipelines and retire stages with a destination for affected open deals.                               |
| `crm.activities.read`    | Read activities and deal timelines.                                                                                                         |
| `crm.activities.manage`  | Schedule, update, and complete follow-ups. Selecting a deal or lead also needs CRM deal read. Explicit customer links need Party read.      |

Completing a follow-up from Activities or the CRM dashboard updates the existing activity.

When conversion explicitly selects a company, the resulting deal exposes its existing Party ID
as `companyId` alongside the primary `partyId`. Both links are stored with the conversion.
Older conversion results and deals created without a company may omit `companyId`.

The conversion wizard offers exact email matches for explicit selection, existing customer/contact
and company selectors, and **Create a deal** enabled by default. Clearing it converts only the
identity links and returns `deal: null`. The converted lead stores its primary Party, selected
company and optional Deal, with links on its detail page.
The Backoffice wizard sends explicit choices to `POST /crm/leads/:id/convert-with-deal` or
`POST /crm/leads/:id/convert-without-deal`. Older APIs reject both routes, preserving the user's
selected identity and Deal options during a cutover. Clients using the existing `/convert` route
continue to create a Deal by default.
No-deal conversion emits `crm.lead.identity.converted`; existing deal conversion keeps
`crm.lead.converted` with a non-null deal ID. Both commit their links, replay, audit and event together.

CRM quick-create uses `POST /customers` and returns the Party ID to the deal form. The customer and
deal create requests accept a stable `X-Idempotency-Key`. Their scoped replay records commit with
their writes. Their callers retain the original key while retrying the same submission.

## Bulk actions in People

Select active people across searches. The header checkbox toggles only loaded active rows.
Review the selected names before confirming. **Clear selection** also clears hidden selections.

- **Add to segment** appends the single tag used by an existing segment. For a new segment,
  its name becomes the tag. Anyone who already has that tag also matches. Segments with
  other conditions remain filter-driven. This action requires People management in addition
  to segment management. It preserves other tags and email permissions.
- **Create leads** uses the entered title prefix and each person's name. It creates a new
  linked inquiry even for a person with previous inquiries. No messages are sent.

Both actions keep the selection for the next step. Each person is saved separately.
Retry failed rows from the same dialog to reuse their request keys. Closing the dialog
and starting again is a new operation. Completed writes remain saved.

## Open leads and sales history

A person is a shared identity. A lead tracks a specific inquiry. Use **New lead** on a person
or company to preselect that record, or search by name in a lead. Selecting a person fills
the new inquiry's contact fields. The name, email and phone on an existing inquiry retain
the details captured at intake. Editing links never changes a person's employer or customer role.

The form suggests matching individuals using email or phone. Review the match before selecting it.
Creating a person inline saves the shared contact immediately, even if the inquiry is cancelled.
Unlinked intake and older records without a title remain supported.

- `POST /crm/leads` accepts optional `title`, `personId`, `companyId` and a UUID `idempotencyKey`.
- `PATCH /crm/leads/:id` updates selected fields on an open lead with `crm.deals.manage`.
  Send the current `linkVersion`, a UUID `idempotencyKey`, and a `fields` object containing
  one or more of `title`, `firstName`, `lastName`, `email`, `phone`, and `companyName`.
  Omitted fields and existing links are preserved. See [the CLI lead workflow](corely-cli.md#edit-a-lead-and-add-a-timeline-note).
- `POST /crm/leads/:id/links` updates the title and any supplied links on an open lead.
  Omitted links remain unchanged. Send null to clear a field, the current `linkVersion` and a UUID `idempotencyKey`. Refresh after a conflict.
  Linking requires deal management and Party read access. Inline creation also requires Party management.
- Conversion reuses saved links. Save changes before converting. An optional deal defaults
  to the inquiry title. Converting without a deal still marks the lead converted.
- `GET /crm/leads/history/:partyId` requires deal and Party read access. It returns linked leads,
  historical conversions and deals for the identity and merged aliases. Profiles show this
  history alongside the existing activity timeline.

Apply the additive `20261221183000_crm_lead_links` migration before upgrading the API.
Deploy the API before the web client. Existing conversion fields remain available.

## Lead board

Open **CRM → Leads → Board** to work through New, Contacted, Connected and Qualified inquiries.
Use **Show closed leads** to also see Disqualified and Converted. **Export CSV** uses the
same setting. Counts refer to inquiries, so two leads linked to one person appear as two cards.

Users with `crm.deals.manage` can drag cards or select a destination with **Move to status**.
For keyboard dragging, focus the handle, press Space, use the left or right arrow, and press
Space to drop. The status menu also works with a keyboard and on touchscreens. Use the lead's
conversion dialog to convert an inquiry. Provider-accepted outreach and matched human replies
update the board when it refreshes. The List view and its status filter are still available.

## People and Companies

People and Companies show individual and organization Party records with a customer or contact
role. Existing CRM account profiles appear through their canonical Party IDs. Editing an identity
updates the same record used by Customers and other connected apps. Creating a CRM identity
assigns the contact role.

Authorized users can archive and restore shared identities. Archival applies across connected apps
and retains their roles and company relationships. Use **Include archived** to find archived entries.

A person's Company selector uses the existing Party `WORKS_FOR` relationship. Saving a company
replaces that person's employment-company links. Choosing **No company** removes those links.
The command validates both identities within the tenant, locks them in a stable order and writes
the relationship, audit entry, outbox event and replay record in the same transaction.

## Notes, follow-ups and private files

CRM follow-ups remain Activity records. Completing one updates that Activity and commits its audit
entry and event together; retries return the completed result. It does not create an employee Task.

People and Companies have a timeline and note form. Deal timelines support **Load more** and typed
activity filters. Activity and stage-transition pages share a chronological cursor with stable ties.
Party timelines include related deal history only when the actor has CRM deal read access. Explicit
Party links also require Party read. Existing record-ID cursors remain accepted within the same
authorized timeline. Date groups follow the viewer's local calendar day.

Pin a note to keep it in the record's **Pinned notes** section. Notes preserve existing editor
formatting and support plain Markdown. Rendering permits known text elements and safe links; script,
event attributes and embedded content are omitted.

Open **Upload file** on a note to attach a PDF, PNG, JPEG or text file of up to 5 MB. A note supports
ten files. Downloads recheck CRM activity and every explicit record link; generic Documents access
does not bypass those checks. Files remain private and downloads use attachment responses with
no-store caching. Removing an attachment archives its Document and removes the note reference
in the same transaction. Storage objects follow the existing Documents storage lifecycle.

Note pinning, file changes and follow-up completion write their state, replay, audit and outbox
records together. Activity creation accepts `X-Idempotency-Key` or `idempotencyKey` in the input;
existing unkeyed callers continue to work. Reserved note pin/document metadata is changed through
the note commands. Deploy matching API, shared packages and Backoffice versions. No migration
is required for these note or timeline changes.

## Deal pipelines

Open **CRM → Deals** and choose a pipeline to filter the list and board. New deals can be created
from the chosen pipeline or directly from one of its open stages. The CRM dashboard also filters
its deal data by pipeline. The board keeps manual card order on the server and loads additional
cards by cursor. Counts and currency-specific totals include every deal in the selected stage.
Weighted amounts apply each deal’s saved probability, using zero when it has no probability.
Use the drag handle with a pointer, or focus it and use Space, arrow keys and Space to move a card.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c76b8fe8673571b32331eb8db0ba5cdf90be81cd22f7c1b03f3bd385fcee259c -->

An authorized administrator can name a pipeline, order its open stages, and assign optional stage
colors and default probabilities. Removing a stage with open deals requires an open destination
in the same pipeline. One update can relocate up to 1,000 open deals across the removed stages.
Above that limit, move deals first and retry. The stage ID remains available for deal history. Archive a named pipeline
after closing its open deals. Archived pipelines remain available for viewing or restoration.

<!-- /coderabbit-ai-generated:v1 -->

- `GET /crm/deals/board-totals` returns stage counts and separate totals for each currency.
  `POST /crm/deals/:id/reorder` requires a deal version and a replay key. It moves the card before
  `beforeDealId` in the destination stage. Set `beforeDealId` to null and pass `afterDealId`
  to place it immediately after a card, even when later cards are on an unloaded page.
  Set `beforeDealId` to null and omit `afterDealId` to append.
- `GET /crm/pipelines` lists the organization's pipelines. `GET /crm/pipelines/:id` returns the
  configuration and version. `POST /crm/pipelines` uses an idempotency key and
  `PATCH /crm/pipelines/:id` requires `expectedVersion` for updates.
- `GET /crm/deals/pipeline` continues to serve the active stages of the default pipeline. Deal
  creation defaults to that pipeline, and lists may be filtered with `pipelineId`. Deal membership
  stays fixed after creation.
- Backoffice sends the deal's `version` as `expectedVersion` when moving or closing it. A conflicting
  update returns HTTP 409. A successful transition commits with its history, audit entry, and
  outbox event. Existing callers can still omit `expectedVersion`.

## Deal tables and saved views

The Deals list has cursor paging, typed sorting and visible-column selection. List and Board share
title search and owner, status and stage filters. Filters and the pipeline remain in the URL when
switching views. Board retains manual order and uses the same filter criteria for its full stage
counts, currency totals and weighted amounts. Editing a table cell refreshes table, board and
detail data.

With filters applied, moving a card into another open stage appends it to that stage. Clear filters
to reorder within a stage. This preserves the relative order of deals hidden by the filters.
Deploy the filtered totals endpoint before deploying the Backoffice controls. When an older API does
not confirm that it applied the filters, the board withholds those totals.

Use the edit button beside an open deal's title, amount, probability or expected close date.
Enter submits; Escape cancels and restores focus. Amount editing uses integer cents in the deal's
currency. Empty numeric/date values clear those fields. Title editing is also available on detail
headers. Stale versions return a conflict, and failed edits keep their input for an explicit retry.

Users with `crm.deals.read` can save personal views from List or Board. Shared views are visible to other users
with CRM read access in the same tenant; creating, updating or deleting them additionally requires
`crm.views.manage`. View visibility follows CRM's tenant-wide record scope. Selecting a view applies
its saved query and List presentation. Editing the current view and choosing **Update view** saves the changes;
**Save as new view** creates a separate personal or shared entry. Hiding a column changes presentation.

Views use existing extension storage with schema version 1 and stable field IDs. Each scope holds
at most 100 views. Mutations check versions and commit storage, replay, audit and outbox together.
No database migration is needed for saved views. Deploy matching API and Backoffice versions.

## Defaults and self-hosted upgrades

The workspace template includes Customers in the default install policy. Signup and host tenant
creation install both apps transactionally and set the new organization's CRM entitlement. CRM
access requires an enabled installation, an enabled entitlement, and effective Customers access.

Deploy matching API and Backoffice images through the normal [self-hosted workflow](../devops/DOCKER.md).
Existing and seed-created tenants reconcile missing Customers installations on the first authorized
menu or workspace configuration read. An authorized Customers API call can also initialize Customers.
Provisioning uses the existing database schema. Existing organizations can activate CRM through host
administration. Workspace creation uses the same tenant installation records.

Reconciliation inserts missing rows under the existing tenant/app uniqueness constraint and a
tenant transaction lock. It preserves disabled installations, explicit entitlement values, roles,
records, and menu preferences. The pipeline migration assigns existing deals to the default
pipeline at version zero. It preserves deal and stage IDs and the organization's saved stage
configuration. System owner and administrator roles that already have an explicit deal-management
grant receive the pipeline-management grant. Other existing roles keep their assigned grants.

Host administrators can enable or disable CRM from the tenant Apps tab. When CRM is disabled, its
routes and APIs deny access, and its records remain available for reactivation. Disable dependent apps before disabling
Customers. Reconciliation and administrative changes use the same tenant lock. Rolling back the API
and web revision retains installation rows, explicit CRM entitlements, and business records.
Host administrators can disable CRM for individual organizations to reverse activation.
Older API revisions interpret
every deal through the legacy default stages and can write without advancing the deal version.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:bd5552c75994640cd87058bef293a75844816056de9c1dd4b59d4a696b83a206 -->

Before reverting to an older API, pause CRM writes for every organization, including those with
unchanged default stages. Block incoming write requests and pause scheduled jobs and inbound reply
processing. Let in-flight writes finish before switching revisions. Keep writes paused throughout the
rollback and until a compatible API is fully restored, so delayed requests cannot reach an older API
that ignores deal versions. If a legacy revision accepted writes, reconcile the affected deal stages
and transition history against the current pipeline configuration before reopening writes.

<!-- /coderabbit-ai-generated:v1 -->

## Duplicate review and merge

CRM People and Companies can suggest duplicates from normalized email, phone and company-domain
evidence. Names alone do not produce a match. Review requires `party.identities.merge` plus CRM
and Party read access; execution additionally requires both manage grants. Protected personnel,
student and guardian roles require a separate workflow. Conflicting nonempty tax IDs block merging.

Choose the surviving identity and conflicting field values, then explicitly confirm. Execution locks
both identities, rechecks the preview and writes the merge, audit, provenance and outbox event in one
idempotent transaction. A changed preview requires another review. The source retains its ID,
identity values, contact IDs and roles, becomes archived, and points to the survivor. Source identity
edits, restoration and role changes are rejected. Existing invoice/booking snapshots and foreign IDs
remain unchanged. Historical source lookups remain available through Party.

CRM lists, pinned notes and timelines group the survivor and its aliases through Party's public query
port; they retain current record permissions. Private note downloads remain subject to the original
activity's links. Other apps retain their existing filters and historical lookups; merging does not
rewrite their records or silently combine all their reports. Contact/relationship copies and original
field snapshots are recorded in Party extension storage. The existing target employer takes
precedence when both people have company links. Relationship reads deduplicate company aliases.

Merges support at most 200 combined contact points, 1,000 existing aliases and 1,000 source
relationships, with bounded provenance storage. Review large merges separately. Retain the nullable
alias columns when rolling back the application; do not remove source records or alias history.

## Navigation and verification

The Backoffice app directory shows Customers and CRM to authorized users after new-organization
onboarding. CRM routes and the CRM surface show only the CRM menu group; dependency apps do not
contribute their menus. The CRM group is split into an unlabelled overview followed by Pipeline,
Contacts, Outreach, Reports & data and Settings sections; the
[apps menu matrix](../platform/apps-menu-matrix.md#sections-inside-an-app-group) lists the items in
each. The Invoice Time shortcut is hidden in CRM. The shared All apps link
remains available to switch to Customers or another authorized app. Customer and supplier routes
retain their own menu context on the Backoffice surface. Invoice and Booking selectors keep using
Party without adding CRM navigation. App-specific navigation does not change backend permissions.

Run these checks with synthetic organizations in an isolated environment.

1. As a new owner, open Apps and launch both Customers and CRM. Create a deal from a customer detail
   page and complete a follow-up.
2. In an older organization without CRM activation, verify Customers opens, the CRM card is absent,
   and a direct CRM link denies access. Enable CRM from host administration and verify it appears.
3. Give a member Customers read only. Verify customer details open and no deal request is sent.
   Open a CRM deal URL and verify access is denied. With deal manage and customer read, verify the
   picker works and quick-create is unavailable.
4. Disable CRM through host administration. Verify Customers still opens, the related-deals
   section is absent, CRM deep links are denied, and re-enabling restores the existing deals.
