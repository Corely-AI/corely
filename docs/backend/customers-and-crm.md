# Customers and CRM

Customers keeps customer information organized across business apps. CRM tracks leads, deals,
and follow-ups. Both are included and enabled by default and use the same Party identities.
An organization can use Customers with Invoices or Booking while leaving CRM unused or disabled.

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

| Grant                    | Access                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `party.customers.read`   | Read customer details and use Party selectors.                                                                                                  |
| `party.customers.manage` | Create, edit, or archive Party records through authorized operations.                                                                           |
| `crm.deals.read`         | Read CRM deals and leads, and see related deals on the customer detail page.                                                                    |
| `crm.deals.manage`       | Manage deals and leads. Selecting an existing customer also needs Party read. Creating a contact during conversion also needs Party manage.     |
| `crm.activities.read`    | Read activities and deal timelines.                                                                                                             |
| `crm.activities.manage`  | Schedule, update, and complete follow-ups. Selecting a deal or lead also needs CRM deal read. Selecting a standalone customer needs Party read. |

Completing a follow-up from Activities or the CRM dashboard updates the existing activity.

CRM quick-create uses `POST /customers` and returns the Party ID to the deal form. The customer and
deal create requests accept a stable `X-Idempotency-Key`. Their scoped replay records commit with
their writes. Their callers retain the original key while retrying the same submission.

## Defaults and self-hosted upgrades

The workspace template owns the default install policy. Both manifests set `entitlement.defaultEnabled`.
The effective CRM entitlement requires an enabled installation, an enabled entitlement, and effective
Customers access. The manifest tier controls menu ordering.

Deploy matching API and Backoffice images through the normal [self-hosted workflow](../devops/DOCKER.md).
This change needs no new database migration. Signup and host tenant creation provision the pair.
Existing tenants and seed-created tenants reconcile on the first authorized menu or workspace
configuration read, including a direct CRM entry. Authorized Customers and CRM API calls can also
initialize missing defaults. Workspace creation uses the same tenant installation records.

Reconciliation inserts missing rows under the existing tenant/app uniqueness constraint and a
tenant transaction lock. It preserves disabled installations, explicit entitlement values, roles,
records, and menu preferences. If Customers is disabled, reconciliation skips the CRM installation
and logs `default-app.dependency-blocked` with the tenant and dependency IDs. It does not create
example data or start deliveries. CRM reads an organization's saved pipeline stages and uses the
existing built-in stages when no stages are configured. Neither path writes a pipeline record.
The existing won and lost actions continue to record sales outcomes.

Host administrators can disable CRM from the tenant Apps tab. CRM routes and APIs then deny access,
and its records remain available for reactivation. Disable enabled dependent apps before disabling
Customers. Reconciliation and administrative changes use the same tenant lock. Rolling back the API
and web revision retains installation rows and business records. The previous revision will apply
its own entitlement defaults, so review access after a rollback.

## Navigation and verification

The Backoffice app directory exposes the two entries using authorized menu destinations. While
working in CRM, the sidebar includes the Customers entry for users with Party read access.
Suppliers remains in its platform experience. Invoice and Booking selectors keep using Party
without adding CRM navigation.

Run these checks with synthetic organizations in an isolated environment.

1. As a new owner, open Apps and verify the Customers and CRM cards open directly. Create a
   customer, open its detail, create a deal with that customer preselected, and complete a follow-up.
2. With an older test tenant missing its CRM install, open the CRM host first. Verify the CRM
   menu and Customers link, then reload concurrently and verify one installation row.
3. Give a member Customers read only. Verify customer details open and no deal request is sent.
   Open a CRM deal URL and verify access is denied. With deal manage and customer read, verify the
   picker works and quick-create is unavailable.
4. Disable CRM through host administration. Verify Customers still opens, the related-deals
   section is absent, CRM deep links are denied, and re-enabling restores the existing deals.
