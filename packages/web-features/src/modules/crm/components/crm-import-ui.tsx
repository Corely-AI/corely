import { useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  Badge,
  Button,
  LoadingSkeleton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@corely/ui";
import type { CrmImportJob } from "@corely/contracts";
import { useCrmImports } from "../hooks/use-crm-imports";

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
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
export function ImportError({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="rounded-lg border border-danger/40 bg-danger-muted p-4 space-y-3">
      <p className="break-words text-sm">{normalizeError(error).detail || t("common.error")}</p>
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
