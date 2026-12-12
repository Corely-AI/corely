import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge, LoadingSkeleton } from "@corely/ui";
import type { CrmExportJob } from "@corely/contracts";
import { useCrmExports } from "../hooks/use-crm-exports";
import { ImportError } from "./crm-import-ui";
export function ExportGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { permissions, read } = useCrmExports();
  if (permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;
  }
  if (permissions.isError) {
    return <ImportError error={permissions.error} retry={() => void permissions.refetch()} />;
  }
  if (!read) {
    return (
      <p role="alert" className="p-6">
        {t("crm.exports.denied")}
      </p>
    );
  }
  return <>{children}</>;
}
export function ExportStatus({ status }: { status: CrmExportJob["status"] }) {
  const { t } = useTranslation();
  return (
    <Badge
      className="text-foreground"
      variant={
        status === "COMPLETED"
          ? "success"
          : status === "BLOCKED"
            ? "warning"
            : ["CANCELED", "EXPIRED"].includes(status)
              ? "muted"
              : "accent"
      }
    >
      {t("crm.exports.status." + status)}
    </Badge>
  );
}
