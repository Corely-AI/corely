import type { AppManifest } from "@corely/contracts";

/**
 * Internal meeting notes: who attends, what is on the agenda. A lightweight feature module with
 * its own switch, not a conferencing, scheduling or room-booking product, and unrelated to
 * Booking's appointment meeting links. Disabled by default while demand remains unvalidated
 * (see docs/products/corely/meetings.md).
 */
export const teamMeetingsAppManifest: AppManifest = {
  appId: "team-meetings",
  name: "Meetings",
  tier: 1,
  version: "1.0.0",
  description: "Internal meeting records with participants and an agenda",
  // Follow-up tasks need Tasks, but a meeting can be recorded without it: not a hard dependency.
  dependencies: ["people"],
  allowedSurfaces: ["platform"],
  capabilities: ["team-meetings.records"],
  permissions: ["team-meetings.participate", "team-meetings.manage"],
  entitlement: { enabledFeatureKey: "app.team-meetings.enabled", defaultEnabled: false },
  directory: {
    menuId: "team-meetings",
    logo: { iconKey: "MessageSquare", tone: "accent" },
    displayName: { en: "Meetings", de: "Besprechungen", vi: "Cuộc họp" },
    category: "operations",
  },
  menu: [
    {
      id: "team-meetings",
      scope: "web",
      section: "team",
      labelKey: "nav.teamMeetings",
      defaultLabel: "Meetings",
      route: "/team-meetings",
      icon: "MessageSquare",
      order: 10,
      requiresApps: ["people"],
      requiresPermissions: ["team-meetings.participate"],
      requiresCapabilities: ["team-meetings.records"],
    },
  ],
};
