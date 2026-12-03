import { useState } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Building2, Users, Plus } from "lucide-react";
import { Button, Input, LoadingSkeleton, Card, CardContent } from "@corely/ui";
import type { PartyKind } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function CrmIdentityList({ kind }: { kind: PartyKind }) {
  const { t } = useTranslation();
  const { key, canManage } = useCrmIdentityContext();
  const [q, setQ] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const base = kind === "INDIVIDUAL" ? "/crm/contacts" : "/crm/companies";
  const label = kind === "INDIVIDUAL" ? "people" : "companies";
  const Icon = kind === "INDIVIDUAL" ? Users : Building2;
  const query = useInfiniteQuery({
    queryKey: key("list", kind, q, includeArchived),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      crmIdentitiesApi.list({ kind, q, includeArchived, cursor: pageParam, pageSize: 30 }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    meta: { persist: false },
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-h1">{t(`crm.directory.${label}`)}</h1>
        {canManage && (
          <Button asChild variant="accent">
            <Link to={`${base}/new`}>
              <Plus className="size-4" />
              {t(kind === "INDIVIDUAL" ? "crm.directory.newPerson" : "crm.directory.newCompany")}
            </Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Input
          aria-label={t("crm.directory.search")}
          placeholder={t("crm.directory.search")}
          className="max-w-sm"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => setIncludeArchived(event.target.checked)}
          />
          {t("crm.directory.includeArchived")}
        </label>
      </div>
      {query.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : query.isError && !query.data ? (
        <div role="alert" className="space-y-3">
          <p>{t("common.error")}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 flex flex-col items-center gap-3">
            <Icon className="size-8 text-muted-foreground" />
            <p>{t("crm.directory.empty")}</p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                className="block rounded-lg border bg-card p-4 hover:bg-accent/20 focus-visible:outline-ring"
                to={`${base}/${item.id}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{item.displayName}</span>
                  {item.archivedAt && (
                    <span className="text-sm text-muted-foreground">{t("common.archived")}</span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground break-words">
                  {[item.email, item.phone].filter(Boolean).join(" · ")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {query.isFetchNextPageError && <p role="alert">{t("common.error")}</p>}
      {query.hasNextPage && (
        <Button
          variant="outline"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? t("common.loading") : t("common.loadMore")}
        </Button>
      )}
    </div>
  );
}
