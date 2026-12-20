import { useTranslation } from "react-i18next";
import type { CrmMailBatchCounts } from "@corely/contracts";

type CountKey = keyof CrmMailBatchCounts;

const groups: { title: string; keys: CountKey[] }[] = [
  { title: "delivery", keys: ["recipients", "pending", "sent", "delivered"] },
  { title: "problems", keys: ["failed", "bounced", "complained", "unsubscribed"] },
  {
    title: "skipped",
    keys: ["skippedSuppressed", "skippedNotPermitted", "skippedNoEmail", "canceled"],
  },
];

/** Aggregate batch outcome. Per-recipient tracking is intentionally not shown. */
export function CrmMailBatchReport({ counts }: { counts: CrmMailBatchCounts }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  const done = counts.recipients - counts.pending;
  const progress = counts.recipients ? Math.round((done / counts.recipients) * 100) : 0;
  return (
    <section className="space-y-4" aria-labelledby="batch-report">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="batch-report" className="text-lg font-semibold">
          {t("crm.mailBatches.report")}
        </h2>
        {counts.recipients > 0 && (
          <p className="text-sm text-muted-foreground">
            {t("crm.mailBatches.progress", {
              done: format.format(done),
              total: format.format(counts.recipients),
            })}
          </p>
        )}
      </div>
      {counts.recipients > 0 && (
        <div
          role="progressbar"
          aria-label={t("crm.mailBatches.report")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-accent transition-all" style={{ width: progress + "%" }} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map((group) => (
          <div key={group.title} className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold">
              {t("crm.mailBatches.groups." + group.title)}
            </h3>
            <dl className="grid grid-cols-2 gap-3">
              {group.keys.map((name) => (
                <div key={name}>
                  <dt className="text-xs text-muted-foreground">
                    {t("crm.mailBatches.counts." + name)}
                  </dt>
                  <dd className="text-xl font-semibold tabular-nums">
                    {format.format(counts[name])}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
