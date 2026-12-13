import type { PermissionGroup } from "@corely/contracts";

export const EXPENSE_CLAIM_PERMISSIONS = {
  submit: "expenses.claims.submit",
  review: "expenses.claims.review",
  settings: "expenses.claims.settings",
  bookkeeping: "expenses.claims.bookkeeping",
} as const;

// Submitting an own claim is an ordinary staff grant. Reading other employees' claims and
// receipts is sensitive, so it is never granted to Staff or Read-only by default.
export const expenseClaimPermissions: PermissionGroup[] = [
  {
    id: "expense-claims",
    label: "Expense claims",
    permissions: [
      {
        key: EXPENSE_CLAIM_PERMISSIONS.submit,
        group: "expense-claims",
        label: "Submit own expense claims",
      },
      {
        key: EXPENSE_CLAIM_PERMISSIONS.review,
        group: "expense-claims",
        label: "Review employees' expense claims and receipts",
        danger: true,
      },
      {
        key: EXPENSE_CLAIM_PERMISSIONS.settings,
        group: "expense-claims",
        label: "Choose expense claim reviewers and limits",
        danger: true,
      },
      {
        key: EXPENSE_CLAIM_PERMISSIONS.bookkeeping,
        group: "expense-claims",
        label: "Record reimbursements and export approved expense claims",
        danger: true,
      },
    ],
  },
];

export const EXPENSE_CLAIM_PERMISSION_KEYS = expenseClaimPermissions.flatMap((group) =>
  group.permissions.map(({ key }) => key)
);
