import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { PaginationSummary } from "@corely/web-shared/shared/components/pagination-summary";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@corely/ui";
import { Button } from "@corely/ui";
import { Badge } from "@corely/ui";
import { Alert, AlertDescription } from "@corely/ui";
import { CreditCard, AlertCircle, Power, PowerOff } from "lucide-react";
import { useTenants } from "../../hooks/useTenants";
import { useUpdateTenant } from "../../hooks/useUpdateTenant";
import type { TenantDto, TenantListItem, UpdateTenantInput } from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { setTenantAdminSession } from "@corely/web-shared/lib/tenant-admin-session";
import { TenantAdminSessionSchema } from "@corely/contracts";
import {
  hasPermission,
  useCanManageTenants,
  useEffectivePermissions,
  useIsHostScope,
} from "@/shared/lib/permissions";
import { useTranslation } from "react-i18next";
import { TenantPlanModal } from "./TenantPlanModal";
import {
  ActiveFilterChips,
  FilterPanel,
  ListToolbar,
  useListUrlState,
  type FilterFieldDef,
} from "@/shared/list-kit";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@corely/ui";

export function TenantsListPage() {
  const uiCopy = useUiCopy("ui.platform-tenant-management-tenantslistpage");
  const { t } = useTranslation();
  const { data: effectivePermissions } = useEffectivePermissions();
  const canOpenTenant =
    useIsHostScope() && hasPermission(effectivePermissions?.permissions, "platform.tenants.access");
  const [openingTenant, setOpeningTenant] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  async function openTenant(tenant: TenantDto) {
    setOpeningTenant(tenant.id);
    setOpenError(null);
    try {
      const result = await apiClient.post(
        "/platform/tenants/" + encodeURIComponent(tenant.id) + "/admin-session",
        undefined,
        { workspaceScope: "none" }
      );
      setTenantAdminSession(TenantAdminSessionSchema.parse(result));
      window.location.assign("/dashboard");
    } catch {
      setOpenError(tenant.id);
      setOpeningTenant(null);
    }
  }
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [state, setUrlState] = useListUrlState(
    { pageSize: 20, sort: "createdAt:desc" },
    { storageKey: "tenants-list-v1" }
  );
  const statusFilter = useMemo<TenantDto["status"] | undefined>(() => {
    const filter = state.filters?.find((item) => item.field === "status" && item.operator === "eq");
    const value = String(filter?.value ?? "");
    return value === "ACTIVE" || value === "SUSPENDED" || value === "ARCHIVED" ? value : undefined;
  }, [state.filters]);
  const { data, isLoading, error } = useTenants({
    q: state.q,
    page: state.page,
    pageSize: state.pageSize,
    sort: state.sort,
    status: statusFilter,
  });
  const tenants = data?.tenants ?? [];
  const pageInfo = data?.pageInfo;
  const { mutate: updateTenant, isPending: isUpdating } = useUpdateTenant();
  const { can: canManageTenants } = useCanManageTenants();

  const [selectedTenantForPlan, setSelectedTenantForPlan] = useState<TenantDto | null>(null);
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);

  const filterFields = useMemo<FilterFieldDef[]>(
    () => [
      {
        key: "status",
        label: t("tenants.status"),
        type: "select",
        options: [
          { label: t("common.active"), value: "ACTIVE" },
          { label: t("common.suspended"), value: "SUSPENDED" },
          { label: "Archived", value: "ARCHIVED" },
        ],
      },
    ],
    [t]
  );

  const toggleStatus = (tenant: TenantDto) => {
    const nextStatus = tenant.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    const confirmMessage =
      nextStatus === "SUSPENDED" ? t("tenants.confirmDeactivate") : t("tenants.confirmActivate");

    if (window.confirm(confirmMessage)) {
      updateTenant({
        tenantId: tenant.id,
        input: { status: nextStatus },
      });
    }
  };

  const handleUpdatePlan = (tenantId: string, input: UpdateTenantInput) => {
    updateTenant(
      { tenantId, input },
      {
        onSuccess: () => {
          setIsPlanModalOpen(false);
          setSelectedTenantForPlan(null);
        },
      }
    );
  };

  if (isLoading) {
    return <PageLoadingSkeleton variant="list" />;
  }

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{uiCopy("failed-to-load-tenants")}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-h1 text-foreground">{t("tenants.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("tenants.description")}</p>
        </div>
        {canManageTenants ? (
          <Button asChild variant="accent">
            <Link to="/settings/tenants/new">{t("tenants.addTenant")}</Link>
          </Button>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("tenants.listTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ListToolbar
            search={state.q}
            placeholder={uiCopy("tenant-search-placeholder")}
            onSearchChange={(value) => setUrlState({ q: value, page: 1 })}
            sort={state.sort}
            onSortChange={(value) => setUrlState({ sort: value, page: 1 })}
            sortOptions={[
              { label: `${t("common.name")} (A-Z)`, value: "name:asc" },
              { label: `${t("common.name")} (Z-A)`, value: "name:desc" },
              { label: `${t("tenants.slug")} (A-Z)`, value: "slug:asc" },
              { label: `${t("tenants.slug")} (Z-A)`, value: "slug:desc" },
              { label: "Created (Newest)", value: "createdAt:desc" },
              { label: "Created (Oldest)", value: "createdAt:asc" },
            ]}
            onFilterClick={() => setIsFilterOpen(true)}
            filterCount={state.filters?.length}
          />
          {(state.filters?.length ?? 0) > 0 ? (
            <ActiveFilterChips
              filters={state.filters ?? []}
              onRemove={(filter) => {
                const next = state.filters?.filter((entry) => entry !== filter) ?? [];
                setUrlState({ filters: next, page: 1 });
              }}
              onClearAll={() => setUrlState({ filters: [], page: 1 })}
            />
          ) : null}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{uiCopy("platform-tenant-name")}</TableHead>
                <TableHead>{uiCopy("signup-email")}</TableHead>
                <TableHead>{t("tenants.slug")}</TableHead>
                <TableHead>{t("tenants.status")}</TableHead>
                <TableHead>{uiCopy("plan")}</TableHead>
                <TableHead>{t("tenants.tenantId")}</TableHead>
                <TableHead className="text-right">{t("tenants.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenants.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    {t("tenants.noTenants")}
                  </TableCell>
                </TableRow>
              ) : (
                tenants.map((tenant: TenantListItem) => (
                  <TableRow key={tenant.id} data-testid={`tenant-row-${tenant.id}`}>
                    <TableCell className="font-medium">
                      {tenant.name}
                      {tenant.workspaceNames?.length ? (
                        <div className="mt-1 whitespace-normal text-xs font-normal text-muted-foreground">
                          {uiCopy("workspace-names")} {tenant.workspaceNames.join(", ")}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-normal break-all">
                      {tenant.signupEmail ?? (
                        <span className="text-muted-foreground">{uiCopy("no-signup-email")}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{tenant.slug}</TableCell>
                    <TableCell>
                      <Badge variant={tenant.status === "ACTIVE" ? "success" : "secondary"}>
                        {tenant.status === "ACTIVE" ? t("common.active") : t("common.suspended")}
                      </Badge>
                    </TableCell>
                    <TableCell data-testid={`tenant-plan-${tenant.id}`}>
                      {tenant.plan ? (
                        <div className="flex flex-col gap-0.5" data-testid="tenant-plan-details">
                          <span
                            className="font-medium capitalize text-sm"
                            data-testid="tenant-plan-name"
                          >
                            {tenant.plan}
                          </span>
                          <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
                            {tenant.planStatus || uiCopy("active")} •{" "}
                            {tenant.billingMethod || uiCopy("stripe")}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-sm italic">
                          {uiCopy("no-plan")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground font-mono">
                      {tenant.id}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-2 xl:flex-nowrap">
                        {canOpenTenant && tenant.status === "ACTIVE" ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={openingTenant !== null}
                            onClick={() => void openTenant(tenant)}
                          >
                            {openingTenant === tenant.id
                              ? t("tenants.openingAdminSession")
                              : t("tenants.openAdminSession")}
                          </Button>
                        ) : null}
                        {canManageTenants ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isUpdating}
                            onClick={() => toggleStatus(tenant)}
                            title={
                              tenant.status === "ACTIVE"
                                ? t("common.deactivate")
                                : t("common.activate")
                            }
                          >
                            {tenant.status === "ACTIVE" ? (
                              <PowerOff className="h-4 w-4 text-destructive" />
                            ) : (
                              <Power className="h-4 w-4 text-success" />
                            )}
                          </Button>
                        ) : null}
                        {canManageTenants ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isUpdating}
                            onClick={() => {
                              setSelectedTenantForPlan(tenant);
                              setIsPlanModalOpen(true);
                            }}
                            title={uiCopy("manage-plan")}
                            data-testid={`manage-plan-${tenant.id}`}
                          >
                            <CreditCard className="h-4 w-4 text-primary" />
                          </Button>
                        ) : null}
                        <Button variant="outline" size="sm" asChild>
                          <Link to={`/settings/tenants/${tenant.id}`}>{t("tenants.manage")}</Link>
                        </Button>
                      </div>
                      {openError === tenant.id ? (
                        <p className="mt-2 text-sm text-destructive" role="alert">
                          {t("tenants.openAdminSessionError")}
                        </p>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {pageInfo ? (
            <Pagination>
              <PaginationContent>
                <PaginationItem>
                  <span className="text-sm text-muted-foreground mr-4">
                    <PaginationSummary
                      page={pageInfo.page}
                      pages={Math.max(1, Math.ceil(pageInfo.total / pageInfo.pageSize))}
                    />
                  </span>
                </PaginationItem>
                <PaginationItem>
                  <PaginationPrevious
                    onClick={() => state.page > 1 && setUrlState({ page: state.page - 1 })}
                    className={
                      state.page <= 1 ? "pointer-events-none opacity-50" : "cursor-pointer"
                    }
                  />
                </PaginationItem>
                <PaginationItem>
                  <PaginationNext
                    onClick={() => pageInfo.hasNextPage && setUrlState({ page: state.page + 1 })}
                    className={
                      !pageInfo.hasNextPage ? "pointer-events-none opacity-50" : "cursor-pointer"
                    }
                  />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          ) : null}
        </CardContent>
      </Card>

      <FilterPanel
        open={isFilterOpen}
        onOpenChange={setIsFilterOpen}
        filters={state.filters ?? []}
        onApply={(filters) => setUrlState({ filters, page: 1 })}
        fields={filterFields}
      />

      <TenantPlanModal
        tenant={selectedTenantForPlan}
        isOpen={isPlanModalOpen}
        onOpenChange={setIsPlanModalOpen}
        onSave={handleUpdatePlan}
        isSaving={isUpdating}
      />
    </div>
  );
}
