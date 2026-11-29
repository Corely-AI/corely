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
