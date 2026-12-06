import type { PermissionGroup } from "@corely/contracts";

// Self-service keys are ordinary staff grants; reading others' records, deciding corrections
// and managing sources are sensitive and never granted automatically to Staff or Read-only.
// Period review and export (TIME-03, #341) are danger grants as well.
export const timePermissions: PermissionGroup[] = [
  {
    id: "time",
    label: "Working time",
    permissions: [
      { key: "time.self.read", group: "time", label: "Read own working-time records" },
      {
        key: "time.self.correct",
        group: "time",
        label: "Request corrections to own working-time records",
      },
      {
        key: "time.records.read",
        group: "time",
        label: "Read working-time records of workspace staff",
        danger: true,
      },
      {
        key: "time.corrections.review",
        group: "time",
        label: "Approve or reject working-time corrections",
        danger: true,
      },
      {
        key: "time.sources.manage",
        group: "time",
        label: "Manage time sources, staff links and sync",
        danger: true,
      },
      {
        key: "time.periods.review",
        group: "time",
        label: "Approve or return monthly working-time periods",
        danger: true,
      },
      {
        key: "time.export",
        group: "time",
        label: "Export approved working time",
        danger: true,
      },
    ],
  },
];

export const TIME_PERMISSION_KEYS = timePermissions.flatMap((group) =>
  group.permissions.map((permission) => permission.key)
);
