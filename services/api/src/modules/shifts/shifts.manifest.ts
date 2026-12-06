import type { AppManifest } from "@corely/contracts";

/**
 * Corely Shifts: planned rosters only. Not bookings, not actual worked time, not POS register
 * shifts. Disabled by default while pilot demand remains unvalidated (see p2-promotion-criteria).
 */
export const shiftsAppManifest: AppManifest = {
  appId: "shifts",
  name: "Shifts",
  tier: 1,
  version: "1.0.0",
  description: "Versioned roster periods, shift templates and published rosters",
  dependencies: ["people"],
  allowedSurfaces: ["platform"],
  capabilities: ["shifts.roster"],
  permissions: [
    "shifts.roster.read",
    "shifts.roster.manage",
    "shifts.roster.publish",
    "shifts.self.read",
  ],
  entitlement: { enabledFeatureKey: "app.shifts.enabled", defaultEnabled: false },
  directory: {
    menuId: "shift-rosters",
    logo: { iconKey: "CalendarDays", tone: "accent" },
    displayName: { en: "Shifts", de: "Schichten", vi: "Ca làm việc" },
    category: "people",
  },
  menu: [
    {
      id: "shift-rosters",
      scope: "web",
      section: "team",
      labelKey: "nav.shiftRosters",
      defaultLabel: "Rosters",
      route: "/shifts/rosters",
      icon: "CalendarDays",
      order: 3,
      requiresPermissions: ["shifts.roster.read"],
      requiresCapabilities: ["shifts.roster"],
    },
    {
      id: "my-shifts",
      scope: "web",
      section: "team",
      labelKey: "nav.myShifts",
      defaultLabel: "My shifts",
      route: "/shifts/me",
      icon: "Calendar",
      order: 4,
      requiresPermissions: ["shifts.self.read"],
      requiresCapabilities: ["shifts.roster"],
    },
  ],
};
