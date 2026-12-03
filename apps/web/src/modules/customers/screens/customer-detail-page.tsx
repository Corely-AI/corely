import React from "react";
import { Link, useParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LoadingSkeleton,
} from "@corely/ui";
import { customersApi } from "@corely/web-shared/lib/customers-api";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { useWorkspaceConfig } from "@corely/web-shared/shared/workspaces/workspace-config-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export default function CustomerDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const { hasCapability } = useWorkspaceConfig();
  const canEdit = hasPermission(access?.permissions, "party.customers.manage");
  const crmEnabled = hasCapability("crm.advanced");
  const canReadDeals = crmEnabled && hasPermission(access?.permissions, "crm.deals.read");
  const canCreateDeal = crmEnabled && hasPermission(access?.permissions, "crm.deals.manage");
  const customer = useQuery({
    queryKey: workspaceQueryKeys.customers.detail(id, activeWorkspaceId),
    queryFn: () => customersApi.getCustomer(id, "CUSTOMER"),
    enabled: !!id,
  });
  const deals = useInfiniteQuery({
    meta: { persist: false },
    queryKey: workspaceQueryKeys.deals.list({ partyId: id }, activeWorkspaceId),
    queryFn: ({ pageParam }) => crmApi.listDeals({ partyId: id, cursor: pageParam, pageSize: 10 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    enabled: !!customer.data && canReadDeals,
  });

  if (customer.isPending) {
    return (
      <LoadingSkeleton variant="detail" className="p-6" label={t("common.loading")} withHeading />
    );
  }
  if (!customer.data) {
    return (
      <div className="space-y-4 p-6">
        <Link className="text-primary underline" to="/customers">
          {t("nav.customers")}
        </Link>
        <p role="alert">{t("customerWorkspace.loadFailed")}</p>
        <Button onClick={() => void customer.refetch()}>{t("common.retry")}</Button>
      </div>
    );
  }

  const record = customer.data;
  const address = record.billingAddress;
  const fields = [
    { label: t("common.email"), value: record.email },
    { label: t("common.phone"), value: record.phone },
    { label: t("common.website"), value: record.website },
    {
      label: t("customers.billingAddress"),
      value:
        address &&
        [
          address.line1,
          address.line2,
          [address.postalCode, address.city].filter(Boolean).join(" "),
          address.country,
        ]
          .filter(Boolean)
          .join("\n"),
    },
    { label: t("common.notes"), value: record.notes },
  ];
  const related = deals.data?.pages.flatMap((page) => page.deals) ?? [];

  return (
    <div className="space-y-5 p-4 sm:p-6 lg:p-8">
      <Link className="text-sm text-primary underline" to="/customers">
        {t("nav.customers")}
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-h1">{record.displayName}</h1>
          <Badge variant="secondary">
            {record.archivedAt ? t("common.archived") : t("customerWorkspace." + record.kind)}
          </Badge>
        </div>
        {canEdit && (
          <Button asChild variant="outline">
            <Link to={`/customers/${id}/edit`}>{t("common.edit")}</Link>
          </Button>
        )}
      </header>
      <Card>
        <CardHeader>
          <CardTitle>{t("common.details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2">
            {fields.map(({ label, value }) => (
              <div key={label} className="min-w-0">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="whitespace-pre-line break-words">{value || "—"}</dd>
              </div>
            ))}
            {record.tags?.length ? (
              <div>
                <dt className="text-sm text-muted-foreground">{t("common.tags")}</dt>
                <dd className="flex flex-wrap gap-2">
                  {record.tags.map((tag) => (
                    <Badge key={tag} variant="outline">
                      {tag}
                    </Badge>
                  ))}
                </dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>
      {(canReadDeals || (canCreateDeal && !record.archivedAt)) && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>{t("customerWorkspace.relatedDeals")}</CardTitle>
            {canCreateDeal && !record.archivedAt && (
              <Button asChild variant="outline">
                <Link to={`/crm/deals/new?partyId=${encodeURIComponent(id)}`}>
                  {t("crm.deals.newTitle")}
                </Link>
              </Button>
            )}
          </CardHeader>
          {canReadDeals && (
            <CardContent className="space-y-3">
              {deals.isPending ? (
                <LoadingSkeleton variant="list" label={t("common.loading")} />
              ) : deals.isError && related.length === 0 ? (
                <div role="alert" className="space-y-2">
                  <p>{t("customerWorkspace.dealsFailed")}</p>
                  <Button variant="outline" onClick={() => void deals.refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              ) : related.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("customerWorkspace.noDeals")}</p>
              ) : (
                <ul className="divide-y">
                  {related.map((deal) => (
                    <li
                      key={deal.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <Link
                        className="min-w-0 break-words text-primary underline"
                        to={`/crm/deals/${deal.id}`}
                      >
                        {deal.title}
                      </Link>
                      <Badge variant="secondary">
                        {t(`crm.deals.statuses.${deal.status.toLowerCase()}`)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              {related.length > 0 && deals.isError && (
                <p role="alert">{t("customerWorkspace.dealsFailed")}</p>
              )}
              {related.length > 0 && deals.isRefetchError && (
                <Button variant="outline" onClick={() => void deals.refetch()}>
                  {t("common.retry")}
                </Button>
              )}
              {deals.hasNextPage && (
                <Button
                  variant="outline"
                  disabled={deals.isFetchingNextPage}
                  onClick={() => void deals.fetchNextPage()}
                >
                  {t(
                    deals.isFetchingNextPage
                      ? "common.loading"
                      : deals.isFetchNextPageError
                        ? "common.retry"
                        : "common.loadMore"
                  )}
                </Button>
              )}
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}
