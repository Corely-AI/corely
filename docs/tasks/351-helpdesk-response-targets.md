# 351 — Simple response target and support follow-up (HELP-03)

## Tracking and outcome

- Issue and parent: [#351](https://github.com/Corely-AI/corely/issues/351), parent
  [EP-HELPDESK / #294](https://github.com/Corely-AI/corely/issues/294). Builds on
  [#350](350-helpdesk-queue-replies.md).
- Branch and PR base: `294-helpdesk-internal-support-queue` → `development` (shared).
- Promotion gate: bounded maintainer exception; demand **not validated**. See
  [#349](349-helpdesk-support-function-intake.md#promotion-gate).

## Clock policy

One clock per ticket: **time to first response**.

- Starts at submission, and again at each reopen.
- Stops at the first requester-visible support reply or at resolution, whichever is
  first. Internal notes do not stop it.
- Measures elapsed time in UTC. There is no business-hours calendar and no timezone
  setting, so the same instants give the same result everywhere.
- Never pauses, including in the waiting status. A ticket only reaches waiting after
  support has acted, so the first-response clock has normally stopped by then.
- Target length: `responseTargetHours` per workspace (default 24, 1–720), stored in
  `ext.kv`. Changing it affects clocks that start afterwards.
- States: pending, overdue, met, missed.

It is an internal target. It is not a contractual SLA and the screens say so.

## Reminder

- When a clock starts, a `helpdesk.ticket.response-due` outbox event is written in the
  same transaction with `availableAt` set to the due time.
- The handler re-reads the ticket. It does nothing if the ticket was answered,
  resolved, closed, or the clock was restarted since the event was written. That is
  how resolution cancels an obsolete reminder; no event is deleted.
- At most one reminder per clock: the notification dedupe key is
  `helpdesk.response-due:<ticket>:<clockStart>`, so an outbox redelivery sends nothing
  new.
- The reminder goes to the assignee only. **An unassigned overdue ticket notifies
  nobody**; it shows as overdue in the queue and the report.

## Follow-up links

An agent links an operational request (approval) or a task to the ticket
([#350](350-helpdesk-queue-replies.md)). Helpdesk only stores the reference. It never
approves a request or completes a task; resolving the ticket leaves both untouched. A
link to a record the agent cannot read is refused.

## Report

`GET /support/report` gives, for a period: tickets opened (total and by category),
tickets resolved, first responses within and after the target, tickets still waiting
within the target and overdue, and the median first-response time. It also gives a
snapshot of open, overdue and unassigned tickets now. Every figure is computed from
ticket rows. There are no per-agent figures and no scores.

## Verification

See [#349](349-helpdesk-support-function-intake.md#verification-for-the-whole-change).
Clock-specific tests: due time, met/missed/overdue states, restart on reopen, note
does not stop the clock, reminder skipped after reply or resolution, reminder replay,
refused link to an unreadable request, report figures.
