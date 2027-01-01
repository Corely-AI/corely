# Notifications Module

The Notifications module provides a robust system for delivering in-app alerts and updates to users. The web app refreshes the inbox by **polling**, backed by persistent database storage and an asynchronous background pipeline for event processing. Owners and Admins can also [write a message to workspace members](#6-sending-a-notification).

## 1. Overview

The system is designed to handle high-throughput notification generation without impacting user-facing API performance. Notifications are generated asynchronously by background processing and stored in a central `Notification` table, with per-recipient tracking in `NotificationRecipient`.

### Key Features

- **In-App Inbox**: Persistent storage of notifications.
- **Bell and panel**: Unread badge in the sidebar and the mobile header, refreshed every 30 seconds.
- **Send notification**: A reviewed message from an Owner or Admin to workspace members.
- **Read Tracking**: Per-user read status explicitly tracked.
- **Idempotency**: Deduplication keys prevent duplicate alerts from retried jobs.
- **Scalability**: Decoupled generation (background processing) from consumption (API).

---

## 2. Architecture

The flow consists of three main stages: **Emission**, **Processing**, and **Delivery**.

### Flow Diagram

1. **Trigger**: Any service emits a `NotificationIntent` event to the Outbox.
2. **Processing**: The `OutboxPollerService` picks up the event.
3. **Handler**: `NotificationIntentHandler` processes the intent:
   - Creates a unique `Notification` entry (deduplicated by `dedupeKey`).
   - Fan-out: Creates `NotificationRecipient` entries for all targeted users.
4. **Delivery**: The web app polls `GET /notifications` and `GET /notifications/unread-count`.

---

## 3. Data Model

The schema is optimized for querying a user's inbox and unread count efficiently.

### `Notification`

Stores the content of the notification. De-duplicated by `[tenantId, workspaceId, dedupeKey]`.

- **id**: UUID
- **type**: Event type (e.g., `invoice.due`, `export.completed`)
- **severity**: `info` | `warning` | `critical`
- **title**: Short summary
- **body**: Detailed message (optional)
- **resource**: JSON linking to the entity (e.g., `{ module: "invoices", id: "123" }`)
- **data**: Arbitrary JSON payload
- **dedupeKey**: Unique key for idempotency

### `NotificationRecipient`

Links a notification to a specific user and tracks read status.

- **userId**: The recipient
- **readAt**: Timestamp when read (null = unread)
- **notificationId**: FK to `Notification`

---

## 4. Backend Implementation

### Background Producer

The background runtime handles the heavy lifting of creating notifications.

**Emitting a Notification:**
Inject `NotificationEmitterService` and call `emitIntent`:

```typescript
// In your service/runner
constructor(private readonly notifications: NotificationEmitterService) {}

async notify() {
  await this.notifications.emitIntent({
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    recipientUserIds: ["user-1", "user-2"],
    type: "invoice.overdue",
    severity: "warning",
    title: "Invoice #1024 is overdue",
    dedupeKey: "invoice-ovd-1024", // Prevents duplicates
    resource: {
      module: "invoices",
      entityType: "invoice",
      entityId: "1024"
    }
  });
}
```

### API (Consumer)

The API provides endpoints for the frontend to consume.

- `GET /notifications`: List notifications (filterable by `status=unread`).
- `GET /notifications/unread-count`: Get the count of unread items.
- `PATCH /notifications/:id/read`: Mark a single notification as read.
- `POST /notifications/mark-all-read`: Mark all as read.
- `/notifications/broadcasts`: Send a message to members. See [Sending a notification](#6-sending-a-notification).

---

## 5. Frontend Integration

The web module is `apps/web/src/modules/notifications`. It uses `notificationsApi` from `@corely/web-shared`.

| Entry point           | What it shows                                                                |
| --------------------- | ---------------------------------------------------------------------------- |
| Bell                  | Unread badge (capped at `9+`) and a panel with the inbox                     |
| `/notifications`      | All and Unread tabs, load more, mark all as read                             |
| `/notifications/send` | Compose, review and send, plus Recent sends. Needs `notifications.broadcast` |

- `useNotificationInbox(status)` loads pages of 20. `useUnreadNotificationsCount()` drives the badge.
- Both refresh every 30 seconds and on window focus. The web app does not open an SSE stream.
- The page keeps the Unread tab in the URL as `?status=unread`.
- Query keys include the active workspace, so switching workspaces never shows another inbox.
- Marking as read updates the screen first and reconciles with the API afterwards. The inbox and count do not refresh while a change is pending.
- Opening a notification follows `resource.url`. Producers must set an internal route or leave it empty.

---

## 6. Sending a notification

Sending has two steps, so the sender confirms the exact number of recipients:

1. `POST /notifications/broadcasts/review` checks the message, resolves the active workspace members and stores a draft with that exact recipient list. The draft is valid for 15 minutes and only for its author.
2. `POST /notifications/broadcasts/:id/send` claims the draft once and writes an audit entry and a `notifications.intent` outbox event in the same transaction. Repeating the request returns the original broadcast and sends nothing new. An expired review returns `409`.

`GET /notifications/broadcasts` lists what was sent in the workspace, with delivered and total recipients.

- All three routes require `notifications.broadcast`. System Owner and Admin roles have it by default; existing tenants receive it through the migration. Custom roles need an explicit grant. A platform admin in a tenant admin session cannot send, because only workspace members can.
- A message goes to everyone in the workspace or to at most 500 selected active members. The title has at most 80 characters and the message 500.
- The sender chooses a named destination (dashboard, Apps or account settings). The server owns the routes, so a message cannot carry a link.
- A broadcast shows **Sending** until the background runtime has delivered it. A delivery that fails permanently also stays at **Sending**; check the outbox event in that case. Recent sends refreshes every 3 seconds for two minutes after a send, then every 30 seconds.
- A sent message cannot be recalled. Only the in-app inbox is used: there is no email, Web Push or native push.

Broadcasts are stored in `platform."NotificationBroadcast"`. Unsent drafts are removed when their author starts a new review after they expire.

---

## 7. Future Improvements

- **Email/Push Channels**: Extend `NotificationIntent` to support `channels: ['in-app', 'email']`.
- **User Preferences**: Allow users to opt-out of specific notification types.
- **Actionable Notifications**: Add buttons directly to the notification body.
- **Grouping**: Group similar notifications (e.g., "5 invoices updated").
