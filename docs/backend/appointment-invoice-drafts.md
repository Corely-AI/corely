# Appointment invoice drafts

On the new invoice page in Backoffice or focused Invoice, choose **Draft from appointment**.
Select the date in the booking studio's time zone, select the source appointment, and choose the
billing customer. A workspace owner or admin with invoice management permission can see completed
OpenBuk appointments and confirmed appointments whose scheduled time has ended. The reviewer
must confirm that the work was performed and that the charge is billable. For an appointment with
a linked customer record, the billing customer must match. Guest bookings involve a separate
explicit customer selection.

The booking price is available for reference. Enter the full agreed amount before tax in the
booking currency. Corely saves a draft with one service line, the date of service, and the booking
reference. Review and issue that draft using the normal invoice flow. The existing Tax engine
determines tax using the configured profile at issuance. These service-only lines do not allocate
inventory. Manual invoices and project-time invoices remain available through their existing flows.

**Suggest wording** optionally proposes a description from the selected service name. It offers
wording from a fixed set with the source reference visible, and the user chooses whether to apply it.
The suggestion has no effect on the recipient, charge, tax, payment settings, or invoice status.
The draft can be created with an operator-written description when the assistant is disabled or
unavailable.

An appointment reserves one full charge across the workspace. Concurrent draft attempts compete for
the same reservation. Canceling an unissued draft releases it for a new review. Canceling after
issuance keeps the reservation and uses the existing invoice correction workflow. Partial billing
and issuing another invoice from the same appointment are outside this flow. If an appointment
changes after review and before issuance, cancel the draft and review the current appointment.

The source read and revalidation stay with Booking. Invoices stores the source ID on the invoice
and the reviewed version in its existing extension storage. That reservation, the retry receipt,
the invoice and the actor audit commit together. The request key is scoped to the user and source.

## Deploy and roll back

Keep appointment draft creation unavailable until every invoice writer runs a build that checks the
reservation and reviewed appointment version at issuance and protects source-linked draft fields.
An older build can edit or issue an existing appointment draft without these checks.

1. Use the [invoice write pause and drain procedure](invoice-lifecycle.md#deploy-and-roll-back).
   Pause invoice mutations from both clients, API callers and tools. Pause new background invoice
   writes and let in-flight commands and jobs finish before changing revisions.
2. Deploy the compatible API and its background runtime. Before restoring traffic, verify in a
   test workspace that the build rejects changes to linked draft fields and rejects issuance after
   the reviewed appointment changes. Confirm that the rejected issuance retains its reservation.
3. Restore writes and expose **Draft from appointment** once every revision that can receive
   invoice commands or execute invoice jobs runs the compatible code.

For rollback, first pause and drain the same writers. Inventory persisted invoices with
`sourceType = "appointment"` by workspace, including drafts that existed before the rollback.
Keep those records on an API that enforces the source checks or keep them read-only. Where routing
cannot reliably separate linked invoices, keep invoice writes paused for the affected workspaces,
including background writes. If the pause cannot be scoped by workspace, keep the full invoice
write pause.

If a draft needs to be released, cancel it on a compatible build after the invoice owner reviews it.
Keep invoice history, issued reservations, and retry receipts in storage. Restore write access to
linked invoices after a compatible build is in place and the source checks pass again.
