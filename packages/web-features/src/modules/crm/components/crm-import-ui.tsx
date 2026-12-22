import { useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import type { CrmImportJob } from "@corely/contracts";
import { useCrmImports } from "../hooks/use-crm-imports";
import { CrmSelect } from "./crm-select";

export function ImportSelect({
  id,
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <label className="block break-words text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <CrmSelect
        id={id}
        className="w-full"
        value={value}
        onValueChange={onChange}
        options={options}
        disabled={disabled}
      />
    </div>
  );
}
export function ImportGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { permissions, read } = useCrmImports();
  if (permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;
  }
  if (permissions.isError) {
    return <ImportError error={permissions.error} retry={() => void permissions.refetch()} />;
  }
  if (!read) {
    return (
      <p role="alert" className="p-6">
        {t("crm.imports.denied")}
      </p>
    );
  }
  return <>{children}</>;
}
export function ImportError({
  error,
  retry,
  detail,
}: {
  error: unknown;
  retry?: () => void;
  detail?: string;
}) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="rounded-lg border border-danger/40 bg-danger-muted p-4 space-y-3">
      <p className="break-words text-sm">
        {detail || normalizeError(error).detail || t("common.error")}
      </p>
      {retry && (
        <Button variant="outline" onClick={retry}>
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}
export function ImportStatus({ status }: { status: CrmImportJob["status"] }) {
  const { t } = useTranslation();
  return (
    <Badge
      className="text-foreground"
      variant={
        status === "COMPLETED"
          ? "success"
          : status === "BLOCKED" || status === "PARTIAL"
            ? "warning"
            : status === "CANCELED" || status === "EXPIRED"
              ? "muted"
              : "accent"
      }
    >
      {t("crm.imports.status." + status)}
    </Badge>
  );
}
export function useImportRequestKey() {
  const keys = useRef(new Map<string, string>());
  return {
    get: (intent: string) => {
      let key = keys.current.get(intent);
      if (!key) {
        key = crypto.randomUUID();
        keys.current.set(intent, key);
      }
      return key;
    },
    forget: (intent: string) => keys.current.delete(intent),
    clear: () => keys.current.clear(),
  };
}
export const activeImportStatuses = new Set([
  "UPLOADING",
  "PREVIEW_QUEUED",
  "PREVIEWING",
  "QUEUED",
  "RUNNING",
]);
