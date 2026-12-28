# 905 · Signup email in the host tenant list

[Issue #905](https://github.com/Corely-AI/corely/issues/905). Branch
`905-host-tenant-signup-email` targets `development`.

The host list uses the `identity.sign_up` audit entry to identify the originating account.
It returns a neutral value when the audit origin is absent, conflicting, or no longer resolves
to a user. Search combines the verified signup account, active workspace names, platform tenant
name, and slug before paging. The list retains the tenant's own Manage link, which opens Apps.

Workspace name discovery uses the Workspaces module's public query. The host scope and
`platform.tenants.read` checks run before tenant, audit, or workspace data is read. No migration
or backfill is required.

## Verification

- Docker PostgreSQL HTTP suite passed both platform tenants scenarios. The signup test covers
  workspace-name and case-insensitive email search, host-created data, an ordinary member's
  email, and a denied tenant-scoped request.
- Two list use-case tests, the contracts build, web and API typechecks, and the architecture
  check passed.
- Chromium displayed the actual German tenant-list component with synthetic HTTP responses.
  Checked the missing-email row, phone workspace-name search, and keyboard navigation to the
  correct tenant Manage URL. The API permission check ran independently in the HTTP suite.

[Desktop at 1440 × 900](905-assets/desktop.jpg) · [Phone at 390 × 844](905-assets/phone-search.jpg).
