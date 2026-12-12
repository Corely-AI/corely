import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Receipt } from "lucide-react";
import { ExpenseClaimStatusSchema, type ExpenseClaimStatus } from "@corely/contracts";
import { Button, EmptyState, Label, LoadingSkeleton, TableLoadingSkeleton } from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { formatLocalDate, useClaimsCopy } from "./claims-copy";
import { ClaimsLoadError, ClaimStatusBadge } from "./claims-shared";
import type { ClaimView } from "./expense-claims-api";
import { retryOutage, useClaimsScope } from "./use-claims";

const reviewStatuses = ["SUBMITTED", "RETURNED", "APPROVED", "REJECTED"] as const;

/** "My claims" for employees and the queue of submitted claims for reviewers. */
export function ClaimsListPage({ view = "own" }: { view?: ClaimView }) {
  const { copy, locale } = useClaimsCopy();
  const { client, loading, queryKey } = useClaimsScope();
  const navigate = useNavigate();
  const review = view === "review";
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<ExpenseClaimStatus | undefined>(
    review ? "SUBMITTED" : undefined
  );
  const claims = useQuery({
    queryKey: [...queryKey, "list", view, page, status ?? "all"],
    queryFn: ({ signal }) => {
      if (!client) {
        throw new Error("No active workspace");
      }
      return client.list(view, page, status, signal);
    },
    enabled: Boolean(client),
    retry: retryOutage,
    meta: { persist: false },
  });
  const data = claims.data;
  const waiting = claims.isPending && (Boolean(client) || loading);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const columns = review ? 5 : 4;

  return (
    <CrudListPageLayout
      title={review ? copy.review : copy.title}
      subtitle={review ? copy.reviewSubtitle : copy.subtitle}
      primaryAction={
        review ? (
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
      toolbar={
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
          title={status && !review ? copy.filterEmpty : review ? copy.reviewEmpty : copy.empty}
          description={
            status && !review ? undefined : review ? copy.reviewEmptyHint : copy.emptyHint
          }
        />
      ) : (
        <>
          <div className="sm:hidden">
            {waiting && <LoadingSkeleton variant="list" label={copy.loading} />}
            <ul className="divide-y divide-border" aria-label={review ? copy.review : copy.title}>
              {data?.items.map((claim) => (
                <li key={claim.id}>
                  <Link
                    to={`/expenses/claims/${claim.id}`}
                    state={review ? { fromReview: true } : undefined}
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
                        {review && `${claim.employeeName} · `}
                        {formatLocalDate(claim.expenseDate, locale)}
                      </span>
                      <ClaimStatusBadge status={claim.status} copy={copy} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm" aria-label={review ? copy.review : copy.title}>
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  {review && (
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
                        state: review ? { fromReview: true } : undefined,
                      })
                    }
                  >
                    {review && <td className="px-4 py-3">{claim.employeeName}</td>}
                    <td className="px-4 py-3">
                      <Link
                        className="font-medium text-primary hover:underline"
                        to={`/expenses/claims/${claim.id}`}
                        state={review ? { fromReview: true } : undefined}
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
                      <ClaimStatusBadge status={claim.status} copy={copy} />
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
