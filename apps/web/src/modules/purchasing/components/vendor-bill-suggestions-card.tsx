import type { VendorBillComparisonDraft, VendorBillDto } from "@corely/contracts";
import { useMutation } from "@tanstack/react-query";
import { Button, Card, CardContent } from "@corely/ui";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { purchasingApi } from "@/lib/purchasing-api";
import { formatVendorBillMoney } from "../vendor-bill-money";

type HeaderField = "billNumber" | "billDate" | "dueDate" | "currency";

export function VendorBillSuggestionsCard({
  bill,
  workspaceId,
  draft,
  onUse,
}: {
  bill: VendorBillDto;
  workspaceId: string;
  draft?: VendorBillComparisonDraft | null;
  onUse?: (field: HeaderField, value: string) => void;
}) {
  const { t } = useTranslation();
  const read = useMutation({
    mutationFn: () => purchasingApi.extractVendorBillSuggestions(bill.id, workspaceId),
  });
  const compare = useMutation({
    mutationFn: (snapshot: VendorBillComparisonDraft | undefined) =>
      snapshot
        ? purchasingApi.compareVendorBillDraft(bill.id, workspaceId, snapshot)
        : purchasingApi.compareVendorBill(bill.id, workspaceId),
  });
  const edition = read.data?.revision === bill.updatedAt ? read.data : undefined;
  const currentComparison = JSON.stringify(compare.variables) === JSON.stringify(draft);
  const comparison = currentComparison ? compare.data : undefined;
  const order = comparison?.purchaseOrder;
  const xml = /\.xml$/i.test(bill.sourceFilename ?? "");

  return (
    <Card className="order-2 lg:order-none">
      <CardContent className="space-y-4 p-6">
        <h2 className="text-lg font-semibold">{t("purchasing.billSuggestions.title")}</h2>
        {Boolean(onUse && bill.sourceFilename) && (
          <div className="space-y-2">
            {!xml && (
              <p className="text-sm text-muted-foreground">
                {t("purchasing.billSuggestions.aiHint")}
              </p>
            )}
            <Button variant="outline" disabled={read.isPending} onClick={() => read.mutate()}>
              {t(
                read.isPending
                  ? "purchasing.billSuggestions.reading"
                  : xml
                    ? "purchasing.billSuggestions.readXml"
                    : "purchasing.billSuggestions.readAi"
              )}
            </Button>
            {read.isError && (
              <p className="text-sm text-destructive" role="alert">
                {t("purchasing.billSuggestions.readFailed")}
              </p>
            )}
            {read.data && !edition && <p role="status">{t("purchasing.billSuggestions.stale")}</p>}
            {edition && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground break-words">
                  {edition.sourceFilename}
                </p>
                {edition.suggestions.length === 0 && (
                  <p className="text-sm">{t("purchasing.billSuggestions.noFields")}</p>
                )}
                <dl className="space-y-2">
                  {edition.suggestions.map(({ field, value, evidence, uncertain }) => (
                    <div className="space-y-1 rounded-md border p-3 break-words" key={field}>
                      <dt className="text-sm font-semibold">
                        {t(`purchasing.billSuggestions.fields.${field}`)}
                      </dt>
                      <dd className="text-sm space-y-1">
                        <div>{value}</div>
                        <div className="text-xs text-muted-foreground">{evidence}</div>
                        {uncertain && (
                          <div className="text-sm font-medium">
                            {t("purchasing.billSuggestions.uncertain")}
                          </div>
                        )}
                        {onUse && field !== "reportedTotal" && field !== "supplierName" && (
                          <Button variant="outline" size="sm" onClick={() => onUse(field, value)}>
                            {t("purchasing.billSuggestions.use", {
                              field: t(`purchasing.billSuggestions.fields.${field}`),
                            })}
                          </Button>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
        <div className="space-y-2">
          <Button
            variant="outline"
            disabled={draft === null || compare.isPending}
            onClick={() => {
              if (draft !== null) {
                compare.mutate(draft);
              }
            }}
          >
            {t(
              compare.isPending
                ? "purchasing.billSuggestions.comparing"
                : "purchasing.billSuggestions.compare"
            )}
          </Button>
          {draft === null && (
            <p className="text-sm text-muted-foreground" role="status">
              {t("purchasing.billSuggestions.invalidDraft")}
            </p>
          )}
          {currentComparison && compare.isError && (
            <p className="text-sm text-destructive" role="alert">
              {t("purchasing.billSuggestions.compareFailed")}
            </p>
          )}
          {comparison && (
            <div className="space-y-3 text-sm">
              <p>
                {t(
                  comparison.duplicates.length
                    ? "purchasing.billSuggestions.possibleDuplicates"
                    : "purchasing.billSuggestions.noDuplicates"
                )}
              </p>
              <ul className="space-y-2">
                {comparison.duplicates.map((candidate) => (
                  <li key={candidate.id} className="rounded-md border p-3 break-words">
                    <Link
                      className="font-medium underline"
                      to={`/purchasing/vendor-bills/${candidate.id}`}
                    >
                      {candidate.billNumber || t("purchasing.billSuggestions.openBill")}
                    </Link>
                    <div>
                      {[
                        candidate.billDate,
                        formatVendorBillMoney(
                          candidate.totalCents,
                          candidate.currency,
                          t("common.locale"),
                          candidate.amountScale
                        ),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    <ul className="text-muted-foreground">
                      {candidate.matches.map((reason) => (
                        <li key={reason}>{t(`purchasing.billSuggestions.${reason}`)}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              {order && (
                <div className="rounded-md border p-3 break-words">
                  <Link
                    className="font-medium underline"
                    to={`/purchasing/purchase-orders/${order.id}`}
                  >
                    {order.number ?? t("purchasing.billSuggestions.linkedOrder")}
                  </Link>
                  <p>
                    {formatVendorBillMoney(order.totalCents, order.currency, t("common.locale"))}
                  </p>
                  <p>{t(`purchasing.billSuggestions.${order.comparison}`)}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
