import { useQuery } from "@tanstack/react-query";
import {
  Badge,
  Button,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { Link } from "react-router-dom";
import { type useBudgetApi } from "./budget-api";
import { useBudgetCopy } from "./budget-copy";

const en = {
  title: "Budget variance",
  planned: "Published plan",
  committed: "Still owed",
  actual: "Paid",
  remaining: "Remaining",
  overage: "Over budget",
  sources: "Supplier bills",
  number: "Bill",
  category: "Category",
  unallocated: "Unallocated",
  asOf: "Source refreshed",
  noPlan: "No published plan is effective yet.",
  sourceAccess: "Purchasing access or enablement is required for spending data.",
  sourceError: "Purchasing spending data is unavailable.",
  sourceLimit: "This period exceeds the source reporting limit.",
  incomplete: "Some bills need review. The spending totals are partial and no variance is shown.",
  nearLimit: "At least 80% of the budget is used.",
  overLimit: "Spending exceeds the published plan.",
  missingDate: "Missing bill date",
  unsupportedCurrency: "Unsupported currency",
  possibleDuplicate: "Possible duplicate",
  unreconciled: "Amount needs reconciliation",
  noSources: "No eligible workspace-owned bills for this period.",
  settlement: "Confirmed payments",
  noPayments: "No confirmed payments.",
  excluded: "Bills needing review",
  basis: "Workspace-owned EUR supplier bills by bill month, with their current payment status.",
};
const de: typeof en = {
  title: "Budgetabweichung",
  planned: "Veröffentlichter Plan",
  committed: "Noch offen",
  actual: "Bezahlt",
  remaining: "Verbleibend",
  overage: "Über dem Budget",
  sources: "Lieferantenrechnungen",
  number: "Rechnung",
  category: "Kategorie",
  unallocated: "Nicht zugeordnet",
  asOf: "Quelle aktualisiert",
  noPlan: "Es ist noch kein veröffentlichter Plan wirksam.",
  sourceAccess: "Ausgabendaten erfordern Zugriff auf den aktivierten Einkauf.",
  sourceError: "Die Ausgabendaten aus dem Einkauf sind nicht verfügbar.",
  sourceLimit: "Dieser Zeitraum überschreitet die Berichtsgrenze der Quelle.",
  incomplete: "Einige Rechnungen müssen geprüft werden. Die Ausgabensummen sind unvollständig.",
  nearLimit: "Mindestens 80 % des Budgets sind ausgeschöpft.",
  overLimit: "Die Ausgaben übersteigen den veröffentlichten Plan.",
  missingDate: "Rechnungsdatum fehlt",
  unsupportedCurrency: "Währung wird nicht unterstützt",
  possibleDuplicate: "Mögliches Duplikat",
  unreconciled: "Betrag muss abgeglichen werden",
  noSources: "Keine passenden Rechnungen dieses Arbeitsbereichs im Zeitraum.",
  settlement: "Bestätigte Zahlungen",
  noPayments: "Keine bestätigten Zahlungen.",
  excluded: "Zu prüfende Rechnungen",
  basis:
    "EUR-Lieferantenrechnungen dieses Arbeitsbereichs nach Rechnungsmonat mit aktuellem Zahlungsstatus.",
};
const vi: typeof en = {
  title: "Chênh lệch ngân sách",
  planned: "Kế hoạch đã công bố",
  committed: "Còn phải trả",
  actual: "Đã trả",
  remaining: "Còn lại",
  overage: "Vượt ngân sách",
  sources: "Hóa đơn nhà cung cấp",
  number: "Hóa đơn",
  category: "Danh mục",
  unallocated: "Chưa phân bổ",
  asOf: "Nguồn cập nhật lúc",
  noPlan: "Chưa có kế hoạch đã công bố có hiệu lực.",
  sourceAccess: "Cần bật ứng dụng Mua hàng và có quyền để xem dữ liệu chi tiêu.",
  sourceError: "Không có dữ liệu chi tiêu từ Mua hàng.",
  sourceLimit: "Kỳ này vượt giới hạn báo cáo của nguồn.",
  incomplete: "Một số hóa đơn cần kiểm tra. Tổng chi chưa đầy đủ nên chưa hiển thị chênh lệch.",
  nearLimit: "Đã sử dụng ít nhất 80% ngân sách.",
  overLimit: "Chi tiêu vượt kế hoạch đã công bố.",
  missingDate: "Thiếu ngày hóa đơn",
  unsupportedCurrency: "Không hỗ trợ đơn vị tiền tệ",
  possibleDuplicate: "Có thể bị trùng",
  unreconciled: "Cần đối chiếu số tiền",
  noSources: "Không gian làm việc này không có hóa đơn đủ điều kiện trong kỳ.",
  settlement: "Khoản thanh toán đã xác nhận",
  noPayments: "Chưa có khoản thanh toán được xác nhận.",
  excluded: "Hóa đơn cần kiểm tra",
  basis:
    "Hóa đơn nhà cung cấp bằng EUR của không gian làm việc, theo tháng lập hóa đơn và trạng thái thanh toán hiện tại.",
};

export function BudgetVariancePanel({
  month,
  scope,
  api,
}: {
  month: string;
  scope: string;
  api: ReturnType<typeof useBudgetApi>;
}) {
  const { copy, locale, money } = useBudgetCopy();
  const t = locale.startsWith("de") ? de : locale.startsWith("vi") ? vi : en;
  const report = useQuery({
    queryKey: ["budgets", scope, month, "variance"],
    queryFn: ({ signal }) => api.variance(month, signal),
    retry: false,
  });
  const data = report.data;
  const source = data?.utilization;
  const subtotals =
    source?.status === "available" && (source.excluded.length === 0 || source.bills.length > 0)
      ? source
      : undefined;
  const plan = data?.plan;
  const remaining = data?.remainingCents ?? null;
  const sourceDate = (date: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(`${date}T00:00:00Z`)
    );

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 sm:p-5"
      aria-labelledby="budget-variance"
    >
      <header>
        <h2 id="budget-variance" className="text-lg font-semibold">
          {t.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.basis}</p>
      </header>
      {report.isPending ? (
        <LoadingSkeleton variant="cards" label={copy.loading} />
      ) : report.isError ? (
        <div role="alert" className="space-y-2">
          <p>{t.sourceError}</p>
          <Button variant="outline" onClick={() => void report.refetch()}>
            {copy.retry}
          </Button>
        </div>
      ) : (
        <>
          <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {(
              [
                [t.planned, plan?.plannedCents],
                [t.committed, subtotals?.committedCents],
                [t.actual, subtotals?.actualCents],
                [
                  remaining !== null && remaining < 0 ? t.overage : t.remaining,
                  remaining === null ? null : Math.abs(remaining),
                ],
              ] as const
            ).map(([label, amount]) => (
              <div key={label} className="min-w-0 rounded-md border bg-background p-3">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="mt-1 break-words text-xl font-semibold tabular-nums">
                  {amount == null ? "—" : money(amount)}
                </dd>
              </div>
            ))}
          </dl>
          {!plan && <p className="text-sm text-muted-foreground">{t.noPlan}</p>}
          {data?.warning && (
            <p role="status">
              <Badge variant={data.warning === "overLimit" ? "destructive" : "secondary"}>
                {t[data.warning]}
              </Badge>
            </p>
          )}
          {source?.status === "unavailable" && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p role="status">{t[source.reason]}</p>
              <Button variant="outline" size="sm" onClick={() => void report.refetch()}>
                {copy.retry}
              </Button>
            </div>
          )}
          {source?.status === "available" && (
            <>
              <p className="text-sm text-muted-foreground">
                {t.asOf}{" "}
                <time dateTime={source.observedAt}>
                  {new Date(source.observedAt).toLocaleString(locale)}
                </time>
              </p>
              {source.excluded.length > 0 && (
                <div className="rounded-md border bg-muted/40 p-3 text-sm">
                  <p role="status">{t.incomplete}</p>
                  <details className="mt-2">
                    <summary className="cursor-pointer font-medium">
                      {t.excluded} ({source.excluded.length})
                    </summary>
                    <ul className="mt-2 space-y-1">
                      {source.excluded.map(({ billId, reason }) => (
                        <li key={billId}>
                          <Link
                            className="break-all underline"
                            to={`/purchasing/vendor-bills/${encodeURIComponent(billId)}`}
                          >
                            {billId}
                          </Link>{" "}
                          · {t[reason]}
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              )}
              {source.bills.length > 0 ? (
                <details>
                  <summary className="cursor-pointer font-medium">
                    {t.sources} ({source.bills.length})
                  </summary>
                  <div className="mt-2 overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t.number}</TableHead>
                          <TableHead>{t.category}</TableHead>
                          <TableHead className="text-right">{t.committed}</TableHead>
                          <TableHead className="text-right">{t.actual}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {source.bills.map((bill) => (
                          <TableRow key={bill.billId}>
                            <TableCell className="min-w-36">
                              <Link
                                className="break-all font-medium underline"
                                to={`/purchasing/vendor-bills/${encodeURIComponent(bill.billId)}`}
                              >
                                {bill.billNumber ?? bill.billId}
                              </Link>
                              <p className="text-xs text-muted-foreground">
                                {sourceDate(bill.billDate)}
                              </p>
                              <details>
                                <summary className="cursor-pointer text-xs">{t.settlement}</summary>
                                {bill.payments.length === 0 ? (
                                  <p className="text-xs">{t.noPayments}</p>
                                ) : (
                                  <ul className="text-xs">
                                    {bill.payments.map((payment) => (
                                      <li key={payment.id}>
                                        {sourceDate(payment.date)} · {money(payment.amountCents)}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </details>
                            </TableCell>
                            <TableCell>
                              {bill.category && (!plan || plan.categories.includes(bill.category))
                                ? bill.category
                                : t.unallocated}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {money(bill.committedCents)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {money(bill.actualCents)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </details>
              ) : (
                source.excluded.length === 0 && (
                  <p className="text-sm text-muted-foreground">{t.noSources}</p>
                )
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
