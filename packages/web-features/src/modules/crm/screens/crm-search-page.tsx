import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Search, Star } from "lucide-react";
import { CrmSearchKindSchema } from "@corely/contracts";
import {
  Button,
  Input,
  Label,
  EmptyState,
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableCell,
  TableRow,
  TableLoadingSkeleton,
} from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { crmSearchApi } from "@corely/web-shared/lib/crm-search-api";
import { useCrmSearchScope, useCrmFavorites } from "../hooks/use-crm-favorites";
import { CrmSearchGuard, CrmFavoriteButton, CrmRecordLink } from "../components/crm-search-ui";
import { CrmSelect } from "../components/crm-select";
import { ImportError } from "../components/crm-import-ui";
export default function CrmSearchPage() {
  const { key } = useCrmSearchScope();
  return (
    <CrmSearchGuard>
      <SearchContents key={JSON.stringify(key())} />
    </CrmSearchGuard>
  );
}
function SearchContents() {
  const { t } = useTranslation();
  const { key } = useCrmSearchScope();
  const favorites = useCrmFavorites();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const type = CrmSearchKindSchema.optional()
    .catch(undefined)
    .parse(params.get("type") || undefined);
  const [debounced, setDebounced] = useState(q);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => setStale(false), [q, type]);
  const query = useQuery({
    queryKey: key("search", debounced.trim(), type),
    enabled: debounced.trim().length >= 2,
    queryFn: ({ signal }) => crmSearchApi.search({ q: debounced.trim(), type, limit: 20 }, signal),
    meta: { persist: false },
  });
  function update(name: string, value: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) {
          next.set(name, value);
        } else {
          next.delete(name);
        }
        return next;
      },
      { replace: true }
    );
  }
  const busy = q.trim() !== debounced.trim() || query.isPending;
  return (
    <CrudListPageLayout
      title={t("crm.search.title")}
      subtitle={t("crm.search.help")}
      primaryAction={
        <Button asChild variant="outline">
          <Link to="/crm/favorites">
            <Star className="size-4" aria-hidden="true" />
            {t("crm.search.favorites")}
          </Link>
        </Button>
      }
      toolbar={
        <>
          <div className="w-full space-y-2 sm:max-w-md">
            <Label htmlFor="crm-search-query">{t("crm.search.query")}</Label>
            <Input
              autoFocus
              id="crm-search-query"
              value={q}
              maxLength={120}
              onChange={(event) => update("q", event.target.value)}
              placeholder={t("crm.search.placeholder")}
            />
          </div>
          <div className="w-full space-y-2 sm:max-w-56">
            <Label htmlFor="crm-search-type">{t("crm.search.type")}</Label>
            <CrmSelect
              id="crm-search-type"
              className="w-full"
              value={type ?? ""}
              onValueChange={(value) => update("type", value)}
              options={[
                { value: "", label: t("crm.search.all") },
                ...CrmSearchKindSchema.options.map((value) => ({
                  value,
                  label: t("crm.search.types." + value),
                })),
              ]}
            />
          </div>
        </>
      }
    >
      {stale && (
        <p role="alert" className="border-b p-4 text-sm text-destructive">
          {t("crm.search.stale")}
        </p>
      )}
      {favorites.query.isError && (
        <ImportError error={favorites.query.error} retry={() => void favorites.query.refetch()} />
      )}
      {q.trim().length < 2 ? (
        <EmptyState
          icon={Search}
          title={t("crm.search.start")}
          description={t("crm.search.help")}
        />
      ) : !busy && query.isError ? (
        <ImportError error={query.error} retry={() => void query.refetch()} />
      ) : !busy && !query.data?.items.length ? (
        <EmptyState
          icon={Search}
          title={t("crm.search.empty")}
          description={t("crm.search.emptyHelp")}
        />
      ) : (
        <Table className="table-fixed w-full">
          <caption className="sr-only">{t("crm.search.results")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("crm.search.record")}</TableHead>
              <TableHead className="hidden sm:table-cell sm:w-36">{t("crm.search.type")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("crm.search.details")}</TableHead>
              <TableHead className="w-20 sm:w-28 text-right">
                <Star className="ml-auto size-4 sm:hidden" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{t("crm.search.favorites")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(2)]:hidden sm:[&_tr>td:nth-child(2)]:table-cell [&_tr>td:nth-child(3)]:hidden md:[&_tr>td:nth-child(3)]:table-cell">
            {busy ? (
              <TableLoadingSkeleton columns={4} label={t("common.loading")} />
            ) : (
              query.data?.items.map((record) => (
                <TableRow key={JSON.stringify(record.target)}>
                  <TableCell className="max-w-72">
                    <CrmRecordLink
                      record={record}
                      onUnavailable={() => {
                        setStale(true);
                        void query.refetch();
                      }}
                    />
                    <p className="mt-1 text-xs text-muted-foreground sm:hidden">
                      {t("crm.search.types." + record.target.type)}
                    </p>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell [overflow-wrap:anywhere]">
                    {t("crm.search.types." + record.target.type)}
                  </TableCell>
                  <TableCell className="hidden md:table-cell max-w-72 break-words">
                    {record.context || record.subtitle || "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end">
                      <CrmFavoriteButton
                        target={record.target}
                        title={record.title || t("crm.search.untitled")}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
      {!busy && query.data?.hasMore && (
        <p role="status" className="border-t p-4 text-sm text-muted-foreground">
          {t("crm.search.more")}
        </p>
      )}
    </CrudListPageLayout>
  );
}
