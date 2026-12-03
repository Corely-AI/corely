# Customers and CRM

Customers keeps customer information organized across business apps and is available by default.
CRM tracks leads, deals, and follow-ups using the same Party identities when a host administrator
enables it for the organization.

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

CRM quick-create uses `POST /customers` and returns the Party ID to the deal form. The customer and
deal create requests accept a stable `X-Idempotency-Key`. Their scoped replay records commit with
their writes. Their callers retain the original key while retrying the same submission.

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

The Deals list has cursor paging, title search, status/stage filters, typed sorting and visible-column
selection. Filters, sorting, columns and paging remain in the URL. The board retains its manual
ordering and pipeline scope. Editing a table cell refreshes table, board and detail caches.

Use the edit button beside an open deal's title, amount, probability or expected close date.
Enter submits; Escape cancels and restores focus. Amount editing uses integer cents in the deal's
currency. Empty numeric/date values clear those fields. Title editing is also available on detail
headers. Stale versions return a conflict, and failed edits keep their input for an explicit retry.

Users with `crm.deals.read` can save personal table views. Shared views are visible to other users
with CRM read access in the same tenant; creating, updating or deleting them additionally requires
`crm.views.manage`. View visibility follows CRM's tenant-wide record scope. Selecting a view applies
its saved query and columns. Editing the current table and choosing **Update view** saves the changes;
**Save as new view** creates a separate personal or shared entry. Hiding a column changes presentation.

Views use existing extension storage with schema version 1 and stable field IDs. Each scope holds
at most 100 views. Mutations check versions and commit storage, replay, audit and outbox together.
No database migration is needed for saved views. Deploy matching API and Backoffice versions.

## Defaults and self-hosted upgrades

The workspace template includes Customers in the default install policy. CRM requires an enabled
installation, an enabled entitlement, and effective Customers access.

Deploy matching API and Backoffice images through the normal [self-hosted workflow](../devops/DOCKER.md).
Signup and host tenant creation provision Customers using the existing database schema. Existing
tenants and seed-created tenants reconcile missing default installations on the first authorized
menu or workspace configuration read. An authorized Customers API call can also initialize Customers.
Workspace creation uses the same tenant installation records.

Reconciliation inserts missing rows under the existing tenant/app uniqueness constraint and a
tenant transaction lock. It preserves disabled installations, explicit entitlement values, roles,
records, and menu preferences. The pipeline migration assigns existing deals to the default
pipeline at version zero. It preserves deal and stage IDs and the organization's saved stage
configuration. System owner and administrator roles that already have an explicit deal-management
grant receive the pipeline-management grant. Other existing roles keep their assigned grants.

Host administrators can enable or disable CRM from the tenant Apps tab. When CRM is disabled, its
routes and APIs deny access, and its records remain available for reactivation. Disable dependent apps before disabling
Customers. Reconciliation and administrative changes use the same tenant lock. Rolling back the API
and web revision retains installation rows and business records. Older API revisions interpret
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

## Navigation and verification

The Backoffice app directory shows Customers by default and adds CRM for authorized users after
activation. While working in CRM, the sidebar includes Customers for users with Party read access.
Suppliers remains in its platform experience. Invoice and Booking selectors keep using Party
without adding CRM navigation.

Run these checks with synthetic organizations in an isolated environment.

1. As a new owner, open Apps and launch Customers. Verify CRM is absent from Apps and a direct CRM
   link denies access.
2. Enable CRM from host administration. Verify the CRM card appears, create a deal from a customer
   detail page, and complete a follow-up.
3. Give a member Customers read only. Verify customer details open and no deal request is sent.
   Open a CRM deal URL and verify access is denied. With deal manage and customer read, verify the
   picker works and quick-create is unavailable.
4. Disable CRM through host administration. Verify Customers still opens, the related-deals
   section is absent, CRM deep links are denied, and re-enabling restores the existing deals.
