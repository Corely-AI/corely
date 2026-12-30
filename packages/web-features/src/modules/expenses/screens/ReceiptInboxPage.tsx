import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, CardContent, LoadingSkeleton } from "@corely/ui";
import type { ExpenseReceiptDraft } from "@corely/contracts";
import { expenseReceiptEmailApi } from "@corely/web-shared/lib/expense-receipt-email-api";
import { getActiveWorkspaceId } from "@corely/web-shared/shared/workspaces/workspace-store";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { formatDateTime } from "@corely/web-shared/shared/lib/formatters";
import {
  SpendSafetyPanel,
  useSpendSafety,
} from "@corely/web-shared/shared/components/spend-safety-panel";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { ReceiptCapture } from "../components/receipt-capture";
import { useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { receiptCapturePermissions } from "../components/receipt-capture-permissions";
import { ReceiptDraftForm } from "../components/ReceiptDraftForm";

function ReceiptInbox({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const selected = params.get("receipt");
  const { user } = useAuth();
  const permissions = useEffectivePermissions();
  const { canRead, canUpload, canClaim } = receiptCapturePermissions(permissions.data?.permissions);
  const capturing = params.get("capture") === "1";
  const queryClient = useQueryClient();
  const [cursors, setCursors] = useState<string[]>([]);
  const after = cursors.at(-1);
  const listKey = ["expense-receipts", workspaceId, user?.userId];
  const list = useQuery({
    queryKey: [...listKey, after],
    queryFn: () => expenseReceiptEmailApi.list(after),
    enabled: canRead,
    retry: false,
    meta: { persist: false },
  });
  const review = list.data?.items.find(
    (item) =>
      item.id === selected && item.spendReviewRequested && item.claimantUserId !== user?.userId
  );
  const safety = useSpendSafety(
    review ? `/expense-receipts/${encodeURIComponent(review.id)}` : null,
    workspaceId,
    undefined
  );
  const draftKey = ["expense-receipt", workspaceId, user?.userId, selected];
  const draft = useQuery({
    queryKey: draftKey,
    queryFn: () => expenseReceiptEmailApi.get(selected ?? ""),
    enabled: canRead && Boolean(selected && !review && list.isSuccess),
    retry: false,
    meta: { persist: false },
  });

  const choose = (id?: string) => {
    const next = new URLSearchParams(params);
    next.delete("capture");
    if (id) {
      next.set("receipt", id);
    } else {
      next.delete("receipt");
    }
    setParams(next);
  };

  const changed = (value: ExpenseReceiptDraft) => {
    if (value.claimantUserId !== user?.userId) {
      choose();
    } else {
      queryClient.setQueryData(draftKey, value);
    }
    void queryClient.invalidateQueries({ queryKey: listKey });
  };

  const next = list.data?.nextCursor;
  return (
    <PageLayout>
      <PageHeader
        title={t(canRead ? "expenses.receiptEmail.inbox" : "expenses.capture.title")}
        back={{
          to: canRead ? "/expenses" : "/expenses/claims",
          label: t(canRead ? "expenses.title" : "nav.expenseClaims"),
        }}
        actions={
          <div className="flex flex-wrap gap-2">
            {canRead && (
              <Button asChild variant="outline">
                <Link to="/finance/documents?source=expense">{t("financeDocuments.title")}</Link>
              </Button>
            )}
            {!capturing && (canUpload || canClaim) && (
              <Button asChild variant="outline">
                <Link to="/expenses/receipt-inbox?capture=1">{t("expenses.capture.title")}</Link>
              </Button>
            )}
          </div>
        }
      />
      {capturing && (canUpload || canClaim) && (
        <ReceiptCapture
          workspaceId={workspaceId}
          canUpload={canUpload}
          canClaim={canClaim}
          onUploaded={(value) => {
            queryClient.setQueryData(
              ["expense-receipt", workspaceId, user?.userId, value.id],
              value
            );
            void queryClient.invalidateQueries({ queryKey: listKey });
            if (getActiveWorkspaceId() === workspaceId) {
              choose(value.id);
            }
          }}
        />
      )}
      {canRead && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(220px,1fr)_2fr]">
          <Card>
            <CardContent className="space-y-3 p-4">
              {list.isPending && (
                <LoadingSkeleton variant="list" label={t("expenses.receiptEmail.loading")} />
              )}
              {list.isError && (
                <div className="space-y-2">
                  <p role="alert">{t("expenses.receiptEmail.loadFailed")}</p>
                  <Button type="button" variant="outline" onClick={() => void list.refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              )}
              {list.data?.items.length === 0 && <p>{t("expenses.receiptEmail.empty")}</p>}
              <ul className="space-y-2">
                {list.data?.items.map((item) => (
                  <li key={item.id}>
                    <Button
                      variant={selected === item.id ? "secondary" : "ghost"}
                      aria-pressed={selected === item.id}
                      className="h-auto w-full flex-col items-start gap-1 whitespace-normal p-3 text-left"
                      onClick={() => choose(item.id)}
                    >
                      <span className="break-all">{item.filename || t("spendSafety.held")}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(item.receivedAt, i18n.t("common.locale"))}
                      </span>
                      {!(item.spendReviewRequested && !item.claimantUserId) && (
                        <Badge>
                          {t(
                            item.submittedExpenseId
                              ? "expenses.receiptEmail.submitted"
                              : item.claimantUserId
                                ? "expenses.receiptEmail.draft"
                                : "expenses.receiptEmail.unassigned"
                          )}
                        </Badge>
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
              {(next || after) && (
                <div className="flex justify-between gap-2">
                  <Button
                    variant="outline"
                    disabled={!after}
                    onClick={() => {
                      choose();
                      setCursors((items) => items.slice(0, -1));
                    }}
                  >
                    {t("expenses.receiptEmail.previous")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!next}
                    onClick={() => {
                      if (next) {
                        choose();
                        setCursors((items) => [...items, next]);
                      }
                    }}
                  >
                    {t("expenses.receiptEmail.next")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
          {selected && (
            <section
              aria-label={t("expenses.receipt")}
              className="order-first min-w-0 lg:order-last"
            >
              {review && <SpendSafetyPanel {...safety} />}
              {!review && draft.isLoading && (
                <LoadingSkeleton variant="form" label={t("expenses.receiptEmail.loading")} />
              )}
              {!review && draft.isError && (
                <div className="space-y-2">
                  <p role="alert">{t("expenses.receiptEmail.loadFailed")}</p>
                  <Button type="button" variant="outline" onClick={() => void draft.refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              )}
              {!review && draft.data && (
                <div className="space-y-3">
                  <Button asChild variant="outline">
                    <Link
                      to={`/finance/documents?source=expense&recordId=${encodeURIComponent(draft.data.id)}`}
                    >
                      {t("financeDocuments.view")}
                    </Link>
                  </Button>
                  <ReceiptDraftForm
                    key={draft.data.id}
                    draft={draft.data}
                    workspaceId={workspaceId}
                    canReview={Boolean(list.data?.canReview)}
                    onChange={changed}
                  />
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </PageLayout>
  );
}

export default function ReceiptInboxPage() {
  const { activeWorkspaceId } = useWorkspace();
  return activeWorkspaceId ? (
    <ReceiptInbox key={activeWorkspaceId} workspaceId={activeWorkspaceId} />
  ) : null;
}
