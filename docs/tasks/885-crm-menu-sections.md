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

Not run: the full unit, integration and E2E suites.

## UI/UX evidence

None yet. The sidebar was not opened in a browser: the local Docker stack that was running
belonged to another worktree and held the ports the E2E stack needs. Screenshots of the expanded
and collapsed sidebar and the mobile drawer are required before a PR leaves Draft.
