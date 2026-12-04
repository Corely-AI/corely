import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Building2, Plus, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { LoadingSkeleton, Input } from "@corely/ui";
import { ImportError } from "../components/crm-import-ui";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { EmptyState } from "@corely/web-shared/shared/components/EmptyState";
import type { AccountDto } from "@corely/contracts";

export default function AccountsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const { data: access } = useEffectivePermissions();
  const canManage =
    hasPermission(access?.permissions, "crm.deals.manage") &&
    hasPermission(access?.permissions, "party.customers.manage");

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["accounts", search],
    queryFn: () => crmApi.listAccounts({ q: search || undefined }),
  });

  const accounts = data?.items ?? [];

  return (
    <div
      className="p-4 sm:p-6 lg:p-8 space-y-6 animate-fade-in motion-reduce:animate-none"
      data-testid="crm-accounts-list"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 text-foreground">{t("crm.accounts.title")}</h1>
        {canManage && (
          <Button
            variant="accent"
            onClick={() => navigate("/crm/accounts/new")}
            data-testid="crm-accounts-create"
          >
            <Plus className="h-4 w-4" />
            {t("crm.accounts.new")}
          </Button>
        )}
      </div>

      <div className="flex gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label={t("crm.accounts.searchPlaceholder")}
            placeholder={t("crm.accounts.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            data-testid="crm-accounts-search"
          />
        </div>
      </div>

      {isLoading ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : isError && !data ? (
        <ImportError error={error} detail={t("common.error")} retry={() => void refetch()} />
      ) : accounts.length === 0 ? (
        <Card data-testid="crm-accounts-empty">
          <CardContent className="p-0">
            <EmptyState
              icon={Building2}
              title={t("crm.accounts.emptyTitle")}
              description={t("crm.accounts.emptyDescription")}
            />
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3" data-testid="crm-accounts-grid">
          {accounts.map((account) => (
            <AccountRow key={account.id} account={account} />
          ))}
        </div>
      )}
    </div>
  );
}

function AccountRow({ account }: { account: AccountDto }) {
  const { t } = useTranslation();
  const statusKey =
    account.status === "ACTIVE"
      ? "active"
      : account.status === "INACTIVE"
        ? "inactive"
        : "prospect";

  return (
    <Link
      to={`/crm/accounts/${account.id}`}
      className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <Card
        className="hover:bg-accent/5 transition-colors"
        data-testid={`crm-account-row-${account.id}`}
      >
        <CardContent className="flex items-center gap-4 py-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Building2 className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-medium text-foreground truncate" data-testid="crm-account-name">
              {account.name}
            </p>
            <p className="text-sm text-muted-foreground truncate">
              {[account.email, account.phone].filter(Boolean).join(" · ") ||
                t("crm.accounts.noContactInfo")}
            </p>
          </div>
          <div className="hidden sm:flex items-center gap-3 text-sm">
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                account.status === "ACTIVE"
                  ? "bg-success/15 text-foreground"
                  : account.status === "PROSPECT"
                    ? "bg-accent/15 text-foreground"
                    : "bg-muted text-muted-foreground"
              }`}
              data-testid="crm-account-status"
            >
              {t(`crm.accounts.status.${statusKey}`)}
            </span>
            <span
              className="px-2 py-0.5 rounded-full text-xs font-medium bg-muted text-foreground"
              data-testid="crm-account-type"
            >
              {t(`crm.accounts.type.${account.accountType.toLowerCase()}`)}
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
