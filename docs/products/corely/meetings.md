# Corely Meetings implementation decision

On 1 January 2027 the maintainer directed implementation of
[Meetings #1058](https://github.com/Corely-AI/corely/issues/1058) through separate
PRs for its three children. This bounded exception covers only
[meeting records with participants and an agenda](https://github.com/Corely-AI/corely/issues/1059),
[decisions and follow-up actions as employee Tasks](https://github.com/Corely-AI/corely/issues/1060),
and [decision search and reviewed minutes drafts](https://github.com/Corely-AI/corely/issues/1061).
It does not validate demand. No customer or pilot evidence was collected: how
often teams lose decisions or follow-up, how often they meet and what their
current tool lacks remain **unverified**. Meetings stays outside the launch
package, ships disabled by default and has no approved pilot or rollout.
[REL-04 / #334](https://github.com/Corely-AI/corely/issues/334) covered the eight
P2 epics only and does not decide this app.

## Decisions taken before adding records

**Shared feature, not a standalone app.** The
[catalog](app-catalog.md) recommends a lightweight feature first. Meetings is
delivered as one small domain module inside the API and Backoffice. It has no
service, database schema, frontend deployment, task store or file store of its
own. It does carry a manifest entry, because a manifest is the platform's only
switch for tenant enablement, permissions and the menu. That entry is
`defaultEnabled: false` and depends on People.

**Name: `team-meetings`.** "Meeting" already means three other things in the
repository: Booking's appointment meeting links, CRM meeting facts and the
OpenBuk day agenda. The shared UI folder `packages/web-features/src/modules/meetings/`
holds the appointment cards. The module, its contracts, routes and storage
therefore use `team-meetings`, and none of those three is changed. The permission
keys are `meetings.participate` and `meetings.manage`, because the shared catalog
allows no hyphen in a key.

**Storage: extension storage.** Meeting records live in tenant-scoped `ext.kv`
(moduleId `team-meetings`) through `@corely/data`, following the
[persistence policy](../../architecture/DATABASE_PERSISTENCE_STRATEGY.md) for
small modules. No table, schema or migration is added. A workspace keeps at
most 2,000 meetings; a larger history needs a dedicated store and a separate
decision.

## Ownership

Meetings owns the meeting record, its participants list and its agenda.
People owns staff profiles; a meeting stores staff ids only. Knowledge owns
procedures and Documents owns files; an agenda item stores an identifier and
each owner decides on every read whether the reader may open the target. Tasks
owns every follow-up task, its status, assignee and due date. See the
[module description](../../backend/team-meetings.md).

Not in scope: video conferencing, recording or transcription, calendar
scheduling and invitations, room booking, a second task owner, customer
appointments, importing meetings from Google Calendar, and any attendance
score, speaking-time measure or per-person ranking.
