import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge, LoadingSkeleton } from "@corely/ui";
import type {
  CrmAudienceSummary,
  CrmContactFilter,
  CrmMailBatchStatus,
  CrmSuppressionReason,
} from "@corely/contracts";
import { useCrmAudience } from "../hooks/use-crm-audience";
import { ImportError } from "./crm-import-ui";

type Audience = ReturnType<typeof useCrmAudience>;

/** Waits for effective permissions and shows a clear message when the user lacks access. */
export function CrmAudienceGuard({
  allow,
  denied,
  children,
}: {
  allow: (audience: Audience) => boolean;
  denied: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const audience = useCrmAudience();
  if (audience.permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;
  }
  if (audience.permissions.isError) {
    return (
      <div className="p-6">
        <ImportError
          error={audience.permissions.error}
          retry={() => void audience.permissions.refetch()}
        />
      </div>
    );
  }
  if (!allow(audience)) {
    return (
      <p role="alert" className="p-6">
        {t(denied)}
      </p>
    );
  }
  return <>{children}</>;
}

/** Who in an audience may be emailed, and why the others may not. */
export function CrmAudienceSummaryView({ audience }: { audience: CrmAudienceSummary }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  const rows: [string, number, boolean?][] = [
    ["total", audience.total],
    ["emailable", audience.emailable, true],
    ["noEmail", audience.noEmail],
    ["notPermitted", audience.notPermitted],
    ["suppressed", audience.suppressed],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {rows.map(([name, count, strong]) => (
        <div
          key={name}
          className={
            "rounded-lg border p-4 " + (strong ? "border-success/40 bg-success-muted" : "bg-card")
          }
        >
          <dt className="text-sm text-muted-foreground">{t("crm.audience.summary." + name)}</dt>
          <dd className="text-2xl font-semibold tabular-nums">{format.format(count)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Plain description of a saved contact filter. */
export function CrmContactFilterSummary({ filter }: { filter: CrmContactFilter }) {
  const { t } = useTranslation();
  const rows: [string, ReactNode][] = [];
  if (filter.q) {
    rows.push([t("crm.audience.search"), filter.q]);
  }
  if (filter.tags.length) {
    rows.push([
      t(filter.tagMatch === "all" ? "crm.audience.tagsAll" : "crm.audience.tagsAny"),
      <span key="tags" className="flex flex-wrap gap-1">
        {filter.tags.map((tag) => (
          <Badge key={tag} variant="secondary">
            {tag}
          </Badge>
        ))}
      </span>,
    ]);
  }
  for (const field of filter.fields) {
    rows.push([field.key, field.value]);
  }
  if (filter.permission.length) {
    rows.push([
      t("crm.audience.permission.title"),
      filter.permission.map((basis) => t("crm.audience.permission.basis." + basis)).join(", "),
    ]);
  }
  if (filter.includeArchived) {
    rows.push([t("crm.directory.includeArchived"), t("crm.audience.yes")]);
  }
  if (!rows.length) {
    return <p className="text-sm text-muted-foreground">{t("crm.audience.allContacts")}</p>;
  }
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {rows.map(([label, value], index) => (
        <div key={index} className="min-w-0">
          <dt className="text-sm text-muted-foreground break-words">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CrmMailBatchStatusBadge({ status }: { status: CrmMailBatchStatus }) {
  const { t } = useTranslation();
  return (
    <Badge
      className="text-foreground"
      variant={
        status === "COMPLETED"
          ? "success"
          : status === "CANCELED"
            ? "muted"
            : status === "DRAFT"
              ? "outline"
              : "accent"
      }
    >
      {t("crm.mailBatches.status." + status)}
    </Badge>
  );
}

export function CrmSuppressionReasonBadge({ reason }: { reason: CrmSuppressionReason }) {
  const { t } = useTranslation();
  return (
    <Badge
      className="text-foreground"
      variant={reason === "MANUAL" ? "secondary" : reason === "UNSUBSCRIBED" ? "muted" : "warning"}
    >
      {t("crm.suppressions.reason." + reason)}
    </Badge>
  );
}

export const activeBatchStatuses = new Set<CrmMailBatchStatus>(["APPROVED", "SENDING"]);
export const cancelableBatchStatuses = new Set<CrmMailBatchStatus>([
  "DRAFT",
  "APPROVED",
  "SENDING",
]);

export function useFormatDate() {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (value: string | null | undefined) => (value ? format.format(new Date(value)) : "—");
}
