import { hasPermission } from "@corely/web-shared/shared/lib/permissions";

export function receiptCapturePermissions(permissions: Parameters<typeof hasPermission>[0]) {
  return {
    canUpload:
      hasPermission(permissions, "expenses.write") && hasPermission(permissions, "expenses.read"),
    canClaim: hasPermission(permissions, "expenses.claims.submit"),
  };
}
