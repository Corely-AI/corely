import React, { useState } from "react";
import type { ListVendorBillsInput } from "@corely/contracts";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, MoreHorizontal, Check, Upload, CreditCard, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { Badge } from "@corely/ui";
import {
  LoadingSkeleton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@corely/ui";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { purchasingApi } from "@/lib/purchasing-api";
import { EmptyState } from "@/shared/components/EmptyState";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { canRecordVendorBillPayment, formatVendorBillMoney } from "../vendor-bill-money";
import { CrudListPageLayout } from "@/shared/crud";
import { VendorBillImportDialog } from "../components/vendor-bill-import-dialog";
import { usePaymentBatchCopy } from "@/modules/payment-batches";
import { VendorBillExportDialog } from "../components/vendor-bill-export-dialog";

export default function VendorBillsPage() {
  const { t, i18n } = useTranslation();
  const { copy: batches } = usePaymentBatchCopy();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions().data?.permissions;
  const canWrite = hasPermission(permissions, "purchasing.write");
  const canRead = hasPermission(permissions, "purchasing.read");
  const [payable, setPayable] = useState<ListVendorBillsInput["payable"]>();
  const [pagination, setPagination] = useState<{
    workspaceId: string | null | undefined;
    cursors: string[];
  }>();
  const cursors = pagination?.workspaceId === activeWorkspaceId ? (pagination?.cursors ?? []) : [];
  const asOf =
    payable === "OVERDUE" ? new Intl.DateTimeFormat("sv-SE").format(new Date()) : undefined;

  const { data, isLoading, isError } = useQuery({
    queryKey: ["vendorBills", activeWorkspaceId, payable, asOf, cursors.at(-1)],
    queryFn: () => purchasingApi.listVendorBills({ payable, asOf, cursor: cursors.at(-1) }),
    enabled: Boolean(activeWorkspaceId),
  });

  const approve = useMutation({
    mutationFn: (id: string) => purchasingApi.approveVendorBill(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] }),
  });

  const post = useMutation({
    mutationFn: (id: string) => purchasingApi.postVendorBill(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] }),
  });

  const voidBill = useMutation({
    mutationFn: (id: string) => purchasingApi.voidVendorBill(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["vendorBills", activeWorkspaceId] }),
  });

  const bills = data?.items ?? [];
  const actionError = approve.error ?? post.error ?? voidBill.error;

  return (
    <CrudListPageLayout
      title={t("purchasing.vendorBills.title")}
      primaryAction={
        canWrite && (
          <div className="flex flex-wrap gap-2">
            {activeWorkspaceId && canRead && (
              <Button variant="outline" asChild>
                <Link to="/finance/payment-batches?source=BILL">{batches.title}</Link>
              </Button>
            )}
            <Button variant="accent" onClick={() => navigate("/purchasing/vendor-bills/new")}>
              <Plus className="h-4 w-4" />
              {t("purchasing.vendorBills.new")}
            </Button>
            {activeWorkspaceId && (
              <VendorBillImportDialog key={activeWorkspaceId} workspaceId={activeWorkspaceId} />
            )}
            {activeWorkspaceId && (
              <VendorBillExportDialog
                key={`exports:${activeWorkspaceId}`}
                workspaceId={activeWorkspaceId}
                bills={bills}
              />
            )}
            <Button variant="outline" onClick={() => navigate("/purchasing/copilot")}>
              {t("purchasing.vendorBills.aiCreate")}
            </Button>
          </div>
        )
      }
      afterHeading={
        <div className="space-y-2">
          <Button variant="outline" asChild>
            <Link to="/finance/documents?source=supplier">{t("financeDocuments.title")}</Link>
          </Button>
          {actionError && (
            <p className="text-sm text-destructive" role="alert">
              {actionError.message}
            </p>
          )}
        </div>
      }
      filters={
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t("purchasing.billReview.payableFilter")}
          <select
            className="rounded-md border bg-background px-2 py-1"
            value={payable ?? ""}
            onChange={(event) => {
              const value = event.target.value;
              setPayable(value === "OUTSTANDING" || value === "OVERDUE" ? value : undefined);
              setPagination(undefined);
            }}
          >
            <option value="">{t("purchasing.billReview.allBills")}</option>
            <option value="OUTSTANDING">{t("purchasing.billReview.settlement.OUTSTANDING")}</option>
            <option value="OVERDUE">{t("purchasing.billReview.overdue")}</option>
          </select>
        </label>
      }
    >
      {isLoading ? (
        <LoadingSkeleton variant="list" label={t("purchasing.invoiceEmail.loading")} />
      ) : isError && !data ? (
        <p className="p-4 text-sm text-destructive" role="alert">
          {t("purchasing.vendorBills.loadFailed")}
        </p>
      ) : bills.length === 0 ? (
        <EmptyState
          title={t(
            payable ? "purchasing.billReview.noBalances" : "purchasing.vendorBills.emptyTitle"
          )}
          description={payable ? undefined : t("purchasing.vendorBills.emptyDescription")}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <th className="text-left text-sm font-medium text-muted-foreground px-4 py-3">
                  {t("purchasing.vendorBills.columns.number")}
                </th>
                <th className="text-left text-sm font-medium text-muted-foreground px-4 py-3">
                  {t("purchasing.fields.supplier")}
                </th>
                <th className="text-left text-sm font-medium text-muted-foreground px-4 py-3">
                  {t("common.status")}
                </th>
                <th className="text-left text-sm font-medium text-muted-foreground px-4 py-3">
                  {t("purchasing.fields.dueDate")}
                </th>
                <th className="text-right text-sm font-medium text-muted-foreground px-4 py-3">
                  {t("purchasing.vendorBills.amounts.total")}
                </th>
                {payable && (
                  <th className="text-right text-sm font-medium text-muted-foreground px-4 py-3">
                    {t("purchasing.vendorBills.amounts.due")}
                  </th>
                )}
                <th className="w-12"></th>
              </tr>
            </thead>
            <tbody>
              {bills.map((bill) => (
                <tr
                  key={bill.id}
                  className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors"
                >
                  <td className="px-4 py-3 text-sm font-medium">
                    <Link className="hover:underline" to={`/purchasing/vendor-bills/${bill.id}`}>
                      {bill.billNumber || bill.sourceFilename || t("purchasing.statuses.draft")}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-sm">{bill.supplierPartyId ?? "—"}</td>
                  <td className="px-4 py-3">
                    <Badge>{t(`purchasing.statuses.${bill.status.toLowerCase()}`)}</Badge>
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {bill.dueDate
                      ? new Intl.DateTimeFormat(i18n.t("common.locale"), {
                          dateStyle: "medium",
                          timeZone: "UTC",
                        }).format(new Date(bill.dueDate))
                      : "—"}
                  </td>
                  <td className="px-4 py-3 text-sm text-right font-medium">
                    {formatVendorBillMoney(
                      bill.totals.totalCents,
                      bill.currency,
                      i18n.t("common.locale"),
                      bill.amountScale
                    )}
                  </td>
                  {payable && (
                    <td className="px-4 py-3 text-sm text-right font-medium">
                      {formatVendorBillMoney(
                        bill.totals.dueCents,
                        bill.currency,
                        i18n.t("common.locale"),
                        bill.amountScale
                      )}
                    </td>
                  )}
                  <td className="px-2 py-3 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8">
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuLabel>{t("common.actions")}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => navigate(`/purchasing/vendor-bills/${bill.id}`)}
                        >
                          {t("common.view")}
                        </DropdownMenuItem>
                        {canWrite && bill.status === "DRAFT" && !bill.sourceFilename && (
                          <DropdownMenuItem onClick={() => approve.mutate(bill.id)}>
                            <Check className="mr-2 h-4 w-4" />
                            {t("purchasing.actions.approve")}
                          </DropdownMenuItem>
                        )}
                        {canWrite && bill.status === "APPROVED" && (
                          <DropdownMenuItem onClick={() => post.mutate(bill.id)}>
                            <Upload className="mr-2 h-4 w-4" />
                            {t("purchasing.actions.post")}
                          </DropdownMenuItem>
                        )}
                        {canWrite && canRecordVendorBillPayment(bill) && (
                          <DropdownMenuItem
                            onClick={() => navigate(`/purchasing/vendor-bills/${bill.id}/pay`)}
                          >
                            <CreditCard className="mr-2 h-4 w-4" />
                            {t(
                              bill.allowsExternalSettlement
                                ? "purchasing.billReview.confirmPayment"
                                : "purchasing.actions.recordPayment"
                            )}
                          </DropdownMenuItem>
                        )}
                        {canWrite && (bill.status === "DRAFT" || bill.status === "APPROVED") && (
                          <DropdownMenuItem onClick={() => voidBill.mutate(bill.id)}>
                            <XCircle className="mr-2 h-4 w-4" />
                            {t("purchasing.actions.void")}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(data?.nextCursor || cursors.length > 0) && (
        <div className="flex justify-end gap-2 p-3">
          <Button
            size="sm"
            variant="outline"
            disabled={!cursors.length || isLoading}
            onClick={() =>
              setPagination({ workspaceId: activeWorkspaceId, cursors: cursors.slice(0, -1) })
            }
          >
            {t("purchasing.billReview.previous")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!data?.nextCursor || isLoading}
            onClick={() => {
              if (data?.nextCursor) {
                setPagination({
                  workspaceId: activeWorkspaceId,
                  cursors: [...cursors, data.nextCursor],
                });
              }
            }}
          >
            {t("purchasing.billReview.next")}
          </Button>
        </div>
      )}
    </CrudListPageLayout>
  );
}
