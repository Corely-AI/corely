import {
  BudgetPermissions,
  CustomerSupportPermissions,
  type PermissionGroup,
} from "@corely/contracts";

export const identityPermissions: PermissionGroup[] = [
  {
    id: "budgets",
    label: "Budgets",
    permissions: [
      {
        key: BudgetPermissions.read,
        group: "budgets",
        label: "Read sensitive budget allocations",
        danger: true,
      },
      {
        key: BudgetPermissions.manage,
        group: "budgets",
        label: "Draft budget plans and amendments",
        danger: true,
      },
      {
        key: BudgetPermissions.publish,
        group: "budgets",
        label: "Publish budget plans and amendments",
        danger: true,
      },
    ],
  },
  {
    id: "people",
    label: "Operational staff access",
    permissions: [
      { key: "people.directory.read", group: "people", label: "Read neutral staff directory" },
      {
        key: "people.self.read",
        group: "people",
        label: "Read own staff profile and working pattern",
      },
      {
        key: "people.self.update",
        group: "people",
        label: "Update own display name and personal contacts",
      },
      {
        key: "people.profile.manage",
        group: "people",
        label: "Manage operational staff profiles",
        danger: true,
      },
      ...[
        { key: "people.private.read", label: "Read private personnel details" },
        { key: "people.private.manage", label: "Change private personnel details" },
        { key: "people.documents.read", label: "Read personnel attachments" },
        { key: "people.export", label: "Export permitted personnel data" },
        { key: "people.audit.read", label: "Read personnel audit history" },
      ].map((permission) => ({ ...permission, group: "people", danger: true })),
    ],
  },
  {
    id: "shifts",
    label: "Shift rosters",
    permissions: [
      {
        key: "shifts.self.read",
        group: "shifts",
        label: "Read own published shifts",
      },
      // Full rosters show every staff member's planned shifts: grant explicitly, not by default.
      {
        key: "shifts.roster.read",
        group: "shifts",
        label: "Read full roster periods and publication history",
        danger: true,
      },
      {
        key: "shifts.roster.manage",
        group: "shifts",
        label: "Plan roster periods, shifts and templates",
        danger: true,
      },
      {
        key: "shifts.roster.publish",
        group: "shifts",
        label: "Publish roster versions to staff",
        danger: true,
      },
    ],
  },
  {
    id: "hiring",
    label: "Hiring",
    permissions: [
      {
        key: "hiring.manage",
        group: "hiring",
        label: "Manage all openings and private candidates",
        danger: true,
      },
    ],
  },
  {
    id: "assets",
    label: "Equipment register",
    permissions: [
      {
        key: "assets.equipment.read",
        group: "assets",
        label: "Look up equipment records",
      },
      {
        key: "assets.equipment.manage",
        group: "assets",
        label: "Register, change and archive equipment",
        danger: true,
      },
      {
        key: "assets.custody.read",
        group: "assets",
        label: "See who holds equipment and earlier holders",
        danger: true,
      },
      {
        key: "assets.custody.manage",
        group: "assets",
        label: "Record equipment handovers and returns",
        danger: true,
      },
      {
        key: "assets.self.read",
        group: "assets",
        label: "See and confirm own equipment",
      },
    ],
  },
  {
    id: "team-meetings",
    label: "Meeting notes",
    permissions: [
      {
        key: "meetings.participate",
        group: "team-meetings",
        label: "Organize meetings and read the meetings one attends",
      },
      // Manage opens every meeting of the workspace, including those the person does not attend.
      {
        key: "meetings.manage",
        group: "team-meetings",
        label: "Read and change every meeting in the workspace",
        danger: true,
      },
    ],
  },
  {
    id: "learning",
    label: "Training",
    permissions: [
      {
        key: "learning.paths.read",
        group: "learning",
        label: "See published training paths",
      },
      {
        key: "learning.paths.manage",
        group: "learning",
        label: "Build, publish and archive training paths",
        danger: true,
      },
      { key: "learning.own.read", group: "learning", label: "See your own assigned training" },
      {
        key: "learning.own.attest",
        group: "learning",
        label: "Mark steps of your own training as done",
      },
      // Completion records are about named people: grant both explicitly.
      {
        key: "learning.records.read",
        group: "learning",
        label: "See training records of staff who report to you",
        danger: true,
      },
      {
        key: "learning.records.manage",
        group: "learning",
        label: "Assign training, see every record and confirm completion",
        danger: true,
      },
    ],
  },
  {
    id: "initiatives",
    label: "Initiatives",
    permissions: [
      {
        key: "initiatives.read",
        group: "initiatives",
        label: "Open initiatives as owner or member",
      },
      {
        key: "initiatives.manage",
        group: "initiatives",
        label: "Create, change and read all initiatives",
        danger: true,
      },
    ],
  },
  {
    id: "helpdesk",
    label: "Helpdesk",
    permissions: [
      { key: "helpdesk.own.read", group: "helpdesk", label: "Read own support tickets" },
      {
        key: "helpdesk.own.submit",
        group: "helpdesk",
        label: "Submit support tickets and reply to own tickets",
      },
      // The queue shows every employee's tickets and internal notes: grant explicitly.
      {
        key: "helpdesk.queue.manage",
        group: "helpdesk",
        label: "Work the support queue, internal notes and response targets",
        danger: true,
      },
      {
        key: CustomerSupportPermissions.manage,
        group: "helpdesk",
        label: "Work customer support conversations and read private notes",
        danger: true,
      },
      {
        key: CustomerSupportPermissions.review,
        group: "helpdesk",
        label: "Be designated to review customer support replies",
        danger: true,
      },
    ],
  },
  {
    id: "documents",
    label: "Restricted document access",
    permissions: [
      {
        key: "documents.read",
        group: "documents",
        label: "Read tenant documents and signed files",
        danger: true,
      },
      {
        key: "documents.manage",
        group: "documents",
        label: "Create and change tenant documents",
        danger: true,
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    permissions: [
      {
        key: "settings.roles.manage",
        group: "settings",
        label: "Manage roles and permissions",
        description: "Create, update, delete roles and grant permissions.",
        danger: true,
      },
      {
        key: "settings.roles.read",
        group: "settings",
        label: "View roles and permissions",
        description: "View roles and permission assignments.",
      },
    ],
  },
];
