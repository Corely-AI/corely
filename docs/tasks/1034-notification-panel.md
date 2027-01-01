# 1034 Notification inbox and send notification screen

## Tracking and outcome

- Issue: [#1034](https://github.com/Corely-AI/corely/issues/1034)
- Branch: `1034-notification-panel`, PR base `development`
- Goal: people see new notifications from the bell, and Owners and Admins can send a message to workspace members.
- Scope exclusions: Web Push, native push, device registration, realtime streaming, email, and TruckerPoints driver, points, provider and voucher concepts.

## Reuse and plan

The existing Notifications module already owned the inbox records, the read API and delivery through the `notifications.intent` outbox event. The bell had been switched off. This change reuses all of that and adds the missing parts:

- Bell, panel and page share one inbox component with loading, error, empty and load-more states.
- One new table, `NotificationBroadcast`, holds a reviewed message and its exact recipients. Delivered counts come from the existing inbox records.
- One new permission, `notifications.broadcast`, covers sending and the send history.

Differences from the TruckerPoints module:

- One table instead of three, and one permission instead of separate send and history permissions.
- No message templates, provider audience or pasted user IDs.
- The ban on contact details in the message is not carried over, because the recipients are colleagues.

Behavior is documented in [Notifications](../features/notifications.md).

## Verification

Checked on 2027-01-01 on Windows, from `development` at `a9a78d6ce`, against a throwaway PostgreSQL 16 container with synthetic data. External email, AI and cloud queue providers were disabled.

| Command or manual check                                                           | Result and limits                                                                                                 |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `prisma migrate deploy` on an empty database                                      | All migrations applied                                                                                            |
| Permission grant in the migration                                                 | Owner and Admin receive it; an explicit Admin deny is kept; Staff and custom roles receive nothing                |
| API `vitest run src/modules/notifications` with `NOTIFICATIONS_TEST_DATABASE_URL` | 9 passed, including 6 PostgreSQL tests. 3 appointment delivery tests skipped (they use another database variable) |
| API `vitest run src/modules/identity/permissions`                                 | Passed                                                                                                            |
| Web `vitest run src/modules/notifications src/app`                                | 186 passed                                                                                                        |
| web-shared `vitest run src/layout`                                                | 34 passed                                                                                                         |
| `tsc --noEmit` in api, web, contracts, web-shared and web-features                | Passed                                                                                                            |
| ESLint and Prettier on changed files, `pnpm arch:check`                           | Passed                                                                                                            |
| `pnpm locales:check`                                                              | 11,137 errors before and after. The failure exists on `development`; this change adds none                        |
| `pnpm docs:check`                                                                 | Not verified: Mintlify crashes on this machine (exit code 3221225477). `docs-site` is unchanged                   |
| Running API: Staff and anonymous access                                           | 403 and 401 for history, review and send                                                                          |
| Running API: two simultaneous sends                                               | Same broadcast returned, one notification, no duplicate recipients                                                |
| Running API: another person's review, inactive recipient                          | 409 and 400                                                                                                       |
| Running API: delivery                                                             | Delivered to all 5 active members after the outbox drain. The suspended member received nothing                   |

The local API has no scheduler, so the check called the outbox drain endpoint that Cloud Tasks calls in a deployment. The Cloud Tasks wakeup itself was not exercised.

## UI/UX evidence

Checked in Chromium as Owner and Staff at 1280×800 and 375×812, mostly in English and German, with the phone panel also in Russian and Polish. The dark theme was checked on the inbox only. There was no sideways page scroll on the phone size and the phone bell is 44×44 px. Safari, Firefox and a screen reader were not tested.

| State                            | Evidence                                                                                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bell panel                       | [Desktop](1034-assets/bell-panel-desktop-light.png), [phone, German](1034-assets/bell-panel-mobile-de.png), [phone, Russian](1034-assets/bell-panel-mobile-ru.png)    |
| Inbox                            | [Light](1034-assets/inbox-desktop-light.png), [dark](1034-assets/inbox-desktop-dark.png), [phone, German](1034-assets/inbox-mobile-de.png)                            |
| Inbox loading, error and empty   | [Loading](1034-assets/inbox-loading-desktop-light.png), [error](1034-assets/inbox-error-desktop-light.png), [empty](1034-assets/inbox-empty-desktop-light.png)        |
| Choose people and confirm        | [Choose](1034-assets/send-selected-desktop-light.png), [confirm](1034-assets/send-confirm-desktop-light.png), [phone, German](1034-assets/send-confirm-mobile-de.png) |
| Recent sends                     | [Desktop](1034-assets/send-history-desktop-light.png), [phone, German](1034-assets/send-history-mobile-de.png)                                                        |
| No permission                    | [Staff](1034-assets/send-denied-desktop-light.png)                                                                                                                    |
| Long message in full             | [Desktop](1034-assets/inbox-long-message-desktop-light.png), [phone panel](1034-assets/bell-panel-long-message-mobile.png)                                            |
| Selected person no longer active | [Desktop](1034-assets/send-inactive-person-desktop-light.png)                                                                                                         |
| Permission check failed          | [Desktop](1034-assets/send-access-error-desktop-light.png)                                                                                                            |

Review follow-up, also checked in the browser: the form is locked while a message is being sent, and a failed **Mark all as read** keeps the unread count even when the refresh fails too.

Interactions checked: opening a row marks it read and goes to its screen, load more, mark all as read, Escape returns focus to the bell, retry after an error, editing discards a review, and Recent sends changes from Sending to Delivered without a reload. After a review the focus is on **Keep editing**, so a repeated Enter cannot send.

UI/UX review on 2027-01-01, measured in Chromium in light and dark themes:

- The panel takes focus when it opens. Before, pressing Enter twice on the bell marked everything as read.
- Status icons and the unread dot have at least 3:1 contrast. The bell badge and the small text in a row have at least 4.5:1.
- Warnings and urgent notifications are named in the row text for screen readers.
- The unread dot is a visible button with a 44×44 px target. It shows a check on hover and keyboard focus.
- On phones **Mark all as read** on the page is an icon button, so the first notification starts at 309 px instead of 361 px in German.
- Unread rows have a light tint, and the Unread tab is kept in the URL as `?status=unread`.

The loading, error, empty and send screenshots predate this review and show the earlier badge color.
Open from the review: the bell opens the same list on the Notifications page, rows show no exact time, and the empty state does not use the shared component.

Code review follow-up on 2027-01-01, checked in Chromium unless noted:

- A read change made offline is saved with the offline cache and sent when the connection returns. Before, it stopped the whole cache from being saved.
- The inbox ignores lists that an older version left in the offline cache (unit test).
- Recent sends refreshes every 3 seconds for two minutes after a send, then every 30 seconds (unit test).
- Sending is hidden in a tenant admin session, where the API rejects it (unit test).
- Focus returns to the title when the confirmation closes, and stays in the list after a row is marked read.
- Enter in the people search no longer submits the form (unit test).

## Impact and remaining work

- The migration adds one table and inserts permission grants. It changes no existing rows. Older API versions ignore both, so the application can be rolled back without reverting the migration.
- The web app polls the inbox every 30 seconds. When a notification appears also depends on when the background runtime delivers it.
- If a delivery fails permanently, the broadcast stays at **Sending**. There is no Failed status.
- Translations other than English were not reviewed by native speakers.
- Deployment is not part of this ticket.
