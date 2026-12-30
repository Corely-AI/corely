import { hasPermission } from "@corely/web-shared/shared/lib/permissions";

export function receiptCapturePermissions(permissions: Parameters<typeof hasPermission>[0]) {
  const canRead = hasPermission(permissions, "expenses.read");
  return {
    canRead,
    canUpload: canRead && hasPermission(permissions, "expenses.write"),
    canClaim: hasPermission(permissions, "expenses.claims.submit"),
  };
}
