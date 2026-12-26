# 885 CRM sidebar menu sections

## Tracking and outcome

- [Issue #885](https://github.com/Corely-AI/corely/issues/885).
- Branch `885-crm-menu-sections` targets `development` at `065de33b3`. No PR yet.
- The CRM sidebar shows an unlabelled overview followed by Pipeline, Contacts, Outreach,
  Reports & data and Settings sections instead of one flat list of 20 links.

## Reuse and implementation

The menu contribution already carries a `section`, and the menu API already returns it on every
item. CRM now uses it for sub-groups and gives each item a unique `order`. Item IDs, routes,
labels and required permissions are unchanged, and the menu builder and contracts are untouched.

The shared sidebar shows a heading where a section starts, and a divider when collapsed. Only
sections registered in `navigation-labels.ts` get a heading, so other apps render as before.
Headings follow the resolved item order: a tenant order override that splits a section repeats
its heading instead of moving items.

Leads, Mailbox, Operational report, Imports, Exports and Email Settings have distinct icons.
The section headings are translated in all ten locales; the non-English wording has not had a
native review.

## Verification

| Check                                                                                       | Result                                               |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `vitest run src/modules/platform/__tests__/menu-builder.service.spec.ts` in `services/api`  | 15 passed, including the real CRM manifest order.    |
| Sidebar, Backoffice navigation and workspace navigation Vitest suites in `apps/web`         | 109 passed, including the new section heading cases. |
| `vitest run src/shared/workspaces src/layout` in `packages/web-shared`                      | 37 passed.                                           |
| Typecheck for `services/api`, `apps/web`, `packages/web-shared` and `packages/web-features` | Passed.                                              |
| ESLint and Prettier on the changed files                                                    | Zero errors. The API test file is ignored by ESLint. |
| `pnpm arch:check`                                                                           | No findings for the changed files.                   |

A browser run used the API and web dev servers from this branch on separate ports, with disposable
Docker PostgreSQL and Redis and the checked-in migrations. A temporary Playwright script seeded a
synthetic tenant through the test harness, enabled CRM and the Assistant, signed in and opened
`/crm`. The sidebar listed all 20 links in the intended order under the five headings, showed five
dividers when collapsed, and showed translated headings after switching to German. The script and
the disposable services were removed afterwards.

Not run: the full unit, integration and E2E suites.

## UI/UX evidence

Chromium, dark theme, synthetic workspace:

- [CRM dashboard with the sidebar at 1440 × 900](885-assets/crm-desktop.png)
- Expanded sidebar at 1440 × 1200: [top](885-assets/crm-sidebar-expanded.png) and
  [scrolled to the end](885-assets/crm-sidebar-expanded-end.png)
- [Collapsed sidebar with section dividers](885-assets/crm-sidebar-collapsed.png)
- [Navigation drawer at 390 × 844](885-assets/crm-sidebar-mobile.png)
- [German headings](885-assets/crm-sidebar-de.png)

At 1440 × 900 the 20 links do not fit and the sidebar scrolls, as it did before. The light theme
and the other eight locales were not opened.
