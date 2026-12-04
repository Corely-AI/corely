import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PartyKind } from "@corely/contracts";
import { Badge, Button, Input, LoadingSkeleton } from "@corely/ui";
import { customersApi } from "@/lib/customers-api";
import { EmptyState } from "@/shared/components/EmptyState";
import {
  CrudListPageLayout,
  CrudRowActions,
  ConfirmDeleteDialog,
  useCrudUrlState,
} from "@/shared/crud";
import { hasPermission, useEffectivePermissions } from "@/shared/lib/permissions";
import { toast } from "sonner";
import { workspaceQueryKeys } from "@/shared/workspaces/workspace-query-keys";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export default function CustomersPage() {
  const uiCopy = useUiCopy("ui.customers-customerspage");
  const { t } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const canManage = hasPermission(access?.permissions, "party.customers.manage");
  const queryClient = useQueryClient();
  const [archiveTarget, setArchiveTarget] = useState<string | null>(null);
  const [state, update] = useCrudUrlState();
  const requestedKind = state.filters?.kind;
  const kind: PartyKind | undefined =
    requestedKind === "INDIVIDUAL" || requestedKind === "ORGANIZATION" ? requestedKind : undefined;
  const includeArchived = state.filters?.includeArchived === true;
  const filters = {
    q: state.q?.trim().slice(0, 200),
    kind,
    includeArchived,
    sort: state.sort === "name" ? ("name" as const) : ("newest" as const),
    pageSize: Math.min(200, Math.max(1, Math.floor(state.pageSize))),
  };
  const directory = useInfiniteQuery({
    queryKey: workspaceQueryKeys.customers.list(filters, activeWorkspaceId),
    queryFn: ({ pageParam }) => customersApi.listCustomers({ ...filters, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
  });
  const customers = directory.data?.pages.flatMap((page) => page.customers) ?? [];
  const archive = useMutation({
    mutationFn: (id: string) => customersApi.archiveCustomer(id),
    onSuccess: async () => {
      toast.success(uiCopy("customer-archived"));
      await queryClient.invalidateQueries({
        queryKey: workspaceQueryKeys.customers.all(activeWorkspaceId),
      });
    },
    onError: () => toast.error(uiCopy("failed-to-archive-customer")),
  });
  const add = canManage ? (
    <Button asChild variant="accent" data-testid="add-customer-button">
      <Link to="/customers/new">
        <Plus className="h-4 w-4" />
        {uiCopy("add-customer")}
      </Link>
    </Button>
  ) : undefined;

  return (
    <CrudListPageLayout
      title={t("nav.customers")}
      subtitle={t("customerWorkspace.description")}
      primaryAction={add}
      toolbar={
        <>
          <Input
            className="sm:max-w-sm"
            type="search"
            aria-label={t("common.search")}
            placeholder={t("common.search")}
            value={state.q ?? ""}
            maxLength={200}
            onChange={(event) => update({ q: event.target.value })}
          />
          <select
            className="min-h-10 rounded-md border bg-background px-3 text-sm"
            aria-label={t("common.type")}
            value={kind ?? ""}
            onChange={(event) =>
              update({ filters: { ...state.filters, kind: event.target.value } })
            }
          >
            <option value="">{t("customerWorkspace.allTypes")}</option>
            <option value="INDIVIDUAL">{t("customerWorkspace.INDIVIDUAL")}</option>
            <option value="ORGANIZATION">{t("customerWorkspace.ORGANIZATION")}</option>
          </select>
          <select
            className="min-h-10 rounded-md border bg-background px-3 text-sm"
            aria-label={t("customerWorkspace.sort")}
            value={filters.sort}
            onChange={(event) => update({ sort: event.target.value })}
          >
            <option value="newest">{t("customerWorkspace.newest")}</option>
            <option value="name">{t("common.name")}</option>
          </select>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(event) =>
                update({ filters: { ...state.filters, includeArchived: event.target.checked } })
              }
            />
            {t("customerWorkspace.includeArchived")}
          </label>
        </>
      }
    >
      {directory.isPending ? (
        <LoadingSkeleton variant="list" label={uiCopy("loading-customers")} />
      ) : directory.isError && customers.length === 0 ? (
        <div role="alert" className="space-y-3 p-8 text-center">
          <p>{uiCopy("failed-to-load-customers")}</p>
          <Button variant="outline" onClick={() => void directory.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : customers.length === 0 ? (
        <EmptyState
          icon={Users}
          title={filters.q || kind ? t("common.noResults") : uiCopy("no-customers-yet")}
          description={
            filters.q || kind || !canManage ? undefined : uiCopy("create-your-first-customer")
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/50 text-muted-foreground">
                <tr>
                  {[t("common.name"), t("common.email"), t("common.phone"), uiCopy("city")].map(
                    (heading) => (
                      <th key={heading} scope="col" className="px-4 py-3 font-medium">
                        {heading}
                      </th>
                    )
                  )}
                  <th scope="col">
                    <span className="sr-only">{t("common.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {customers.map((customer) => (
                  <tr key={customer.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <Link
                        className="font-medium text-primary hover:underline"
                        to={`/customers/${customer.id}`}
                      >
                        {customer.displayName}
                      </Link>
                      {customer.archivedAt && (
                        <Badge className="ml-2" variant="secondary">
                          {t("common.archived")}
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{customer.email || "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground">{customer.phone || "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {customer.billingAddress?.city || "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <CrudRowActions
                        primaryAction={{
                          label: t("common.open"),
                          href: `/customers/${customer.id}`,
                        }}
                        secondaryActions={
                          canManage
                            ? [
                                { label: t("common.edit"), href: `/customers/${customer.id}/edit` },
                                ...(customer.archivedAt
                                  ? []
                                  : [
                                      {
                                        label: t("customerWorkspace.archive"),
                                        icon: <Archive className="h-4 w-4" />,
                                        onClick: () => setArchiveTarget(customer.id),
                                      },
                                    ]),
                              ]
                            : []
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {directory.isFetchNextPageError && (
            <p role="alert" className="px-4 pt-3">
              {uiCopy("failed-to-load-customers")}
            </p>
          )}
          {directory.hasNextPage && (
            <div className="p-4">
              <Button
                variant="outline"
                disabled={directory.isFetchingNextPage}
                onClick={() => void directory.fetchNextPage()}
              >
                {t(
                  directory.isFetchingNextPage
                    ? "common.loading"
                    : directory.isFetchNextPageError
                      ? "common.retry"
                      : "common.loadMore"
                )}
              </Button>
            </div>
          )}
        </>
      )}
      <ConfirmDeleteDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveTarget(null);
          }
        }}
        trigger={null}
        title={uiCopy("archive-customer")}
        description={uiCopy("this-will-archive-the")}
        confirmLabel={t("customerWorkspace.archive")}
        cancelLabel={t("common.cancel")}
        isLoading={archive.isPending}
        onConfirm={() => {
          if (archiveTarget) {
            archive.mutate(archiveTarget);
          }
        }}
      />
    </CrudListPageLayout>
  );
}
