# Customer invoice issuance and corrections

Invoices owns outgoing customer invoices. Corely subscription charges remain in
Billing. Party supplies the customer billing snapshot, and Tax determines and
snapshots the supported tax treatment. An Accounting chart of accounts is
optional for issuing customer invoices.

## Issue a draft

Invoice lines, including lines copied from quotes or calculated from project time,
accept positive fractional quantities and nonnegative integer prices in cents.
Drafts and issued invoices use the same line totals, rounded to the nearest cent
with half cents rounded up. The subtotal can be at most 2,147,483,647 cents.
Use a supported currency with two minor-unit digits.

Enter the service date or period separately from the invoice date. Drafts save
it as calendar dates and can clear it before issuing. Issuance preserves the
reviewed dates. A new PDF prints the saved date or range when present. Earlier
invoices with no stored period have no service-date entry on a new render.

Time-derived line amounts are calculated from the tracked whole seconds and the
hourly rate in cents. A monthly draft fixes the customer, currency, and line
items while it reserves the time entries. Notes, terms, dates, and payment
settings remain editable. Cancel the unissued draft to release and correct its
source entries, then create a new draft.

Issuance resolves the Tax profile effective on the invoice date, or the
issuance date when the draft has no invoice date. It checks the tenant profile
first and uses the configured workspace profile when the tenant has none.
The currency and any explicit
issuer country must match the profile. Initial coverage uses the German tax
pack for domestic standard VAT and small business treatment. A missing or
unsupported profile, a mismatched currency or issuer, and known cross-border
cases block issuance. Check the buyer's billing country before issuing.

The invoice keeps the committed number, billing details and tax snapshot on
retry. Tax comes from the owning pack and the snapshot retains its rounding
method and computed totals. Newly rendered PDFs use the committed totals,
display the exact VAT percentage when all lines share one rate, and show the
VAT amount without a single percentage when rates differ. When the invoice has
a saved issuer snapshot, the PDF uses only that snapshot for issuer details.
Older invoices without tax or issuer snapshots still use their respective
fallbacks. When the saved issuer is missing a country, the renderer can use the
linked legal entity's country, or the workspace legal entity's country when the
invoice has no linked entity, for legacy VAT and currency formatting. The
fallback excludes small-business and VAT-exempt profiles.

Accounting's existing stock-cost workflow applies
when Accounting is configured and the invoice draws on recognized inventory.
Stock-tracked quantities must be whole numbers.
Issuance consumes the allocated lots even when their cost is zero or missing.
Inventory records that consumption in the issuance transaction. An exact
archived product ID or code blocks issuance. A plain reference matching an
archived ID can still resolve to an active product by code. An explicit
`[product:ID]` reference always identifies the specified product.

## Correct an issued invoice

1. Open the unpaid invoice and cancel it using the existing invoice action.
   The original retains its number, notes, terms, line items, tax snapshot and
   delivery timestamp. Cancellation records the actor, time and any supplied
   reason in the audit log.
2. Choose **Create correction draft** on the canceled invoice. The editable
   draft copies the customer and line items, links to the original, and starts
   with a new invoice date. Review the details before choosing **Issue invoice**.
3. Use **View original invoice** on the correction to open the canceled
   record. Only one linked correction can be issued per original. Correct a
   later mistake from the latest canceled invoice in the chain.

API clients can create the linked draft through `POST /invoices` by providing
`correctsInvoiceId` along with the normal draft fields. The source invoice must
belong to the current workspace. Omit `servicePeriod` to carry forward the
original dates, pass a revised period to replace them, or pass `null` to clear
them on the correction draft. Existing create, issue and cancel permissions apply
independently. Invoices with a payment, recorded stock consumption, or a
stock-cost journal entry require a specialist correction workflow.

The list's delete and bulk delete actions cancel and hide the invoice while
preserving its original fields and direct link. Ordinary cancellation keeps
the invoice in the list. Regenerating a class billing run hides the canceled
predecessor. Older hidden invoices retain their visibility behavior.

The linked draft covers the local invoice record. An already delivered invoice
may need separate customer notification or an accountant-directed correction.
Queued delivery checks for cancellation before handing a message to the provider.
Review jurisdiction, document format, export and accountant handoff with a
specialist before extending the supported scope.

## Backoffice MCP pilot

The invoice lookup applies the existing workspace list visibility and
`sales.invoices.read` permission. It orders by creation time and invoice ID
and returns up to ten results with the existing invoice balance, currency,
due date and a link to the protected invoice detail. Due-date bounds are
inclusive and exclude undated invoices when applied. Undated and unnumbered
drafts remain visible in unfiltered requests.

Draft creation and editing use the existing Invoice commands and
`sales.invoices.manage`. Customer references follow the existing Party
catalog. Customers are shared across the tenant's workspaces, while invoices
belong to the selected workspace. A reference from another tenant fails.

The draft preview uses the same calculation and validation as the saved
draft. Confirmation checks the exact normalized command, the invoice revision
for an edit, and the proposed draft values inside the approval transaction.
If the target or calculated result changes, the user must review a new
proposal. The write tool supports customer references, currency, dates and up
to 25 lines. Availability is controlled by both the transport and the invoice
MCP pilot configuration.

## Deploy and roll back

Pause invoice writes and drain in-flight invoice commands and deliveries before
running the migrations and deploying the updated API and background workers.
Resume traffic and job processing after all invoice writers run the updated
code. Apply the same fence during rollback and retain the additive schema and
index. Keep invoice writes paused if rolling back to code that cannot enforce
revision checks, read fractional draft quantities, or preserve invoice list
visibility and lot consumption. Before the first updated writer runs, verify
that the correction index exists and is valid.

Apply the additive service-period migration before starting updated Invoice
writers and PDF workers. Roll back application code with the service date
columns in place. Keep correction creation and PDF renders for invoices with
saved service dates on compatible code, or pause the affected routes and render
jobs until that code is restored. Verify that a correction created without a
service period retains the original dates before resuming.

During rollback, identify persisted invoices with an issuance timestamp and a
populated fractional line quantity (`InvoiceLine.draftQuantity`), including
invoices since canceled. Older readers may use the rounded legacy `qty` and show
the wrong quantity or amount. Keep invoice writes, customer invoice reads, PDF
generation, and queued or retried delivery for those records on compatible code.
If they cannot be routed separately, keep the affected traffic and jobs paused
until a compatible build is restored. Before resuming, verify the quantity, line
amount, and total against a persisted issued fractional invoice and its tax
snapshot.

The index is built concurrently in its own migration. If the build is
interrupted, inspect `pg_index.indisvalid` and the migration record. If duplicate
issued corrections caused the failure, reconcile the records with the invoice
owner. With writers still fenced, drop an invalid index with
`DROP INDEX CONCURRENTLY billing."Invoice_one_issued_correction_per_original"`
outside a transaction. If the index is absent or was dropped, mark the failed
`20261128121000_invoice_correction_unique_index` migration rolled back with
`prisma migrate resolve --rolled-back` and rerun the deployment migration. If the
index is valid and matches the checked-in definition, mark the failed migration
applied with `prisma migrate resolve --applied`.
