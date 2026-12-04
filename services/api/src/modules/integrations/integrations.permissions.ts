import type { PermissionGroup } from "@corely/contracts";
export const integrationsPermissions: PermissionGroup[] = [
  {
    id: "integrations",
    label: "Integration connections",
    permissions: [
      {
        key: "settings.integrations.read",
        group: "integrations",
        label: "Read workspace connection configuration",
      },
      {
        key: "settings.integrations.manage",
        group: "integrations",
        label: "Manage workspace connection credentials",
        danger: true,
      },
    ],
  },
];
