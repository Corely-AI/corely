# CRM CSV imports

Imports use the existing Party identities, Leads and Deals. They do not create a second customer
directory. CRM owns import orchestration; Party and CRM commands validate and write their records.
The API-hosted outbox runtime processes preview and apply batches. No separate worker is required.

## Using imports

Open CRM → Imports and upload a UTF-8 CSV with a unique header row. Choose People, Companies,
Leads or Deals. A file is limited to 1 MB, 1,000 data records and 50 columns. Comma, semicolon and
tab separators are supported; ambiguous detection requires an explicit separator. A source
filename must end in .csv. Quoted cells may contain separators and line breaks.

Map each column once. Select an explicit decimal and calendar-date format. Amounts convert
exactly to currency minor units; invalid dates and imprecise or out-of-range numbers become errors.
Related records use existing IDs the user can access; imports do not create related companies,
people or stages automatically. Deal creation accepts a mapped pipeline ID and otherwise uses
its default. Deal updates derive the pipeline from the matched record; a CSV cannot move an
existing Deal to another pipeline. Stage validation uses that same pipeline. People and Companies can map currently configured Party custom
fields. Lead/Deal custom-field definitions are not provided by this slice.

Choose record ID, normalized email/phone, or company website-domain evidence where supported.
Deals match by ID only. Skip/update policies use the first matching key within the file. Creating
duplicates requires selecting the create policy. Ambiguous existing matches are errors.
Protected, archived or merged source identities cannot be updated.

Preview makes no record changes. Review planned actions and row errors before explicitly
confirming. Apply rechecks matches and current records; changed preview targets become row errors.
Creating a sales identity assigns CONTACT and defaults to LEAD lifecycle classification.
Imported Leads remain NEW with source IMPORT. Custom values not mapped by the file are retained.

The [Corely CLI](corely-cli.md#crm-csv-imports) can upload, preview, confirm, and inspect jobs in a
selected workspace using the same import service.

Each successful row commits its owner command, audit, events and replay ledger together.
A failed row rolls back its record changes. Expected validation conflicts are reported as row
errors; transient failures retry without duplicating already committed rows. Completed rows are
retained when another row fails or when a user cancels the remaining work. Correct failed rows
in a new import. A stalled or blocked job may be resumed after authority is restored.

## Access and retention

Users need crm.imports.manage and CRM deal read/manage; Party destinations also require the
relevant Party read/manage permissions. Access is checked against the current active account,
membership, workspace and app enablement before upload, preview, confirmation, every row and
download. Saved tokens and event payloads do not supply current role authority.

Jobs and source/error artifacts are private to the initiating user in the tenant/workspace.
The underlying customer/sales records retain their existing tenant ownership. Document IDs use
the restricted CRM tabular prefix; generic document routes cannot bypass the import authorization.
Downloads are authenticated and have no public or presigned artifact URL.

Sources, samples, row plans and error files expire after 24 hours. An expiration event scrubs the
job and purges registered and staged artifacts plus all row versions. A tombstone and cleanup
retry prevent unfinished cleanup from allowing further row writes. The browser hides expired
source metadata even before cleanup delivery. Imported business records remain.

A user can have at most five unfinished imports per workspace. The 20-item history retains active
jobs so history rollover cannot hide them or bypass that cap. At most five preview versions are
retained per job. Error CSV files escape spreadsheet formula prefixes.

## Verification limits

See [ticket evidence](../tasks/622-crm-csv-import.md) for fresh checks. Background scheduler/lease
delivery must be validated in the final operational rehearsal; directly driving the same import
runner proves the import use case, not scheduling across API instances. Custom-field definition
changes are freshly validated but this slice does not establish a global schema-edit lock.
