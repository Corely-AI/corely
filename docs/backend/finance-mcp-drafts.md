# Backoffice MCP finance drafts

The finance pilot provides bounded, permission-checked summaries and proposals to create or edit
saved drafts. Each proposal opens a signed-in Backoffice review for the same account and
workspace. The review shows the proposed record before the user chooses **Save draft** or
**Cancel proposal**. Successful saves link to the draft in its owning app.

## Enable the invoice pilot locally

1. Configure the [WebMCP browser pilot](../frontend/backoffice-webmcp.md) or
   [remote MCP pilot](remote-daily-work-mcp.md). Set the Backoffice origin using
   `WEB_BASE_URL` or `CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN`.
2. Set `CORELY_MCP_INVOICE_READ_ENABLED=true` for lookup and
   `CORELY_MCP_INVOICE_WRITE_ENABLED=true` for proposals. Both switches default to off.
   Writes also require a deployment-specific `CORELY_MCP_INVOICE_APPROVAL_EPOCH`.
3. For an approved remote client, add an explicit registration `scopes` array with the grants
   the client may request, such as `["invoices.read","invoices.write"]`. A registration with
   no scopes retains `tasks.read`. The client requests each desired scope explicitly during OAuth.
4. Use a synthetic customer and a member of the selected workspace. Discovery and each call
   require Invoices enablement and `sales.invoices.read` for lookup or `sales.invoices.manage`
   for proposals and confirmation. Write scope lets the client propose changes for Backoffice
   confirmation.

The lookup accepts `status`, `dueFrom`, and `dueTo`. It returns a maximum of 10 invoices,
with number when assigned, status, due date, currency, amount due, source link and retrieval
time. Amounts are reported per invoice and per currency. The Invoices owner resolves the
customer, calculates tax and totals, and applies the draft rules. Backoffice uses the
tenant-shared customer catalog. Invoice records and drafts are scoped to the verified workspace.

## Approvals and rollback

Approval records bind the exact proposed input and the owner's precondition to the account,
workspace, operation, approval epoch and remote grant when applicable. The signed-in review
expires after five minutes. Confirmation rechecks access and open draft state. It locks and saves
the result, business mutation and audit event in one transaction. Retrying the same confirmation
returns the saved result. A cancellation clears the pending payload. Audit metadata contains
the actor, workspace, operation and record identifier.

To roll back invoice writes, switch `CORELY_MCP_INVOICE_WRITE_ENABLED` off and change the
approval epoch. Re-enabling writes uses the new epoch, so pending approvals from the earlier
rollout stay expired. Saved drafts remain available through normal invoicing. The browser and
remote transport switches can be disabled separately. Remote grants with eligible write scopes
can send up to 64 KiB so bounded draft line items fit the transport. The existing 8 KiB limit
applies to other connections.
