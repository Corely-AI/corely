# Finance document routing

Open **Route document** beside a supplier bill with an original or a receipt draft in the Finance Inbox. Use **Upload document** to add a file through the active app. Purchasing and Expenses still accept documents from their existing forwarding addresses and direct entry screens.

| Who paid                    | Result                                                                                                                                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A supplier is still owed    | A Purchasing supplier bill draft. An eligible bill from Purchasing stays in that existing draft.                                                                                                                                                                 |
| I paid personally           | A private employee claim draft with the original receipt. This choice requires Expenses, People, claim submission permission, and an active linked staff profile. A reviewer can assign an unassigned receipt in the Receipt Inbox before the employee confirms. |
| The company already paid    | A business expense draft. The Finance Inbox shows reconciliation after approval. Routing creates no payment request or claim.                                                                                                                                    |
| Unknown, disputed, or mixed | The original stays on hold until someone confirms the payer.                                                                                                                                                                                                     |

The routing form shows the original filename, type, and size, saved details from its owning draft, and missing fields. Edit details before confirming or continue in the existing owner form after handoff. Existing Purchasing and Claims extraction tools stay in their owner forms. The routing form works with AI disabled. An operator can select a supplier from the existing Purchasing supplier list. A suggested bill amount becomes a line only when there are no existing lines and a description is available. The owner form still controls tax, detailed lines, allocation and submission.

Direct receipt upload accepts PDF, PNG, and JPEG up to 2 MB. Native Purchasing import also accepts supported invoice XML and permits up to 10 MB. Existing forwarded attachments keep their owner limits. Personal claims accept PDF, PNG, or JPEG originals up to 3 MB. A repeat upload from the same signed-in user and workspace identifies the same receipt when it comes through the Finance Inbox upload form. Purchasing uses its existing workspace and content deduplication.

## API

- `GET /finance-inbox/documents/:kind/:id/routing` returns the authorized preview and revision. Source kinds are `VENDOR_BILL` and `RECEIPT_DRAFT`. Preview is read-only.
- `POST /finance-inbox/documents/:kind/:id/routing` requires the preview revision, a client-generated idempotency key, a payer choice, and the edited fields. The response has a state, payer, and an optional owner-qualified target. Retry the same body and key after an uncertain failure. Reload before issuing a new decision about a changed record.
- `GET /finance-inbox/documents/target/:kind/:id/source` resolves a routed owner record back to intake for callers who can see both records.
- `GET /finance-inbox/documents/:kind/:id/original` checks source visibility before returning a short-lived URL. Existing Purchasing and Claims original endpoints keep owner checks.
- `GET /finance-inbox/documents/expense/:id/original` returns the linked company-expense original after checking the Expense owner's workspace and permissions.

The authenticated tenant and workspace scope every read and write. The source owner stores the decision, version, current target reference and command replay in existing extension storage. A private Documents link reuses the already-stored bytes. Handoff, changes to any superseded draft, link registration, audit, and replay commit within the same database transaction. Concurrent requests serialize on the source. After handoff, the Finance Inbox lists the active owner record and drops the original receipt task. When the current target has been submitted, approved, paid, exported, or linked to an existing Purchasing order, the preview directs the operator to its owning correction workflow.

## Activation and recovery

The shared Finance Inbox and existing app access expose the workflow to authorized members. Each document uses the new path only after someone explicitly confirms a decision. There is no scheduled or retroactive routing. A workspace can start with one app and add the other app or People when needed. Continue using the existing inbox and owner forms alongside the routing form.

No schema migration is required. To pause adoption, remove the routing entry points and block routing confirmations while keeping the owner guards, routing journal, private links, and original downloads available. Resume with the existing records and revisions. Use the owning correction workflow for advanced records. Recover a failed draft handoff by retrying the command or reloading the preview to see whether it committed.
