# 350 — Queue assignment, replies and resolution history (HELP-02)

## Tracking and outcome

- Issue and parent: [#350](https://github.com/Corely-AI/corely/issues/350), parent
  [EP-HELPDESK / #294](https://github.com/Corely-AI/corely/issues/294). Builds on
  [#349](349-helpdesk-support-function-intake.md).
- Branch and PR base: `294-helpdesk-internal-support-queue` → `development` (shared
  with #349, #351 and #352).
- Promotion gate: bounded maintainer exception; demand **not validated**. See
  [#349](349-helpdesk-support-function-intake.md#promotion-gate).

## What was built

- Queue: holders of `helpdesk.queue.manage` list all tickets of the workspace and
  filter by status, open/closed, category, priority, assignee (me, unassigned, a
  person), overdue and text. Text search matches title and description only, never
  messages, so internal notes cannot surface in a search result.
- Commands: assign, set priority, change status. Each carries the ticket `version`;
  a stale version is refused with `409 Helpdesk:STALE_VERSION` and changes nothing.
  Statuses: new, in progress, waiting, resolved, closed, reopened, with an explicit
  transition table in `support-ticket.rules.ts`. An assignee must hold
  `helpdesk.queue.manage` at the time of assignment.
- Messages: a reply is visible to the requester; an internal note is not. Notes are
  the default visibility in storage. The requester's detail query loads replies only;
  notes are excluded in the repository query, not filtered afterwards. Notes never
  notify anyone and never change the ticket row.
- History: every command and message writes an activity row and an audit entry in the
  same transaction. Resolving and reopening keep all earlier rows. The requester sees
  status history without internal entries.
- Links: an agent can reference a task or an operational request. The link is stored
  in `ext.entity_link`; nothing is copied. On read, each link is checked through its
  owner (`EmployeeTasksUseCase`, `OperationalRequestsUseCase`). A record the viewer
  cannot read is shown as unavailable without its title.
- Retries: messages and submissions use deterministic ids from the idempotency key, so
  a retry returns the first result and sends no second notification. Notifications are
  in-app only with fixed titles and no ticket text.
- Access is resolved on every request. Removing a permission or disabling the app
  takes effect on the next call.

## Not built

- **Asset links.** The acceptance text lists asset references as optional. No Assets
  owner exposes a read check that Helpdesk could call, so asset links are left out.
- Email notifications.

## Verification

See [#349](349-helpdesk-support-function-intake.md#verification-for-the-whole-change).
Queue-specific tests: note versus reply visibility for requester and agent, stale
version on concurrent assignment (unit and PostgreSQL), reopen keeps history, replayed
reply sends one notification, revoked permission, link masking and unlink.
