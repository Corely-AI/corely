# App Center

The production workspace directory runs inside Backoffice at
`https://app.corely.one/apps`. The web entry at `https://app.corely.one/` opens the
directory. Sign-in and app navigation use the same web host. The browser uses
`https://api.corely.one` for API requests. App tiles use the authorized relative
paths from `GET /menu/launches` and carry the selected workspace into the
destination. These paths need no separate Backoffice origin.

Deploy the API that includes the relative paths before the corresponding web
build. Users with only a previous focused App Center session may need to sign in
again through the Backoffice sign-in screen.

## Dedicated launcher

`apps/web` also contains a thin Vite/React launcher for a separately configured App Center
surface. It uses the existing workspace/session boundary and staff launch
projection. It contains no Invoice or People screens, installation logic or
subscription checkout. Existing `apps/portal` routes and hosting are unchanged.

## Run and build

Follow [local focused surfaces](../guides/LOCAL_FOCUSED_SURFACES.md) to configure
trusted HTTPS origins, the API and central sign-in. Then run `pnpm dev:app-center`.
`pnpm build:app-center` builds through the configured focused-surface wrapper;
`pnpm --filter @corely/app-center build` builds the standalone static client.
The bare Vite server/preview supplies static assets only, without authenticated
session/BFF routing. It must not proxy privileged API traffic directly.

Mount the build behind the same-origin session/BFF gateway and a static-history
fallback to `index.html`. Production/staging routing belongs to SURF-19 (#399);
legacy-host migration and traffic cutover remain gated by SURF-15/SURF-24
(#396/#404). This change does not publish or route production traffic.

## Directory behavior

`WorkspaceSessionProviders` resolves authenticated memberships through the existing
workspace owner. Without a workspace hint, users explicitly select a workspace;
invalid or unauthorized hints never silently select another workspace. The chosen
workspace stays in the URL and is rebound on selection and refresh. Query caches
are isolated by user, tenant, workspace and app.

The directory calls `GET /menu/launches` through the session client. Returned focused
launches and implemented-module `directory` descriptors become tiles. Search matches
localized names; browsing groups Finance, People, Sales, Operations and Content. No
planned app is manufactured from the long-term catalog. The server controls
visibility; absence of accessible destinations produces an empty state without
restricted metadata. Dependency topology is omitted from staff discovery. App enablement remains a host administrator workflow.

New signups provision Invoice, Expenses, Booking, and Corely Sign for the new
tenant. Workspace owners can open these apps from App Center after creating
their first workspace. Personal and company workspaces use the same defaults.
Invited users inherit the destination tenant's app settings. Opening Booking
for internal use leaves public booking subject to the existing publication flow.

In Backoffice, an app's directory entry and its related routes use that app's
authorized workspace menu in the sidebar and command palette. **All apps** stays
available in the sidebar. Dashboard, workspace settings and subscription billing
use the general menu. Class billing belongs to Classes.

The routes of each app are listed by app ID in
`apps/web/src/app/backoffice-navigation.ts`. A route that is not listed shows the
menus of all apps, so a new app adds its routes there together with its manifest
and a case in `backoffice-navigation.spec.ts`.

Implemented-module entries reuse their owner's existing menu ID and route. The
server resolves that exact entry from the app's permission/capability-filtered menu
group and checks installed dependencies. Hidden or revoked entries do not grant a
destination. `CORELY_LAUNCH_LEGACY_ORIGIN` configures the retained web client's exact
origin; an absent or unsafe configuration cannot produce an openable destination.
Host-only Directory administration, POS-only screens, infrastructure and speculative
apps are excluded. The demo COMPANY workspace shows 21 module entries; other roles,
installations and capabilities can produce fewer.

Accounting, Equipment, Hiring, Initiatives, Shifts and Time pages show their own app menu. Inventory,
Restaurant and POS pages have no app menu in Backoffice and show the general menu;
the POS host keeps its own. Tenants and the restaurant Directory add the host
administration links to the general menu. A test checks that no menu route in an
app manifest falls back to the menus of every app.

A released focused destination takes precedence. Until a focused client is released,
Invoice and HR can open their implemented legacy web routes. Their `coming-soon`
focused manifests remain unchanged. Legacy clients retain their own authentication;
no cookies or bearer tokens transfer between origins. A validated workspace hint
survives sign-in, and children stay unmounted until discovery authorizes and adopts
that workspace. Invalid or inaccessible hints show the existing not-found state.

`CORELY_LAUNCH_INVOICE_ENABLED=true` opts an environment into the existing focused
Invoice client. Its configured `CORELY_LAUNCH_INVOICE_ORIGIN` then replaces the
legacy Invoice directory destination, so opening Invoice uses invoice-only
navigation. A missing origin stays unavailable rather than falling back to the
broad administration sidebar. The flag defaults to `false`; HR's separate
availability gate is unchanged. The local `dev:focused:api` runner opts in
automatically. Disable the flag and restart the API to restore the legacy launch.

The directory lists only apps with a valid launch destination for the selected
workspace. Search and category sections use the same set of apps. If that set is
empty, the directory shows the workspace empty state.

[Desktop directory](images/app-center-availability/desktop-de.png) ·
[Phone directory](images/app-center-availability/phone-de.png) ·
[Phone empty state](images/app-center-availability/empty-phone-de.png)

Each open action refreshes the projection; removed grants or availability prevent
navigation. A workspace unmount discards a pending launch. The destination receives
only the encoded workspace hint and independently revalidates access. Origin/return URL
query parameters are never used to choose a destination.

The directory has its own lightweight header using shared UI controls and account/
workspace session actions. `FocusedAppShell` remains for Invoice/HR business
navigation: its required `AppLaunchId` and business menu routes intentionally do
not include App Center. The launcher reuses its launch URL validation helper.
The shared language picker supports English, German and Vietnamese, updates the
page immediately, and persists the choice using the existing language preference.
Navigation carries an allowlisted `lang` hint, so the destination adopts the choice
without transferring authentication. Unsupported hints fall back to the saved/browser
preference. Module descriptors include `logo.iconKey` and a semantic `logo.tone`
(`primary`, `accent`, `muted`). Catalog cards and the focused switcher/header use
the shared Corely artwork in `assets/app-icons`, selected by runtime `appId`.
Entries without dedicated artwork use their manifest icon and tone. Existing full-workspace
clients use the same language picker through `LanguageSelector`. Module workflows
continue using their established shared feature screens. Manual search and opening
apps require no AI.

### Expanded catalog verification (10 November 2026)

Verified against the local Docker database and actual API: 21 openable entries,
category/search/no-results behavior, catalog → legacy sign-in → CRM with the selected
workspace, and Invoice records after navigation. Desktop: 1440×1000. Phone: 390×844,
EN/DE/VI, language changes/reload persistence and no horizontal overflow. Focused
Invoice/HR retain their independent session checks and rollout configuration.

![Expanded catalog with shared app marks](images/app-center-expanded/desktop-en.png)

![German phone catalog](images/app-center-expanded/mobile-de.png)

![Shared focused Invoice header](images/app-center-expanded/focused-invoice-de.png)

![Shared focused HR header](images/app-center-expanded/focused-hr-de.png)

## UI/UX evidence

Checked November 9, 2026 using Chromium against the production Vite preview,
synthetic authenticated staff sessions and route-mocked API responses. Desktop
1440×900 and phone 390×844: categorized directory, search/no-match, category
filtering, workspace switching, direct refresh, account-menu keyboard focus return,
sign-out, loading, empty, retryable directory error, session outage/retry, disabled
HR and access removed before launch. Invoice and synthetically released HR both
opened their configured origins with the selected workspace hint. EN/DE/VI phone
layouts had no horizontal overflow. This is browser/client evidence, not a live
issuer/API authorization or production routing test.

| Desktop                                                    | Phone                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------- |
| ![App directory on desktop](images/app-center-desktop.png) | ![App directory on phone](images/app-center-mobile.png) |

| German phone                                             | Vietnamese phone                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| ![German directory](images/app-center-german-mobile.png) | ![Vietnamese directory](images/app-center-vietnamese-mobile.png) |

Additional states: [loading](images/app-center-loading.png),
[empty](images/app-center-empty.png),
[directory error](images/app-center-directory-error.png),
[session outage](images/app-center-service-error.png),
[access removed at launch](images/app-center-stale-access.png).

## Root-build review correction

The focused wrapper runs from the repository root. PostCSS explicitly selects
this app's Tailwind config, whose content paths are relative to the config file.
This keeps `pnpm dev:app-center` / `pnpm build:app-center` independent of the caller's
working directory. A production-build regression verifies shared/theme,
app-specific and responsive CSS when Vite is invoked from the repository root.

The corrected `pnpm build:app-center` output was inspected on November 9, 2026,
with synthetic session/catalog responses at 1440×900 and 390×844. Heading sizes
were 36/30 px and content padding 32/20 px respectively, with no phone horizontal
overflow; search/no-match and focus styling worked.

| Root-wrapper desktop                                                              | Root-wrapper phone                                                                     |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![Directory built from repository root](images/app-center-root-build-desktop.png) | ![Phone directory built from repository root](images/app-center-root-build-mobile.png) |

## Host administration and refresh

The launcher calls `GET /menu/app-management` alongside the directory. Only an
actor with current host membership and the existing tenant-read/write, app-management
and entitlement-write permissions receives **Manage team apps**. Tenant ownership
and a forged browser role do not grant that link or mutation authority. Members
receive an empty response, with no installation, subscription or grant details.
The retained host administration endpoints still authorize every command independently.

The link opens the existing `/settings/tenants/:tenantId` route. It relies on the
retained same-origin legacy route map in ADR-0003; the standalone launcher does not
render that page or transfer session credentials. Legacy authentication and actual
host routing remain SURF-19/SURF-24 rollout gates.

The host page reads active installation state for the selected tenant through the host-protected catalog query (`forTenantId`). It shows installation and team enablement separately and offers **Install** when an app is enabled by default but has no active installation. This query selects the administration target; it never changes authenticated tenant/workspace authority.

The host page explains required apps before enablement and reports audited success,
dependency conflicts and lost permission. A conflict does not automatically cascade. The existing combined-disable action requires explicit confirmation of the server-reported dependent apps.
Successful refresh preserves feedback; a failed refresh blocks further edits until
reload. Pending responses from a previous tenant cannot replace current data.

The existing entitlement command reuses Platform's installer/dependency resolver.
Installs, overrides and the audit record commit in one serializable transaction;
a failed configuration write rolls back all three. Installation remains distinct
from effective entitlement, workspace capabilities and operation permissions. No
subscription, paid tier or legal guarantee is inferred from a tile or toggle.
Disable preserves business records and install history.

API entitlement reads no longer use the former five-minute process-local cache.
Committed disablement is visible to another API instance on its next access check.
The directory, switcher, focused navigation and workspace authority also refresh
on focus/reconnect and every 30 seconds in an active tab. Launch actions continue
to revalidate immediately. UI refresh is not backend authorization.

### SURF-12 evidence

Checked November 9, 2026 in installed Chrome: App Center at 1280×800 and 390×844,
with synthetic staff and host-admin sessions/API responses. Host controls were
rendered from the actual `TenantAppsTab` component in an isolated Vite preview
with synthetic command responses. Checked dependency confirmation, keyboard focus,
audited feedback, conflict handling and phone overflow. The captures show English;
the new launcher copy also has German/Vietnamese variants. No complete central-session
→ legacy-login → real host-page browser flow or production routing is claimed.

| Administrator directory                                                            | Member directory                                                     |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| ![Administrator on phone](images/app-management/administrator-directory-phone.png) | ![Member on phone](images/app-management/member-directory-phone.png) |

[Desktop launcher](images/app-management/administrator-directory-desktop.png),
[host controls](images/app-management/host-controls-desktop.png),
[dependency confirmation](images/app-management/dependency-confirmation-phone.png),
[audited success](images/app-management/audited-success-phone.png), and
[dependent-app conflict](images/app-management/dependency-conflict-phone.png).

### SURF-12 review corrections

A delayed save can complete after navigation to another tenant. Refresh callbacks
now check the committed tenant before starting a read as well as before applying
its result, so the old callback cannot supersede the active tenant's request.
The legacy Playwright suite excludes the App Center specs; run them with
`playwright.app-center.config.ts`, which starts the correct thin client.

The installation correction was visually checked with a default-enabled,
uninstalled synthetic app at 1280×800 and 390×844. Confirmed Install → dependency
confirmation → audited success, initial Cancel focus and no phone overflow.
These render the actual host component in an isolated preview; live legacy-host
routing/authentication remains unverified as noted above.

| Default-enabled app before installation                                        | After installation                                                                         |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| ![Install offered on phone](images/app-management/host-installation-phone.png) | ![Active installation on phone](images/app-management/host-installation-success-phone.png) |

[Desktop status](images/app-management/host-installation-desktop.png) and
[installation confirmation](images/app-management/host-installation-confirmation-phone.png).

### Team disablement and changed dependencies

A team-enabled app without an active installation offers both **Install** and
**Disable for team**. Disabling the team flag does not create installation
records or activate dependencies. Required-app policies still hide prohibited
disable actions.

Combined disablement sends the dependent IDs shown in the confirmation as
`expectedDependents`. The API checks the current list inside the same serializable
transaction as the writes. A newly enabled dependent causes HTTP 409 and an updated
list with `approvalChanged: true`; nothing is disabled or audited until the user
confirms again. Focus moves to Cancel when the list changes. If current dependents have only been removed, the approved action can still proceed. Existing callers that omit the
optional snapshot retain their prior explicit cascade behavior; deploy the updated
API guard before enabling the updated host controls.

Checked the actual host component in an isolated synthetic Vite preview at
1280×800 and 390×844: disable without installation, changed-dependency feedback,
expanded confirmation, Cancel focus and no phone overflow. Persisted API tests
separately verify the transactional behavior; these captures do not establish live
legacy-host routing or authentication.

| Enabled without installation                                                         | Disabled without installation                                                                     |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| ![Separate team disable action](images/app-management/team-disable-before-phone.png) | ![Disabled while retaining no active install](images/app-management/team-disable-after-phone.png) |

[Desktop controls](images/app-management/team-disable-desktop.png) and
[renewed dependency confirmation](images/app-management/dependency-reapproval-phone.png).

## Requests

The **Requests** tile opens the existing Issues module in the selected workspace.
Enable the Issues capability using the existing app management tools and grant
requesters `issues.read` and `issues.write`. Operators need the Issues permissions
for the actions they perform, such as `issues.assign` and `issues.resolve`.

From **Submit a request**, signed-in staff can report a problem or request a
routine service. Include a client email when submitting on the client's behalf.
**My requests** shows the requester's status. Operators can use **Queue** to assign,
resolve, and record internal notes. New requests are scoped to the selected
workspace. Existing issue deep links retain their IDs.

After resolving a request with a client email, an operator can confirm the
recipient and send a completion summary. The existing background runtime sends
the summary via Resend and records its send status. Retry uses the same recipient,
summary, and provider idempotency key. Check delivery with the provider if the
retry window has expired. Client messages contain the operator's summary.
