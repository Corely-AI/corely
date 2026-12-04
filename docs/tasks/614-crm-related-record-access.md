# 614 — CRM related record access

## Implementation steps

1. Validate tenant ownership and consistent Party/deal links before creating communication drafts,
   logs and legacy messages. Reuse CRM repository ports and the Party public query port.
2. Require related-record grants when querying filtered activities and timelines. Revalidate
   linked records before reading their history.
3. Declare explicit grants for CRM server tools and propagate the authenticated user and workspace
   into application calls. Validate linked deals before contextual communication summarization.
4. Verify foreign records, missing grants, revoked access, disabled CRM and valid communication
   flows using disposable PostgreSQL fixtures.

## Verification

- API build passed. Two PostgreSQL integration scenarios passed for linked communication records,
  foreign record reads, permission changes with an existing session, and disabled CRM.
- The CRM tool unit check passed for declared permissions, revocation and app disablement.
- Local Docker API startup and health checks cover the built application against the disposable
  PostgreSQL database.

## Delivery

The broader access ticket also has sequence job work in PR #632. This branch is based on
development and covers related records and server-tool declarations. The user interface uses the
existing API routes and permission states, so visual evidence is not applicable.
