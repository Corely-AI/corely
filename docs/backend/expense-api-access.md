# Business expense API access

Every `/expenses` route requires a signed-in user. `AuthGuard` verifies the
access token or session, then `RbacGuard` checks the user's current role
grants in the selected workspace.

| Routes                                                                              | Permission       |
| ----------------------------------------------------------------------------------- | ---------------- |
| `GET /expenses`, `GET /expenses/:id`                                                | `expenses.read`  |
| `POST /expenses`, `PATCH /expenses/:id`, `DELETE /expenses/:id`                     | `expenses.write` |
| `POST /expenses/:id/archive`, `/expenses/:id/unarchive`, `/expenses/:id/transition` | `expenses.write` |

The controller requires `expenses.write` unless a route declares
`expenses.read`, so a new route is never left without a permission check.

## Scope and creator

The tenant and user come from the signed-in account. The `X-Workspace-Id`
header selects a workspace, and the API checks that the user is an active
member of it. `tenantId` and `createdByUserId` in a request body are ignored.

| Status | Meaning                                                                |
| ------ | ---------------------------------------------------------------------- |
| `401`  | The request has no valid sign-in.                                      |
| `403`  | The user lacks the permission or cannot access the selected workspace. |
| `404`  | The expense does not exist in the selected tenant and workspace.       |

## Default roles

Owner, Admin and Accountant roles include both permissions. Staff and
Read-only roles include `expenses.read` only. Grant `expenses.write` to a role
under **Settings → Roles** if its members record business expenses.

## Emailed receipts

Expenses created from an [emailed receipt](./incoming-expense-receipts.md)
have an extra rule. Changing one requires `expenses.write` and the Owner or
Admin role in the workspace.

## Verify

The test starts a disposable PostgreSQL container, so Docker must be running.
`DATABASE_URL` must be set for the API to load. The test replaces it with the
container's address.

```sh
pnpm build:api
DATABASE_URL=postgresql://placeholder@127.0.0.1:1/placeholder \
  pnpm exec vitest run --workspace ./vitest.workspace.int.ts expenses-access
```
