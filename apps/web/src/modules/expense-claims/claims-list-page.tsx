import { usePaymentBatchCopy } from "@/modules/payment-batches";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Receipt } from "lucide-react";
import { ExpenseClaimStatusSchema, type ExpenseClaimStatus } from "@corely/contracts";
import { Button, EmptyState, Label, LoadingSkeleton, TableLoadingSkeleton } from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { formatLocalDate, useClaimsCopy, type ClaimsCopy } from "./claims-copy";
import { ClaimBadges, ClaimsLoadError } from "./claims-shared";
import type { ClaimListFilter, ClaimView } from "./expense-claims-api";
import { retryOutage, useClaimsScope } from "./use-claims";

const reviewStatuses = ["SUBMITTED", "RETURNED", "APPROVED", "REJECTED"] as const;

const openWorks = ["all", "reimbursement", "export"] as const;

function pageCopy(view: ClaimView, copy: ClaimsCopy) {
  switch (view) {
    case "own":
      return [copy.title, copy.subtitle, copy.empty, copy.emptyHint];
    case "review":
      return [copy.review, copy.reviewSubtitle, copy.reviewEmpty, copy.reviewEmptyHint];
    case "bookkeeping":
      return [
        copy.bookkeeping,
        copy.bookkeepingSubtitle,
        copy.bookkeepingEmpty,
        copy.bookkeepingEmptyHint,
      ];
  }
}

/** "My claims" for employees, the queue of a reviewer and the open work of a bookkeeper. */
export function ClaimsListPage({ view = "own" }: { view?: ClaimView }) {
  const { copy, locale } = useClaimsCopy();
  const { copy: batches } = usePaymentBatchCopy();
  const { client, loading, queryKey } = useClaimsScope();
  const navigate = useNavigate();
  const review = view === "review";
  const bookkeeping = view === "bookkeeping";
  const others = view !== "own";
  const [title, subtitle, empty, hint] = pageCopy(view, copy);
  const linkState = others ? { from: view } : undefined;
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ExpenseClaimStatus | undefined>(
    review ? "SUBMITTED" : undefined
  );
  const [open, setOpen] = useState<(typeof openWorks)[number]>("reimbursement");
  const filter: ClaimListFilter = bookkeeping
    ? open === "all"
      ? {}
      : { open }
    : status
      ? { status }
      : {};
  const claims = useQuery({
    queryKey: [...queryKey, "list", view, page, filter],
    queryFn: ({ signal }) => {
      if (!client) {
        throw new Error("No active workspace");
      }
      return client.list(view, page, filter, signal);
    },
    enabled: Boolean(client),
    retry: retryOutage,
    meta: { persist: false },
  });
  const { t } = useTranslation();
  const data = claims.data;
  const waiting = claims.isPending && (Boolean(client) || loading);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const columns = others ? 5 : 4;

  return (
    <CrudListPageLayout
      title={title}
      subtitle={subtitle}
      primaryAction={
        bookkeeping ? (
          data && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild>
                <Link to="/finance/payment-batches?source=CLAIM">{batches.title}</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link to="/expenses/claims/exports">{copy.exports}</Link>
              </Button>
            </div>
          )
        ) : review ? (
          data?.access.canConfigure && (
            <Button variant="outline" asChild>
              <Link to="/expenses/claims/settings">{copy.settings}</Link>
            </Button>
          )
        ) : (
          <>
            {data?.access.canReview && (
              <Button variant="outline" asChild>
                <Link to="/expenses/claims/review">{copy.review}</Link>
              </Button>
            )}
            <Button asChild>
              <Link to="/expenses/claims/new">
                <Plus className="size-4" aria-hidden="true" />
                {copy.newClaim}
              </Link>
            </Button>
          </>
        )
      }
      afterHeading={
        data && (
          <Button asChild size="sm" variant="outline">
            <Link to="/expenses/finance-inbox">{t("financeInbox.title")}</Link>
          </Button>
        )
      }
      toolbar={
        bookkeeping ? (
          <div className="grid gap-1">
            <Label htmlFor="claims-open">{copy.openWork}</Label>
            <select
              id="claims-open"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={open}
              onChange={(event) => {
                setOpen(openWorks.find((value) => value === event.target.value) ?? "all");
                setPage(1);
              }}
            >
              {openWorks.map((value) => (
                <option key={value} value={value}>
                  {copy.openWorks[value]}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="grid gap-1">
            <Label htmlFor="claims-status">{copy.filter}</Label>
            <select
              id="claims-status"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={status ?? ""}
              onChange={(event) => {
                const next = ExpenseClaimStatusSchema.safeParse(event.target.value);
                setStatus(next.success ? next.data : undefined);
                setPage(1);
              }}
            >
              <option value="">{copy.all}</option>
              {(review ? reviewStatuses : ExpenseClaimStatusSchema.options).map((value) => (
                <option key={value} value={value}>
                  {copy.statuses[value]}
                </option>
              ))}
            </select>
          </div>
        )
      }
    >
      {claims.isError && !data ? (
        <ClaimsLoadError error={claims.error} copy={copy} onRetry={() => void claims.refetch()} />
      ) : !client && !loading ? (
        <p role="alert" className="p-6">
          {copy.denied}
        </p>
      ) : data && !data.items.length ? (
        <EmptyState
          icon={Receipt}
          title={status && !others ? copy.filterEmpty : empty}
          description={status && !others ? undefined : hint}
        />
      ) : (
        <>
          <div className="sm:hidden">
            {waiting && <LoadingSkeleton variant="list" label={copy.loading} />}
            <ul className="divide-y divide-border" aria-label={title}>
              {data?.items.map((claim) => (
                <li key={claim.id}>
                  <Link
                    to={`/expenses/claims/${claim.id}`}
                    state={linkState}
                    className="block space-y-2 p-4 hover:bg-muted"
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words font-medium">
                        {claim.merchant || copy.noMerchant}
                      </span>
                      <span className="shrink-0 font-medium tabular-nums">
                        {claim.amountCents === null
                          ? "—"
                          : formatMinorUnitMoney(claim.amountCents, locale, claim.currency)}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                      <span>
                        {others && `${claim.employeeName} · `}
                        {formatLocalDate(claim.expenseDate, locale)}
                      </span>
                      <ClaimBadges claim={claim} copy={copy} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm" aria-label={title}>
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  {others && (
                    <th scope="col" className="px-4 py-3 font-medium">
                      {copy.employee}
                    </th>
                  )}
                  <th scope="col" className="px-4 py-3 font-medium">
                    {copy.merchant}
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {copy.date}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    {copy.amount}
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {copy.status}
                  </th>
                </tr>
              </thead>
              <tbody>
                {waiting && <TableLoadingSkeleton columns={columns} label={copy.loading} />}
                {data?.items.map((claim) => (
                  <tr
                    key={claim.id}
                    className="cursor-pointer border-b border-border last:border-b-0 hover:bg-muted/50"
                    onClick={() =>
                      navigate(`/expenses/claims/${claim.id}`, {
                        state: linkState,
                      })
                    }
                  >
                    {others && <td className="px-4 py-3">{claim.employeeName}</td>}
                    <td className="px-4 py-3">
                      <Link
                        className="font-medium text-primary hover:underline"
                        to={`/expenses/claims/${claim.id}`}
                        state={linkState}
                        onClick={(event) => event.stopPropagation()}
                      >
                        {claim.merchant || copy.noMerchant}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {formatLocalDate(claim.expenseDate, locale)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      {claim.amountCents === null
                        ? "—"
                        : formatMinorUnitMoney(claim.amountCents, locale, claim.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <ClaimBadges claim={claim} copy={copy} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <nav
              aria-label={copy.page}
              className="flex items-center justify-between gap-2 border-t border-border p-3 text-sm"
            >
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
    </CrudListPageLayout>
  );
}
