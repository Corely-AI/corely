import type { PermissionGroup } from "@corely/contracts";

export const accountingPermissions = {
  read: "accounting.ledger.read",
  manage: "accounting.ledger.manage",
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
        label: "Manage accounting journals and periods",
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
