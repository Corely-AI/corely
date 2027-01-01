import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_BROADCAST_PERMISSION,
  ReviewNotificationBroadcastRequestSchema,
} from "@corely/contracts";
import { REQUIRE_PERMISSION } from "../../identity/adapters/http/rbac.guard";
import { buildDefaultRoleGrants } from "../../identity/permissions/default-role-grants";
import { buildPermissionCatalog } from "../../identity/permissions/permission-catalog";
import { NotificationBroadcastsController } from "../http/notification-broadcasts.controller";

describe("Notification broadcast access", () => {
  it("requires the send permission on every route", () => {
    expect(Reflect.getMetadata(REQUIRE_PERMISSION, NotificationBroadcastsController)).toBe(
      NOTIFICATION_BROADCAST_PERMISSION
    );
  });

  it("grants sending to Owner and Admin only", () => {
    const grants = buildDefaultRoleGrants(buildPermissionCatalog());
    const roles = Object.entries(grants)
      .filter(([, keys]) => keys.some(({ key }) => key === NOTIFICATION_BROADCAST_PERMISSION))
      .map(([role]) => role);
    expect(roles).toEqual(["OWNER", "ADMIN"]);
  });

  it("rejects blank text, empty selections and links supplied by the client", () => {
    const valid = { title: "Hello", body: "Text", audience: { kind: "ALL" } };
    const parse = (overrides: object) =>
      ReviewNotificationBroadcastRequestSchema.safeParse({ ...valid, ...overrides }).success;
    expect(parse({})).toBe(true);
    expect(parse({ title: "   " })).toBe(false);
    expect(parse({ body: "x".repeat(501) })).toBe(false);
    expect(parse({ audience: { kind: "SELECTED", userIds: [] } })).toBe(false);
    expect(parse({ destination: "https://example.test" })).toBe(false);
    expect(parse({ url: "https://example.test" })).toBe(false);
  });
});
