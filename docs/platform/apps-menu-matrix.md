# Apps Menu Matrix

This document lists all app manifests and their menu contributions.

Source of truth:

- `services/api/src/modules/*/*.manifest.ts`
- `services/api/src/modules/platform/application/services/workspace-template.service.ts`

## Staff Web Grouping Rules

The staff web menu is grouped by app (not by section buckets):

- Top-level group key: `appId` from `AppManifest.appId`
- Group label: app name from manifest
- Group appears only if:
  - app is effectively enabled (template defaults + tenant overrides + entitlements), and
  - at least one menu item is visible for `scope=web` after permission/capability checks

Apps with no staff web items (for example `portal`) are excluded.

### Ordering

- Group order: `tier` ascending, then app name, with `workspaces` pinned last.
- Item order inside each app:
  - non-settings items first
  - then `order` ascending
  - then `defaultLabel`/`labelKey` as stable tie-breaks

### Sections inside an app group

The sidebar can show a heading above the first item of a `section` inside an app group. Only
sections registered in `packages/web-shared/src/shared/workspaces/navigation-labels.ts` get a
heading; every other section renders as before. The collapsed sidebar shows a divider instead.
Headings follow the resolved item order, so give the items of one section adjacent `order` values.

CRM is the only app that uses this so far:

| Section        | Heading        | Items (in order)                                                    |
| -------------- | -------------- | ------------------------------------------------------------------- |
| `crm`          | none           | `crm-dashboard`, `crm-search`, `crm-favorites`, `crm-assistant`     |
| `crm-pipeline` | Pipeline       | `crm-leads`, `crm-deals`, `crm-activities`, `crm-calendar`          |
| `crm-contacts` | Contacts       | `crm-people`, `crm-companies`, `crm-segments`                       |
| `crm-outreach` | Outreach       | `crm-mail`, `crm-sequences`, `crm-mail-batches`, `crm-suppressions` |
| `crm-data`     | Reports & data | `crm-reports`, `crm-imports`, `crm-exports`                         |
| `crm-settings` | Settings       | `crm-email-settings`, `crm-templates-settings`                      |

### Settings-last detection

An item is treated as settings when one of the following is true:

- `route` starts with `/settings`
- `route` contains `/settings/`
- `route` ends with `/settings`
- `id` ends with `-settings`
- `section === "settings"`

## App -> Menu Items

| App ID            | App Name            | Menu Items (`id -> route`)                                                                                                                                                                                            |
| ----------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-copilot`      | AI Assistant        | `assistant -> /assistant`                                                                                                                                                                                             |
| `cash-management` | Cash Management     | `cash-management -> /cash-registers`                                                                                                                                                                                  |
| `catalog`         | Catalog             | `catalog-items -> /catalog/items`                                                                                                                                                                                     |
| `classes`         | Classes             | `teacher-dashboard -> /dashboard/teacher`; `students -> /students`; `classes-groups -> /class-groups`; `classes-sessions -> /sessions`; `classes-billing -> /billing`                                                 |
| `cms`             | CMS                 | `cms-posts -> /cms/posts`; `cms-comments -> /cms/comments`                                                                                                                                                            |
| `crm`             | CRM                 | 20 items in six sections; see [Sections inside an app group](#sections-inside-an-app-group)                                                                                                                           |
| `core`            | Core                | `dashboard -> /dashboard`                                                                                                                                                                                             |
| `expenses`        | Expenses            | `expenses -> /expenses`                                                                                                                                                                                               |
| `invoices`        | Invoices            | `invoices -> /invoices`                                                                                                                                                                                               |
| `issues`          | Issues              | `issues -> /issues`                                                                                                                                                                                                   |
| `parties`         | Clients & Customers | `clients -> /customers`; `suppliers -> /suppliers`                                                                                                                                                                    |
| `platform`        | Platform            | `platform-settings -> /settings/platform`                                                                                                                                                                             |
| `portal`          | Portal              | No staff web menu items (`menu: []`)                                                                                                                                                                                  |
| `portfolio`       | Portfolio           | `portfolio-showcases -> /portfolio/showcases`                                                                                                                                                                         |
| `purchasing`      | Purchasing          | `purchase-orders -> /purchasing/purchase-orders`; `purchasing-settings -> /purchasing/settings`                                                                                                                       |
| `rentals`         | Vacation Rentals    | `rental-properties -> /rentals/properties`                                                                                                                                                                            |
| `sales`           | Sales               | `quotes -> /sales/quotes`; `projects -> /projects`; `sales-settings -> /sales/settings`                                                                                                                               |
| `tax`             | Tax                 | `tax-center -> /tax`; `tax-filings -> /tax/filings`; `tax-payments -> /tax/payments`; `tax-documents -> /tax/documents`; `tax-settings -> /tax/settings`                                                              |
| `website`         | Website             | `website-sites -> /website/sites`                                                                                                                                                                                     |
| `workspaces`      | Workspaces          | `workspace-settings -> /settings/workspace`; `payment-methods-settings -> /settings/payment-methods`; `profile-settings -> /settings`; `workspace-members -> /settings/members`; `workspace-roles -> /settings/roles` |

## Shared Workspace Defaults

Both legal entity kinds use the same workspace defaults.

Default enabled apps are defined in `WorkspaceTemplateService.getDefaultEnabledApps()`:

- `core`
- `platform`
- `workspaces`
- `invoices`
- `expenses`
- `parties`
- `tax`
- `portfolio`
- `website`
- `cms`
- `ai-copilot`
- `classes`

## Entitlement Defaults for Financial Apps

To ensure workspace defaults include finance menus, these app manifests explicitly default to enabled entitlement:

- `invoices`: `entitlement.defaultEnabled = true` (`app.invoices.enabled`)
- `expenses`: `entitlement.defaultEnabled = true` (`app.expenses.enabled`)
- `tax`: `entitlement.defaultEnabled = true` (`app.tax.enabled`)

Notes:

- Existing tenants can still override these defaults via `platform.TenantFeatureOverride`.
- If a tenant has `app.<id>.enabled = false`, that override wins and related menu items are hidden.
