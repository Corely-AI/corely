import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { VietnamesePeriodExport, VietnamesePeriodReport } from "@corely/contracts";
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@corely/ui";
import { accountingApi } from "@corely/web-shared/lib/accounting-api";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useSetupStatus } from "../queries";

const columns = [
  "openingDebit",
  "openingCredit",
  "periodDebit",
  "periodCredit",
  "closingDebit",
  "closingCredit",
] as const;
const views = ["journal", "generalLedger", "trialBalance", "counterparties", "statements"] as const;
type ReviewedReport = { periodId: string; closedAt: string; hash: string };

export function VietnamesePeriodReportPage() {
  const { t } = useTranslation();
  const { activeWorkspace } = useWorkspace();
  const setup = useSetupStatus();
  const permissions = useEffectivePermissions();
  const profile = setup.data?.settings?.reportingProfile;
  if (setup.isLoading || permissions.isLoading) {
    return <PageLoadingSkeleton variant="detail" />;
  }
  if (
    !activeWorkspace ||
    profile?.jurisdiction !== "VN" ||
    profile.legalEntityId !== activeWorkspace.legalEntityId
  ) {
    return (
      <p className="container py-8" role="alert">
        {t("accounting.operations.accessDenied")}
      </p>
    );
  }
  return (
    <ReportView
      key={activeWorkspace.id}
      workspaceId={activeWorkspace.id}
      canExport={hasPermission(permissions.data?.permissions, "accounting.period.manage")}
    />
  );
}

function downloadReport(value: VietnamesePeriodExport) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `TT133-${value.report.period.toDate}-${value.metadata.id.slice(0, 8)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReportView({ workspaceId, canExport }: { workspaceId: string; canExport: boolean }) {
  const { t, i18n } = useTranslation();
  const [pickedId, setPickedId] = useState("");
  const [notes, setNotes] = useState("");
  const [evidence, setEvidence] = useState("");
  const [reviewed, setReviewed] = useState<ReviewedReport | null>(null);
  const queryClient = useQueryClient();
  const periods = useQuery({
    queryKey: ["accounting", "periods", "vietnamese-close", workspaceId],
    queryFn: () => accountingApi.listPeriods(workspaceId),
  });
  const selected =
    periods.data?.find(({ id }) => id === pickedId) ??
    periods.data?.find(({ status }) => status === "Closed");
  const periodId = selected?.id ?? "";
  const reportKey = [
    "accounting",
    "reports",
    "vietnamese-close",
    workspaceId,
    periodId,
    selected?.closedAt,
  ];
  const query = useQuery({
    queryKey: reportKey,
    enabled: Boolean(periodId),
    queryFn: () => accountingApi.getVietnamesePeriodReport(periodId, workspaceId),
  });
  const report = query.data?.report;
  const reportHash = query.data?.reportHash;
  const confirmation =
    reviewed &&
    reviewed.periodId === periodId &&
    reviewed.closedAt === report?.period.closedAt &&
    reviewed.hash === reportHash
      ? reviewed
      : null;
  const generate = useMutation({
    mutationFn: async () => {
      if (!confirmation) {
        return;
      }
      const file = await accountingApi.createVietnamesePeriodExport(
        confirmation.periodId,
        workspaceId,
        {
          reviewedCloseAt: confirmation.closedAt,
          reviewedReportHash: confirmation.hash,
          accountantConfirmed: true,
          disclosures: [
            {
              topic: "ACCOUNTING_POLICIES",
              notes: notes.trim(),
              sourceReference: evidence.trim() || undefined,
            },
          ],
        }
      );
      downloadReport(file);
    },
    onSuccess: () => {
      setReviewed(null);
      void queryClient.invalidateQueries({ queryKey: reportKey });
    },
  });
  const restore = useMutation({
    mutationFn: async (id: string) =>
      downloadReport(await accountingApi.downloadVietnamesePeriodExport(periodId, id, workspaceId)),
  });
  const selectPeriod = (id: string) => {
    setPickedId(id);
    setNotes("");
    setEvidence("");
    setReviewed(null);
    generate.reset();
    restore.reset();
  };
  const canFinalize = !report?.reviewIssues.some(({ kind }) => kind !== "COMPARATIVE_MISSING");
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (confirmation && notes.trim() && canFinalize) {
      generate.mutate();
    }
  };
  const money = new Intl.NumberFormat(i18n.language, { style: "currency", currency: "VND" });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" });

  return (
    <div className="container space-y-5 py-6">
      <Button asChild variant="outline">
        <Link to="/accounting/reports">{t("accounting.reports.title")}</Link>
      </Button>
      <div>
        <h1 className="text-3xl font-semibold">{t("accounting.vnClose.title")}</h1>
        <p className="text-muted-foreground">{t("accounting.vnClose.description")}</p>
      </div>
      {periods.isLoading ? (
        <PageLoadingSkeleton variant="detail" />
      ) : (
        <div className="max-w-sm space-y-2">
          <Label htmlFor="vietnamese-close-period">{t("accounting.operations.periods")}</Label>
          <select
            id="vietnamese-close-period"
            className="w-full rounded-md border bg-background p-2"
            value={periodId}
            onChange={(event) => selectPeriod(event.target.value)}
            disabled={generate.isPending || restore.isPending}
          >
            <option value="">{t("accounting.vnClose.pickPeriod")}</option>
            {periods.data?.map((period) => (
              <option key={period.id} value={period.id}>
                {period.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {(periods.error || query.error || query.data?.reportUnavailable) && (
        <p role="alert" className="text-destructive">
          {t("accounting.vnClose.loadError")}
        </p>
      )}
      {periodId && query.isLoading && <PageLoadingSkeleton variant="detail" />}
      {query.data && !report && !query.data.reportUnavailable && (
        <p>
          {t("accounting.vnClose.periodOpen")}{" "}
          <Link className="underline" to="/accounting/periods">
            {t("accounting.operations.periods")}
          </Link>
        </p>
      )}
      {!periodId && !periods.isLoading && <p>{t("accounting.vnClose.noClose")}</p>}
      {report && (
        <>
          <p className="text-sm text-muted-foreground">
            {date.format(new Date(report.period.fromDate))} –{" "}
            {date.format(new Date(report.period.toDate))} · {report.version}
          </p>
          {!!report.reviewIssues.length && (
            <ul className="list-disc space-y-1 pl-5 text-sm" role="status">
              {report.reviewIssues.map(({ kind, reference }) => (
                <li key={`${kind}:${reference}`}>
                  {t(`accounting.vnClose.issues.${kind}`, { reference })}
                </li>
              ))}
            </ul>
          )}
          <ReportTables
            key={periodId}
            report={report}
            amount={(value) => money.format(BigInt(value))}
          />
          {canExport && (
            <Card>
              <CardContent className="p-5">
                <form className="space-y-3" onSubmit={onSubmit}>
                  <h2 className="text-xl font-semibold">{t("accounting.vnClose.disclosures")}</h2>
                  <div className="space-y-1">
                    <Label htmlFor="vn-close-notes">{t("accounting.vnClose.notes")}</Label>
                    <Textarea
                      id="vn-close-notes"
                      required
                      maxLength={4000}
                      value={notes}
                      onChange={(event) => {
                        setNotes(event.target.value);
                        setReviewed(null);
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="vn-close-evidence">{t("accounting.vnClose.evidence")}</Label>
                    <Input
                      id="vn-close-evidence"
                      maxLength={250}
                      value={evidence}
                      onChange={(event) => {
                        setEvidence(event.target.value);
                        setReviewed(null);
                      }}
                    />
                  </div>
                  <Label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={confirmation !== null}
                      onChange={(event) =>
                        setReviewed(
                          event.target.checked && reportHash
                            ? { periodId, closedAt: report.period.closedAt, hash: reportHash }
                            : null
                        )
                      }
                    />
                    {t("accounting.vnClose.confirm")}
                  </Label>
                  <Button
                    type="submit"
                    disabled={!canFinalize || !confirmation || !notes.trim() || generate.isPending}
                  >
                    {t("accounting.vnClose.export")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}
        </>
      )}
      {Boolean(query.data?.exports.length) && (
        <section className="space-y-2">
          <h2 className="text-xl font-semibold">{t("accounting.vnClose.history")}</h2>
          {query.data?.exports.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={restore.isPending}
                onClick={() => restore.mutate(item.id)}
              >
                {t("accounting.vnClose.download")}
              </Button>
              <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
              <code className="text-xs">{item.documentHash.slice(0, 12)}</code>
            </div>
          ))}
        </section>
      )}
      {(generate.error || restore.error) && (
        <p role="alert" className="text-destructive">
          {t("accounting.vnClose.exportError")}
        </p>
      )}
    </div>
  );
}

function ReportTables({
  report,
  amount,
}: {
  report: VietnamesePeriodReport;
  amount: (value: string) => string;
}) {
  const { t } = useTranslation();
  const drilldown = (entryId: string, label: string) => (
    <Link
      className="whitespace-nowrap underline"
      to={`/accounting/journal-entries/${encodeURIComponent(entryId)}`}
    >
      {label}
    </Link>
  );
  const journal = (kind: "journal" | "generalLedger") => (
    <ReportTable
      headers={[
        "entry",
        "date",
        "account",
        "source",
        "debit",
        "credit",
        ...(kind === "generalLedger" ? ["balance"] : []),
      ]}
      rows={report[kind].map((line) => ({
        key: line.lineId,
        cells: [
          drilldown(line.entryId, line.entryNumber),
          line.date,
          `${line.accountCode} ${line.accountName}`,
          line.sourceReference ?? line.memo,
          line.direction === "Debit" ? amount(line.amount) : "—",
          line.direction === "Credit" ? amount(line.amount) : "—",
          ...("runningBalance" in line ? [amount(line.runningBalance)] : []),
        ],
      }))}
    />
  );
  return (
    <Tabs defaultValue="journal" className="space-y-3">
      <TabsList className="h-auto min-h-9 flex-wrap justify-start">
        {views.map((view) => (
          <TabsTrigger key={view} value={view}>
            {t(`accounting.vnClose.${view}`)}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="journal">{journal("journal")}</TabsContent>
      <TabsContent value="generalLedger">{journal("generalLedger")}</TabsContent>
      <TabsContent value="trialBalance">
        <ReportTable
          headers={["account", ...columns]}
          rows={report.trialBalance.map((row) => ({
            key: row.accountCode,
            cells: [
              `${row.accountCode} ${row.accountName}`,
              ...columns.map((key) => amount(row[key])),
            ],
          }))}
        />
      </TabsContent>
      <TabsContent value="counterparties">
        <ReportTable
          headers={["party", ...columns, "entry"]}
          rows={report.counterparties.map((row, i) => ({
            key: `${row.role}-${row.partyId ?? i}`,
            cells: [
              `${t(`accounting.vnClose.${row.role}`)} · ${row.partyId ?? "—"}`,
              ...columns.map((key) => amount(row[key])),
              row.sourceEntryIds.length
                ? drilldown(row.sourceEntryIds.at(-1)!, t("accounting.vnClose.openEntry"))
                : "—",
            ],
          }))}
        />
      </TabsContent>
      <TabsContent value="statements" className="space-y-4">
        {Object.entries(report.statements).map(([name, rows]) => (
          <section key={name}>
            <h2 className="pb-2 font-semibold">{name}</h2>
            <ReportTable
              headers={["code", "label", "current", "comparative"]}
              rows={rows.map((row) => ({
                key: row.code,
                cells: [
                  row.code,
                  row.label,
                  amount(row.current),
                  row.comparative === null ? "—" : amount(row.comparative),
                ],
              }))}
            />
          </section>
        ))}
      </TabsContent>
    </Tabs>
  );
}

function ReportTable({
  headers,
  rows,
}: {
  headers: readonly string[];
  rows: Array<{ key: string; cells: ReactNode[] }>;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const limit = 40;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / limit) - 1));
  if (!rows.length) {
    return <p>{t("accounting.vnClose.noRows")}</p>;
  }
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-max bg-card text-sm">
          <thead className="bg-muted">
            <tr>
              {headers.map((header) => (
                <th key={header} scope="col" className="p-2 text-left">
                  {t(`accounting.vnClose.columns.${header}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(currentPage * limit, (currentPage + 1) * limit).map((row) => (
              <tr className="border-t" key={row.key}>
                {row.cells.map((cell, index) => (
                  <td className="p-2" key={headers[index]}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            {t("accounting.vnClose.previous")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={(currentPage + 1) * limit >= rows.length}
            onClick={() => setPage(currentPage + 1)}
          >
            {t("accounting.vnClose.next")}
          </Button>
        </div>
      )}
    </div>
  );
}
