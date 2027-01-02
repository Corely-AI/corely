import type { PermissionGroup, RolePermissionEffect } from "@corely/contracts";

export type DefaultRoleKey =
  | "OWNER"
  | "ADMIN"
  | "ACCOUNTANT"
  | "STAFF"
  | "READ_ONLY"
  | "GUARDIAN"
  | "STUDENT";

export const buildDefaultRoleGrants = (
  catalog: PermissionGroup[]
): Record<DefaultRoleKey, Array<{ key: string; effect: RolePermissionEffect }>> => {
  const allKeys = catalog.flatMap((group) => group.permissions.map((permission) => permission.key));

  const uniqueKeys = Array.from(new Set(allKeys));
  const sensitiveKeys = new Set(
    catalog.flatMap((group) =>
      group.permissions
        .filter((permission) => permission.danger)
        .map((permission) => permission.key)
    )
  );
  const readKeys = uniqueKeys.filter((key) => key.endsWith(".read") && !sensitiveKeys.has(key));

  const accountantKeys = uniqueKeys.filter(
    (key) =>
      key.startsWith("sales.invoices.") ||
      key.startsWith("sales.payments.") ||
      key.startsWith("expenses.") ||
      key.startsWith("accounting.") ||
      key.startsWith("purchasing.")
  );

  const staffKeys = uniqueKeys.filter(
    (key) =>
      (key.endsWith(".read") ||
        key === "tasks.own.update" ||
        key === "people.self.update" ||
        key === "requests.own.submit" ||
        key === "helpdesk.own.submit" ||
        key === "learning.own.attest" ||
        key === "expenses.claims.submit" ||
        key === "coaching.sessions.manage" ||
        key === "time.self.correct") &&
      !key.startsWith("settings.") &&
      !sensitiveKeys.has(key)
  );

  const readOnlyKeys = readKeys.filter((key) => !key.startsWith("settings."));

  return {
    OWNER: uniqueKeys.map((key) => ({ key, effect: "ALLOW" })),
    ADMIN: uniqueKeys.map((key) => ({ key, effect: "ALLOW" })),
    ACCOUNTANT: accountantKeys.map((key) => ({ key, effect: "ALLOW" })),
    STAFF: staffKeys.map((key) => ({ key, effect: "ALLOW" })),
    READ_ONLY: readOnlyKeys.map((key) => ({ key, effect: "ALLOW" })),
    GUARDIAN: uniqueKeys
      .filter((key) => key.startsWith("portal."))
      .map((key) => ({ key, effect: "ALLOW" })),
    STUDENT: uniqueKeys
      .filter((key) => key.startsWith("portal."))
      .map((key) => ({ key, effect: "ALLOW" })),
  };
};
