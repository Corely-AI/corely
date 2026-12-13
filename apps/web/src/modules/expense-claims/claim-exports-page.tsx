import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Download, FileDown } from "lucide-react";
import type { ExpenseClaimExportLine, ExpenseClaimExportSummary } from "@corely/contracts";
import { Button, Card, CardContent, EmptyState, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { formatInstant, formatLocalDate, useClaimsCopy, type ClaimsCopy } from "./claims-copy";
import { ClaimsLoadError, CommandFeedback, ReceiptList } from "./claims-shared";
import type { ClaimsClient } from "./expense-claims-api";
import { retryOutage, useClaimCommands, useClaimsScope, type ClaimCommands } from "./use-claims";

function saveFile(fileName: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const download = (client: ClaimsClient, id: string, commands: ClaimCommands) =>
  void commands.run(
    async () => {
      const { fileName, csv } = await client.exportFile(id);
      saveFile(fileName, csv);
      return "";
    },
    (_, copy) => copy.errors.download
  );

function Totals({
  totals,
  copy,
  locale,
}: Pick<ExpenseClaimExportSummary, "totals"> & { copy: ClaimsCopy; locale: string }) {
  return (
    <ul className="space-y-1 text-sm tabular-nums">
      {totals.map(({ currency, claimsCents, reimbursementsCents }) => (
        <li key={currency}>
          {copy.claimsTotal} {formatMinorUnitMoney(claimsCents, locale, currency)} ·{" "}
          {copy.paymentsTotal} {formatMinorUnitMoney(reimbursementsCents, locale, currency)}
        </li>
      ))}
    </ul>
  );
}

/** Export batches for the accountant: create the next one or open an earlier one. */
export function ClaimExportsPage() {
  const { copy, locale } = useClaimsCopy();
  const { client, loading, queryKey } = useClaimsScope();
  const commands = useClaimCommands(queryKey, copy);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const exportsKey = [...queryKey, "exports"];
  const record = useQuery({
    queryKey: [...exportsKey, page],
    queryFn: ({ signal }) => {
      if (!client) {
        throw new Error("No active workspace");
      }
      return client.exports(page, signal);
    },
    enabled: Boolean(client),
    retry: retryOutage,
    meta: { persist: false },
  });
  const data = record.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const create = (active: ClaimsClient) =>
    void commands.run(async () => {
      const batch = await commands.withKey(["export"], (key) => active.createExport(key));
      await queryClient.invalidateQueries({ queryKey: exportsKey });
      navigate(`/expenses/claims/exports/${batch.id}`, { state: { created: true } });
      return copy.exportCreated;
    });

  return (
    <PageLayout>
      <PageHeader
        title={copy.exports}
        subtitle={copy.exportsSubtitle}
        back={{ label: copy.backBookkeeping, to: "/expenses/claims/bookkeeping" }}
      />
      {record.isError && !data ? (
        <ClaimsLoadError error={record.error} copy={copy} onRetry={() => void record.refetch()} />
      ) : !client && !loading ? (
        <p role="alert">{copy.denied}</p>
      ) : !data || !client ? (
        <LoadingSkeleton variant="list" label={copy.loading} />
      ) : (
        <>
          <CommandFeedback commands={commands} copy={copy} />
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">
                  {data.pendingClaims
                    ? `${copy.pending}: ${data.pendingClaims}`
                    : data.total
                      ? copy.nothingToExport
                      : copy.errors.exportEmpty}
                </p>
                {data.pendingClaims > data.batchSize && (
                  <p className="text-sm">
                    {copy.pendingMore} {data.batchSize}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">{copy.exportFormatHint}</p>
              </div>
              <Button
                disabled={!data.pendingClaims || commands.pending}
                onClick={() => create(client)}
              >
                {copy.createExport}
              </Button>
            </CardContent>
          </Card>
          {data.items.length ? (
            <Card>
              <CardContent className="p-0">
                <ul className="divide-y divide-border" aria-label={copy.exports}>
                  {data.items.map((batch) => (
                    <li
                      key={batch.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6"
                    >
                      <div className="min-w-0 space-y-1">
                        <Link
                          className="font-medium text-primary hover:underline"
                          to={`/expenses/claims/exports/${batch.id}`}
                        >
                          {copy.exportNumber} {batch.number}
                        </Link>
                        <p className="text-sm text-muted-foreground">
                          {formatInstant(batch.createdAt, locale)}
                          {batch.createdByName && ` · ${batch.createdByName}`} · {copy.lines}:{" "}
                          {batch.lineCount}
                        </p>
                        <Totals totals={batch.totals} copy={copy} locale={locale} />
                      </div>
                      <Button
                        variant="outline"
                        disabled={commands.pending}
                        aria-label={`${copy.downloadCsv}: ${copy.exportNumber} ${batch.number}`}
                        onClick={() => download(client, batch.id, commands)}
                      >
                        <Download className="size-4" aria-hidden="true" />
                        {copy.downloadCsv}
                      </Button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : (
            <EmptyState
              icon={FileDown}
              title={copy.exportsEmpty}
              description={copy.exportsEmptyHint}
            />
          )}
          {pages > 1 && (
            <nav aria-label={copy.page} className="flex items-center justify-between gap-2 text-sm">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                {copy.previous}
              </Button>
              <span>
                {copy.page} {page} / {pages}
              </span>
              <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                {copy.next}
              </Button>
            </nav>
          )}
        </>
      )}
    </PageLayout>
  );
}

/** One immutable batch with its lines and the original receipts behind them. */
export function ClaimExportPage() {
  const { batchId } = useParams<{ batchId: string }>();
  const { copy, locale } = useClaimsCopy();
  const { client, loading, queryKey } = useClaimsScope();
  const location = useLocation();
  const commands = useClaimCommands(queryKey, copy);
  const record = useQuery({
    queryKey: [...queryKey, "export", batchId],
    queryFn: ({ signal }) => {
      if (!client || !batchId) {
        throw new Error("No export selected");
      }
      return client.export(batchId, signal);
    },
    enabled: Boolean(client && batchId),
    retry: retryOutage,
    meta: { persist: false },
  });
  const batch = record.data;
  const created = location.state?.created === true && !commands.error;
  return (
    <PageLayout>
      <PageHeader
        title={batch ? `${copy.exportNumber} ${batch.number}` : copy.exports}
        subtitle={
          batch &&
          [`${copy.created} ${formatInstant(batch.createdAt, locale)}`, batch.createdByName]
            .filter(Boolean)
            .join(" · ")
        }
        back={{ label: copy.backExports, to: "/expenses/claims/exports" }}
        actions={
          batch &&
          client && (
            <Button
              disabled={commands.pending}
              onClick={() => download(client, batch.id, commands)}
            >
              <Download className="size-4" aria-hidden="true" />
              {copy.downloadCsv}
            </Button>
          )
        }
      />
      {record.isError && !batch ? (
        <ClaimsLoadError error={record.error} copy={copy} onRetry={() => void record.refetch()} />
      ) : !client && !loading ? (
        <p role="alert">{copy.denied}</p>
      ) : !batch || !client ? (
        <LoadingSkeleton variant="list" label={copy.loading} />
      ) : (
        <>
          <CommandFeedback commands={commands} copy={copy} />
          {created && <p className="text-sm text-success">{copy.exportCreated}</p>}
          <Totals totals={batch.totals} copy={copy} locale={locale} />
          <Card>
            <CardContent className="p-0">
              <ol className="divide-y divide-border" aria-label={copy.lines}>
                {batch.lines.map((line) => (
                  <ExportLine key={line.id} {...{ line, client, copy, locale, commands }} />
                ))}
              </ol>
            </CardContent>
          </Card>
        </>
      )}
    </PageLayout>
  );
}

function ExportLine({
  line,
  client,
  copy,
  locale,
  commands,
}: {
  line: ExpenseClaimExportLine;
  client: ClaimsClient;
  copy: ClaimsCopy;
  locale: string;
  commands: ClaimCommands;
}) {
  return (
    <li className="space-y-3 p-4 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">
            {line.number}. {copy.lineTypes[line.type]} · {line.employeeName}
          </p>
          <p className="break-words text-sm">
            <Link
              className="text-primary underline underline-offset-4"
              to={`/expenses/claims/${line.claimId}`}
              state={{ from: "bookkeeping" }}
            >
              {line.merchant}
            </Link>{" "}
            · {formatLocalDate(line.paidOn ?? line.expenseDate, locale)} ·{" "}
            {line.reference ?? copy.categories[line.category]}
          </p>
          {line.reversesBatchNumber && (
            <p className="text-sm text-muted-foreground">
              {copy.reverses} {line.reversesBatchNumber}
            </p>
          )}
        </div>
        <p className="font-medium tabular-nums">
          {formatMinorUnitMoney(line.amountCents, locale, line.currency)}
        </p>
      </div>
      {line.type === "CLAIM" &&
        (line.receipts.length ? (
          <ReceiptList
            client={client}
            claimId={line.claimId}
            receipts={line.receipts}
            copy={copy}
            locale={locale}
            commands={commands}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {copy.exceptionCodes.MISSING_RECEIPT}: {line.missingReceiptReason}
          </p>
        ))}
    </li>
  );
}
