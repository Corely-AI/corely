import type { AppManifest } from "@corely/contracts";
import { TIME_PERMISSION_KEYS } from "./time.permissions";

// Corely Time (#339 decision): working-time records imported from Clockify with
// transparent corrections. The epic is still conditional, so the app defaults to disabled.
export const timeAppManifest: AppManifest = {
  appId: "time",
  name: "Time",
  tier: 1,
  version: "0.1.0",
  description: "Working-time records imported from Clockify with transparent corrections",
  dependencies: ["people"],
  allowedSurfaces: ["platform"],
  capabilities: ["time.records"],
  permissions: [...TIME_PERMISSION_KEYS],
  entitlement: { enabledFeatureKey: "app.time.enabled", defaultEnabled: false },
  menu: [
    {
      id: "time-self",
      scope: "web",
      section: "team",
      labelKey: "nav.timeSelf",
      defaultLabel: "My time",
      route: "/time/me",
      icon: "Clock",
      order: 5,
      requiresPermissions: ["time.self.read"],
      requiresCapabilities: ["time.records"],
    },
    {
      id: "time-review",
      scope: "web",
      section: "team",
      labelKey: "nav.timeReview",
      defaultLabel: "Time review",
      route: "/time/review",
      icon: "ClipboardCheck",
      order: 6,
      requiresPermissions: ["time.records.read"],
      requiresCapabilities: ["time.records"],
    },
    {
      id: "time-sources",
      scope: "web",
      section: "team",
      labelKey: "nav.timeSources",
      defaultLabel: "Time sources",
      route: "/time/sources",
      icon: "RefreshCw",
      order: 7,
      requiresPermissions: ["time.sources.manage"],
      requiresCapabilities: ["time.records"],
    },
  ],
};
