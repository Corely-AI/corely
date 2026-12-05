import type { PermissionGroup } from "@corely/contracts";

export const accountingPermissions = {
  read: "accounting.ledger.read",
  manage: "accounting.ledger.manage",
  post: "accounting.ledger.post",
  period: "accounting.period.manage",
  setup: "accounting.setup.manage",
  approveOpening: "accounting.opening.approve",
} as const;

export const accountingPermissionGroups: PermissionGroup[] = [
  {
    id: "accounting",
    label: "Accounting",
    permissions: [
      {
        key: accountingPermissions.read,
        group: "accounting",
        label: "View accounting books",
        danger: true,
      },
      {
        key: accountingPermissions.manage,
        group: "accounting",
        label: "Manage draft journals and ledger settings",
      },
      {
        key: accountingPermissions.post,
        group: "accounting",
        label: "Post and reverse accounting journals",
        danger: true,
      },
      {
        key: accountingPermissions.period,
        group: "accounting",
        label: "Close and reopen accounting periods",
        danger: true,
      },
      {
        key: accountingPermissions.setup,
        group: "accounting",
        label: "Set up accounting ledgers",
        danger: true,
      },
      {
        key: accountingPermissions.approveOpening,
        group: "accounting",
        label: "Approve accounting opening balances",
        danger: true,
      },
    ],
  },
];
