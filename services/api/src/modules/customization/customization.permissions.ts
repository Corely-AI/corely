import type { PermissionGroup } from "@corely/contracts";
export const customizationPermissions: PermissionGroup[] = [
  {
    id: "customization",
    label: "Custom fields and layouts",
    permissions: [
      {
        key: "settings.customization.read",
        group: "customization",
        label: "Read field definitions and layouts",
      },
      {
        key: "settings.customization.manage",
        group: "customization",
        label: "Manage field definitions and layouts",
        danger: true,
      },
    ],
  },
];
