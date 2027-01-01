import { NOTIFICATION_BROADCAST_PERMISSION, type PermissionGroup } from "@corely/contracts";

// Danger keeps this out of the automatic Staff and Read-only grants.
export const notificationsPermissions: PermissionGroup[] = [
  {
    id: "notifications",
    label: "Notifications",
    permissions: [
      {
        key: NOTIFICATION_BROADCAST_PERMISSION,
        group: "notifications",
        label: "Send notifications to workspace members",
        danger: true,
      },
    ],
  },
];
