# Classes Module

Bounded context for tutoring group classes, sessions, attendance, and monthly billing.

## API Overview

Base path: `/classes`

### Class Groups

- `GET /classes/class-groups` list with standard params `q`, `page`, `pageSize`, `sort`, `filters`
- `POST /classes/class-groups` create (idempotent)
- `GET /classes/class-groups/:id` get
- `PATCH /classes/class-groups/:id` update (including `status`)

### Sessions

- `GET /classes/sessions` list (filters: `classGroupId`, `dateFrom`, `dateTo`, `status`)
- `POST /classes/sessions` create (idempotent)
- `POST /classes/sessions/recurring` create recurring (idempotent; dedupes by `classGroupId+startsAt`)
- `GET /classes/sessions/:id` get
- `PATCH /classes/sessions/:id` update

### Enrollments

- `GET /classes/enrollments` list (filters: `classGroupId`, `studentClientId`, `payerClientId`, `isActive`)
- `POST /classes/enrollments` upsert (idempotent)
- `PATCH /classes/enrollments/:id` update

### Attendance

- `GET /classes/sessions/:id/attendance`
- `PUT /classes/sessions/:id/attendance` bulk upsert (idempotent)

### Billing

- `GET /classes/billing/preview?month=YYYY-MM`
- `POST /classes/billing/runs` create billing run + invoices
- `GET /classes/billing/runs/:billingRunId/send-progress/stream` SSE send-progress stream
- `POST /classes/billing/runs/:id/lock` lock a billing month

## CLI access

A signed-in Corely CLI session can use the program, class group, session, enrolment, attendance,
milestone and resource routes with the user's own permissions (`corely classes --help`). The
Backoffice proxy forwards an exact list of those routes and methods. Settings, billing, billing
plans, invoice generation and applications are not forwarded, and their controllers
(`classes-billing.controller.ts`, `classes-applications.controller.ts`) refuse a CLI session
themselves. Every signed-in classes route needs the Classes app to be enabled for the tenant.
`corely classes students` uses the Party module's student routes (`/customers/students`), not a
classes route. The program, class group, session, enrolment, attendance, milestone and resource
writes that take a retry key go through `helpers/keyed-write.ts`: records, audit entry, events and
retry result are saved in one
transaction, requests with one key run one at a time, and a key applies within the workspace.
See the
[Corely CLI guide](../../../../../docs/backend/corely-cli.md#classes).

## Billing Rules

- Billable amount per student = **count of billable attendances for DONE sessions** × **price per session**.
- Price per session resolution:
  1. Enrollment `priceOverridePerSession` (if set)
  2. ClassGroup `defaultPricePerSession`
- Attendance billable defaults:
  - `PRESENT` → billable
  - `MAKEUP` → billable
  - `ABSENT` → not billable
  - `EXCUSED` → not billable
- Month boundaries computed in `Europe/Berlin` timezone, sessions stored as UTC.
- When a month has a billing run in `INVOICES_CREATED` or `LOCKED`, session/attendance edits are blocked.

## Internal Background Endpoint

Cloud Scheduler or Cloud Tasks trigger billing runs via an internal endpoint secured by `x-service-token`.

- `POST /internal/classes/billing/runs`
  - Headers: `x-tenant-id`, `x-workspace-id`, optional `x-service-token`, optional `Idempotency-Key`
  - Body: `{ "month": "YYYY-MM", "createInvoices": true, "sendInvoices": false }`

Background runtime config (env):

- `API_BASE_URL`
- `WORKER_API_SERVICE_TOKEN`
- `CLASSES_BILLING_RUN_ENABLED`
- `CLASSES_BILLING_RUN_TIME` (default `02:00`)
- `CLASSES_BILLING_RUN_TIMEZONE` (default `Europe/Berlin`)

## Idempotency Keys

The module accepts `Idempotency-Key` or `X-Idempotency-Key` headers on all write routes.

- `POST /classes/class-groups`: `classes.class-group.create`
- `POST /classes/sessions`: `classes.session.create`
- `POST /classes/sessions/recurring`: `classes.session.recurring.create`
- `POST /classes/enrollments`: `classes.enrollment.upsert`
- `PUT /classes/sessions/:id/attendance`: `classes.attendance.bulk-upsert`
- `POST /classes/billing/runs`: `classes.billing.run.create`
  - Default key if none supplied: `tenantId:YYYY-MM`
  - Per-invoice idempotency: `tenantId:YYYY-MM:payerClientId` (stored in `ClassBillingInvoiceLink`)
