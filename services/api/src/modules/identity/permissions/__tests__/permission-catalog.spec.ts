import { describe, it, expect } from "vitest";
import { buildPermissionCatalog, validatePermissionCatalog } from "../permission-catalog";
import { ValidationError } from "../../../../shared/errors/domain-errors";

describe("Permission catalog validation", () => {
  it("rejects duplicate permission keys", () => {
    const catalog = [
      {
        id: "settings",
        label: "Settings",
        permissions: [
          { key: "settings.roles.manage", group: "settings", label: "Manage" },
          { key: "settings.roles.manage", group: "settings", label: "Manage Duplicate" },
        ],
      },
    ];

    expect(() => validatePermissionCatalog(catalog)).toThrow(ValidationError);
  });

  // The API refuses to start on an invalid catalog, so every registered key is checked here.
  it("accepts the catalog the API starts with", () => {
    const catalog = buildPermissionCatalog();
    expect(() => validatePermissionCatalog(catalog)).not.toThrow();
    expect(catalog.flatMap((group) => group.permissions.map((entry) => entry.key))).toEqual(
      expect.arrayContaining(["meetings.participate", "meetings.manage"])
    );
  });

  it("rejects a key with a character outside the agreed form", () => {
    const catalog = [
      {
        id: "meetings",
        label: "Meetings",
        permissions: [{ key: "team-meetings-x.manage", group: "meetings", label: "Manage" }],
      },
    ];
    expect(() => validatePermissionCatalog(catalog)).toThrow(ValidationError);
  });
});
