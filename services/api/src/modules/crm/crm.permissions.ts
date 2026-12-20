import type { PermissionGroup } from "@corely/contracts";

export const crmPermissions: PermissionGroup[] = [
  {
    id: "crm",
    label: "CRM",
    permissions: [
      { key: "crm.reports.read", group: "crm", label: "Read CRM operational reports" },
      {
        key: "crm.automations.manage",
        group: "crm",
        label: "Manage CRM event follow-ups",
        danger: true,
      },
      { key: "crm.mailboxes.manage", group: "crm", label: "Manage mailbox access", danger: true },
      { key: "crm.mail.read", group: "crm", label: "Read approved mailboxes", danger: true },
      { key: "crm.mail.send", group: "crm", label: "Send approved mailbox messages", danger: true },
      {
        key: "crm.mail.batch",
        group: "crm",
        label: "Send approved batch email to segments",
        description: "Approve and send one message per contact in a saved segment.",
        danger: true,
      },
      {
        key: "crm.audience.manage",
        group: "crm",
        label: "Manage email permission and suppressions",
        description: "Record why contacts may be emailed and manage the suppression list.",
        danger: true,
      },
      { key: "crm.calendar.read", group: "crm", label: "Read CRM calendar" },
      { key: "crm.calendar.manage", group: "crm", label: "Manage CRM meetings" },
      {
        key: "crm.exports.manage",
        group: "crm",
        label: "Export CRM records",
        description: "Create and download authorized CRM data exports.",
      },
      {
        key: "crm.imports.manage",
        group: "crm",
        label: "Import CRM records",
        description: "Preview and confirm CRM data imports.",
      },
      {
        key: "crm.deals.read",
        group: "crm",
        label: "Read deals",
        description: "View CRM deals and pipeline data.",
      },
      {
        key: "crm.deals.manage",
        group: "crm",
        label: "Manage deals",
        description: "Create and update deals, stages, and outcomes.",
      },
      {
        key: "crm.views.manage",
        group: "crm",
        label: "Manage shared views",
        description: "Create, update and delete tenant-shared CRM views.",
      },
      {
        key: "crm.pipelines.manage",
        group: "crm",
        label: "Manage pipelines",
        description: "Configure and retire CRM pipelines and stages.",
      },
      {
        key: "crm.activities.read",
        group: "crm",
        label: "Read activities",
        description: "View CRM activities and timelines.",
      },
      {
        key: "crm.activities.manage",
        group: "crm",
        label: "Manage activities",
        description: "Create, update, and complete CRM activities.",
      },
    ],
  },
];
