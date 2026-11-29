# Expense lookup and draft approvals

The Expenses MCP pilot reads and writes through the same owner as Backoffice
Expenses. The verified workspace must have Expenses enabled. A current member
needs `expenses.read` to discover or run a lookup and `expenses.write` to
propose or apply a draft change. Remote clients also need the corresponding
delegated expense scope.

## Expense lookup

Use `expenses_list` with optional `status`, `fromDate` and `toDate`. Both
dates are inclusive calendar dates in `YYYY-MM-DD` format. The result lists
up to 10 expenses by descending expense date, creation time and identifier.
It includes each expense's ID, date, status, recorded currency and amount in
minor units, and a signed-in Backoffice source link. A retrieval timestamp
and a truncation flag apply to the result as a whole.

The lookup follows the Backoffice list's workspace visibility and omits
archived expenses. A visible submitted emailed expense can appear as an
expense summary. Pending receipt-inbox drafts and receipt attachments stay
within the [receipt inbox workflow](./incoming-expense-receipts.md). The
summary excludes merchant, supplier, employee, note, line and custom details.

## Approve a manual draft change

`expenses_propose_create_draft` accepts a merchant name, expense date, total
in minor units and currency. Category is optional.
`expenses_propose_update_draft` accepts an expense ID and at least one of the
same fields. The Backoffice approval shows the normalized proposed fields
and, for an update, the corresponding current values.

Use the approval link in the same workspace to review and confirm. Confirmation
rechecks access. Updates lock the record and check the revision captured during
preview. An archived, emailed, submitted, approved, rejected, paid, moved or
changed record cannot be edited through an existing approval. The successful
result links to the saved draft. A canceled or expired approval leaves the
expense unchanged.

The approval transaction commits the draft change, its audit and the replay
result together. A new draft also writes the existing expense-created outbox
event. A failed transaction rolls all of these back. Subsequent retries of the
same confirmed approval return its saved result.

The pilot writes manual drafts only. Receipt intake, status transitions and
reimbursement follow their existing Backoffice flows. If a workspace requires
additional fields for draft creation, enter the draft in Backoffice.

## Pilot controls

| Setting                                                                      | Effect                                                                                                                 |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CORELY_MCP_EXPENSE_READ_ENABLED`                                            | Enables expense lookup and the `expenses.read` remote OAuth scope. Defaults to `false`.                                |
| `CORELY_MCP_EXPENSE_WRITE_ENABLED`                                           | Enables manual draft proposals and confirmation when an approval epoch is set. Defaults to `false`.                    |
| `CORELY_MCP_EXPENSE_APPROVAL_EPOCH`                                          | Binds pending expense proposals to the current write configuration.                                                    |
| `BACKOFFICE_WEBMCP_ENABLED`                                                  | Enables browser MCP tools and confirmation of browser proposals.                                                       |
| `CORELY_REMOTE_MCP_TRANSPORT_ENABLED` and `CORELY_REMOTE_MCP_GRANTS_ENABLED` | Enable the remote transport and authorization. Approve the appropriate expense scopes on each registered pilot client. |

To roll back expense writes, turn off the write setting and change the approval
epoch before re-enabling it, so previously pending approvals stay expired.
Saved drafts remain visible through regular Backoffice permissions. The
invoice pilot has its own read, write and epoch controls.

## Verify on disposable PostgreSQL

Prepare a local database named `expense_mcp_test_<suffix>` using the checked-in
migrations. Set `EXPENSE_MCP_TEST_DATABASE_URL` to that database and run:

```sh
pnpm --dir services/api exec vitest run src/modules/expenses/__tests__/expense-mcp.int.test.ts
```

The Expenses suite verifies the permission policy, currency and date filters,
isolation, truncation, before and after preview, audit, outbox, transaction
rollback and concurrent stale-update handling. The shared approval suite
verifies confirmation, expiration and replay across transports.
