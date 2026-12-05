import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import {
  useInvoicesApi,
  useInvoiceCustomersApi,
  useInvoiceKeys,
  useInvoiceNavigate,
} from "../invoice-runtime";
import { useInvoiceRuntime } from "../invoice-runtime";
import { useSendInvoice } from "../hooks/use-send-invoice";
import { SendInvoiceDialog } from "../components/SendInvoiceDialog";
import { copyInvoiceDraftLines, InvoiceCopyAmountBasisError } from "../utils/invoice-form-values";
import React, { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";

import { Copy, Download, Edit, FileText, Mail, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { formatMinorUnitMoney, formatDate } from "@corely/web-shared/shared/lib/formatters";
import { EmptyState } from "@corely/web-shared/shared/components/EmptyState";
import { Badge } from "@corely/ui";
import { Button } from "@corely/ui";
import { Checkbox } from "@corely/ui";

import {
  CrudListPageLayout,
  CrudRowActions,
  ConfirmDeleteDialog,
} from "@corely/web-shared/shared/crud";
import {
  ListToolbar,
  ActiveFilterChips,
  useListUrlState,
  FilterPanel,
  type FilterFieldDef,
} from "@corely/web-shared/shared/list-kit";

import type { InvoiceStatus } from "@corely/web-shared/shared/types";
import { TableLoadingSkeleton, Pagination, PaginationContent, PaginationItem } from "@corely/ui";

export default function InvoicesPage({ afterHeading }: { afterHeading?: ReactNode } = {}) {
  const uiCopy = useUiCopy("ui.invoices-invoicespage");
  const runtime = useInvoiceRuntime();
  const invoicesApi = useInvoicesApi();
  const customersApi = useInvoiceCustomersApi();
  const invoiceQueryKeys = useInvoiceKeys();
  const customerKeys = useInvoiceKeys("customers");
  const { t, i18n } = useTranslation();
  const navigate = useInvoiceNavigate();
  const locale = i18n.language === "en" ? "en-DE" : t("common.locale");
  const queryClient = useQueryClient();
  const [isFilterOpen, setIsFilterOpen] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());

  // URL State
  const [state, setUrlState] = useListUrlState(
    {
      pageSize: 20,
      sort: "createdAt:desc", // Default sort
    },
    runtime ? undefined : { storageKey: "invoices-list-v1" }
  );

  // Queries
  const {
    data: listData,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: [...invoiceQueryKeys.list(), state],
    queryFn: () => invoicesApi.listInvoices(state),
    placeholderData: keepPreviousData,
  });

  const { data: customersData } = useQuery({
    queryKey: customerKeys.list(),
    queryFn: () => customersApi.listCustomers(),
    enabled: !runtime,
  });

  const invoices = listData?.items ?? [];
  const pageInfo = listData?.pageInfo;
  const customers = customersData?.customers ?? [];

  const getCustomerName = (customerPartyId: string, billToName?: string | null) =>
    billToName ||
    customers.find((c) => c.id === customerPartyId)?.displayName ||
    t("customers.unknown");

  // Filter Fields
  const filterFields = React.useMemo<FilterFieldDef[]>(() => {
    const fields: FilterFieldDef[] = [
      {
        key: "status",
        label: t("invoices.statusLabel"),
        type: "select",
        options: ["DRAFT", "ISSUED", "PAID", "OVERDUE", "CANCELLED"].map((s) => ({
          label: t(`invoices.statuses.${s.toLowerCase()}`),
          value: s,
        })),
      },
      { key: "number", label: t("invoices.invoiceNumber"), type: "text" },
      // { key: "totalCents", label: "Amount (cents)", type: "number" }, // TODO: Better handling
      { key: "issuedAt", label: t("invoices.date"), type: "date" },
    ];

    if (customers.length > 0) {
      fields.push({
        key: "customerPartyId",
        label: t("invoices.customer"),
        type: "select",
        options: customers.map((c) => ({ label: c.displayName, value: c.id })),
      });
    }

    return fields;
  }, [t, customers]);

  // Mutations
  const duplicateInvoice = useMutation({
    mutationFn: async (invoiceId: string) => {
      const { invoice } = await invoicesApi.getInvoice(invoiceId);
      return invoicesApi.createInvoice({
        customerPartyId: invoice.customerPartyId,
        currency: invoice.currency,
        ...(invoice.currency === "VND" && { legalEntityId: invoice.legalEntityId ?? undefined }),
        invoiceDate: invoice.invoiceDate ?? undefined,
        dueDate: invoice.dueDate ?? undefined,
        notes: invoice.notes ?? undefined,
        terms: invoice.terms ?? undefined,
        lineItems: copyInvoiceDraftLines(invoice),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.list() });
      toast.success(uiCopy("invoice-duplicated"));
    },
    onError: (error) => {
      console.error("Duplicate invoice failed", error);
      toast.error(
        error instanceof InvoiceCopyAmountBasisError
          ? t("invoices.vietnameseVat.copyRequiresWholeDong")
          : uiCopy("failed-to-duplicate-invoice")
      );
    },
  });

  const send = useSendInvoice();

  const cancelInvoice = useMutation({
    mutationFn: (invoiceId: string) => invoicesApi.cancelInvoice(invoiceId, "Soft delete"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.list() });
      toast.success(uiCopy("invoice-deleted-soft"));
    },
    onError: (error) => {
      console.error("Delete invoice failed", error);
      toast.error(uiCopy("failed-to-delete-invoice"));
    },
  });

  const downloadPdf = useMutation({
    mutationFn: async ({ invoiceId, status }: { invoiceId: string; status: string }) => {
      if (status === "DRAFT") {
        await invoicesApi.finalizeInvoice(invoiceId);
      }
      return invoicesApi.downloadInvoicePdf(invoiceId, { forceRegenerate: true });
    },
    onSuccess: (data, variables) => {
      if (variables.status === "DRAFT") {
        void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.list() });
        toast.success(t("invoices.issued"));
      }
      if (data.status === "READY" && data.downloadUrl) {
        window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
        return;
      }
      toast.info(uiCopy("pdf-is-being-prepared"), {
        description: "We started generating the PDF. Please try again in a moment.",
      });
    },
    onError: (error) => {
      console.error("Download PDF failed", error);
      toast.error(uiCopy("failed-to-download-invoice"));
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      await Promise.all(ids.map((id) => invoicesApi.cancelInvoice(id, "Bulk delete")));
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.list() });
      toast.success(uiCopy("invoices-deleted"));
      setSelectedIds(new Set());
    },
    onError: () => toast.error(uiCopy("failed-to-delete-invoices")),
  });

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const allSelected = invoices.length > 0 && invoices.every((i) => selectedIds.has(i.id));

  if (isError) {
    return (
      <section role="alert" className="space-y-4 p-6">
        <p>{t("common.error")}</p>
        <Button
          onClick={() => {
            void refetch();
          }}
        >
          {t("common.retry", { defaultValue: "Try again" })}
        </Button>
      </section>
    );
  }
  // Renderers
  return (
    <CrudListPageLayout
      title={t("invoices.title")}
      afterHeading={afterHeading}
      primaryAction={
        <Button
          variant="accent"
          data-testid="create-invoice-button"
          onClick={() => navigate("/invoices/new")}
        >
          <Plus className="h-4 w-4" />
          {t("invoices.createInvoice")}
        </Button>
      }
      toolbar={
        <ListToolbar
          search={state.q}
          onSearchChange={(v) => setUrlState({ q: v, page: 1 })}
          sort={state.sort}
          onSortChange={(v) => setUrlState({ sort: v })}
          sortOptions={[
            { label: "Created date (Newest)", value: "createdAt:desc" },
            { label: "Created date (Oldest)", value: "createdAt:asc" },
            { label: "Issued date (Newest)", value: "issuedAt:desc" },
            { label: "Issued date (Oldest)", value: "issuedAt:asc" },
            { label: "Due date (Latest)", value: "dueDate:desc" },
            { label: "Due date (Earliest)", value: "dueDate:asc" },
            { label: "Amount (High-Low)", value: "totalCents:desc" },
            { label: "Amount (Low-High)", value: "totalCents:asc" },
            { label: "Number", value: "number:desc" },
          ]}
          onFilterClick={() => setIsFilterOpen(true)}
          filterCount={state.filters?.length}
        />
      }
      filters={
        (state.filters?.length ?? 0) > 0 ? (
          <ActiveFilterChips
            filters={state.filters ?? []}
            onRemove={(f) => {
              const newFilters = state.filters?.filter((x) => x !== f) ?? [];
              setUrlState({ filters: newFilters, page: 1 });
            }}
            onClearAll={() => setUrlState({ filters: [], page: 1 })}
          />
        ) : undefined
      }
    >
      {invoices.length === 0 && !isLoading ? (
        <EmptyState
          icon={FileText}
          title={t("invoices.noInvoices")}
          description={t("invoices.noInvoicesDescription")}
          action={
            <Button variant="outline" onClick={() => setUrlState({ q: "", filters: [] })}>
              {uiCopy("clear-filters")}
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {selectedIds.size > 0 ? (
            <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/40 rounded-t-md">
              <div className="text-sm text-muted-foreground">
                {t("common.selectedCount", { count: selectedIds.size })}
              </div>
              <ConfirmDeleteDialog
                trigger={
                  <Button variant="outline" size="sm" disabled={bulkDeleteMutation.isPending}>
                    {uiCopy("delete-selected")}
                  </Button>
                }
                title={uiCopy("delete-selected-invoices")}
                description={uiCopy("this-will-cancel-and")}
                isLoading={bulkDeleteMutation.isPending}
                onConfirm={() => bulkDeleteMutation.mutate(Array.from(selectedIds))}
              />
            </div>
          ) : null}
          <div className="rounded-md border border-border">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="w-12 px-4 py-3">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedIds(new Set(invoices.map((i) => i.id)));
                        } else {
                          setSelectedIds(new Set());
                        }
                      }}
                      aria-label={uiCopy("select-all")}
                    />
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-muted-foreground">
                    {t("invoices.invoiceNumber")}
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-muted-foreground">
                    {t("invoices.customer")}
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-muted-foreground">
                    {t("invoices.date")}
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-muted-foreground">
                    {t("invoices.statusLabel")}
                  </th>
                  <th className="px-4 py-3 text-right text-sm font-medium text-muted-foreground">
                    {t("invoices.amount")}
                  </th>
                  <th className="w-[50px]"></th>
                </tr>
              </thead>
              <tbody>
                {/* Loader or items */}
                {isLoading ? (
                  <TableLoadingSkeleton columns={7} label={t("common.loading")} />
                ) : (
                  invoices.map((invoice) => (
                    <tr
                      key={invoice.id}
                      data-testid={`invoice-row-${invoice.id}`}
                      className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <Checkbox
                          checked={selectedIds.has(invoice.id)}
                          onCheckedChange={() => toggleSelection(invoice.id)}
                          aria-label={t("invoices.focused.selectInvoice", { id: invoice.id })}
                        />
                      </td>
                      <td className="px-4 py-3 text-sm font-medium">
                        {invoice.number || t("invoices.statuses.draft")}
                      </td>
                      <td className="px-4 py-3 text-sm">
                        {getCustomerName(invoice.customerPartyId, invoice.billToName)}
                      </td>
                      <td className="px-4 py-3 text-sm">
                        {formatDate(invoice.issuedAt || invoice.createdAt, locale)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={invoice.status.toLowerCase() as InvoiceStatus}
                          data-testid={`invoice-status-${invoice.status}`}
                        >
                          {t(`invoices.statuses.${invoice.status.toLowerCase()}`)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-sm text-right font-medium">
                        {formatMinorUnitMoney(
                          invoice.totals.totalCents,
                          locale,
                          invoice.currency,
                          invoice.currency === "VND" ? invoice.amountScale : undefined
                        )}
                      </td>
                      <td className="px-2 py-3">
                        <CrudRowActions
                          primaryAction={{
                            label: t("common.view"),
                            href:
                              runtime?.route(`/invoices/${invoice.id}`) ??
                              `/invoices/${invoice.id}`,
                            "data-testid": `view-invoice-${invoice.id}`,
                          }}
                          secondaryActions={[
                            {
                              label: t("common.edit"),
                              href:
                                runtime?.route(`/invoices/${invoice.id}/edit`) ??
                                `/invoices/${invoice.id}/edit`,
                              icon: <Edit className="h-4 w-4" />,
                            },
                            {
                              label: t("invoices.focused.duplicate"),
                              onClick: () => duplicateInvoice.mutate(invoice.id),
                              disabled: invoice.sourceType === "appointment",
                              icon: <Copy className="h-4 w-4" />,
                            },
                            {
                              label: t("common.email"),
                              onClick: () => void send.openSendDialog(invoice.id),
                              disabled: send.isFetching || send.isSending,
                              icon: <Mail className="h-4 w-4" />,
                            },
                            {
                              label: t("invoices.focused.downloadPdf"),
                              onClick: () =>
                                downloadPdf.mutate({
                                  invoiceId: invoice.id,
                                  status: invoice.status,
                                }),
                              icon: <Download className="h-4 w-4" />,
                              disabled: downloadPdf.isPending,
                            },
                            {
                              label: t("common.delete"),
                              onClick: () => cancelInvoice.mutate(invoice.id),
                              icon: <Trash2 className="h-4 w-4" />,
                              destructive: true,
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {pageInfo && (
            <Pagination>
              <PaginationContent>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={state.page <= 1}
                    onClick={() => setUrlState({ page: state.page - 1 })}
                  >
                    {t("invoices.focused.previous")}
                  </Button>
                </PaginationItem>
                <PaginationItem>
                  <span aria-current="page" className="px-4">
                    {state.page}
                  </span>
                </PaginationItem>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!pageInfo.hasNextPage}
                    onClick={() => setUrlState({ page: state.page + 1 })}
                  >
                    {t("common.next")}
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )}
        </div>
      )}
      {send.currentInvoice && (
        <SendInvoiceDialog
          open={send.isOpen}
          onOpenChange={send.setIsOpen}
          invoice={send.currentInvoice}
          onSend={send.handleSend}
          isSending={send.isSending}
        />
      )}
      <FilterPanel
        open={isFilterOpen}
        onOpenChange={setIsFilterOpen}
        filters={state.filters ?? []}
        onApply={(newFilters) => setUrlState({ filters: newFilters, page: 1 })}
        fields={filterFields}
      />
    </CrudListPageLayout>
  );
  // End of component
}
