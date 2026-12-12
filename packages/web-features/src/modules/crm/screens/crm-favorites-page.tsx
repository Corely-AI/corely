import { useRef } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowUp, ArrowDown, ArrowUpDown, Search, Star } from "lucide-react";
import {
  Button,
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
import { useCrmScopeSignal, useCrmFavorites } from "../hooks/use-crm-favorites";
import { CrmSearchGuard, CrmFavoriteButton, CrmRecordLink } from "../components/crm-search-ui";
import { ImportError } from "../components/crm-import-ui";
export default function CrmFavoritesPage() {
  const { key } = useCrmFavorites();
  return (
    <CrmSearchGuard>
      <FavoritesContents key={JSON.stringify(key())} />
    </CrmSearchGuard>
  );
}
function FavoritesContents() {
  const { t } = useTranslation();
  const { query, favoritesKey } = useCrmFavorites();
  const client = useQueryClient();
  const pending = useRef<{ signature: string; key: string }>();
  const signal = useCrmScopeSignal();
  const mutation = useMutation({
    mutationFn: async ({ index, direction }: { index: number; direction: -1 | 1 }) => {
      if (!query.data) {
        return;
      }
      const keys = query.data.items.map((row) => row.key);
      const next = index + direction;
      if (next < 0 || next >= keys.length) {
        return;
      }
      [keys[index], keys[next]] = [keys[next], keys[index]];
      const signature = JSON.stringify([favoritesKey, query.data.version, keys]);
      if (pending.current?.signature !== signature) {
        pending.current = { signature, key: crypto.randomUUID() };
      }
      return crmSearchApi.reorder(
        {
          keys,
          expectedVersion: query.data.version,
          idempotencyKey: pending.current.key,
        },
        signal()
      );
    },
    onSuccess: (result) => {
      if (result) {
        client.setQueryData(favoritesKey, result);
      }
      pending.current = undefined;
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: favoritesKey });
    },
  });
  const action = (
    <Button asChild variant="accent">
      <Link to="/crm/search">
        <Search className="size-4" aria-hidden="true" />
        {t("crm.search.title")}
      </Link>
    </Button>
  );
  return (
    <CrudListPageLayout
      title={t("crm.search.favorites")}
      subtitle={t("crm.search.favoritesHelp")}
      primaryAction={action}
    >
      {mutation.isError && <ImportError error={mutation.error} />}
      {query.isError ? (
        <ImportError error={query.error} retry={() => void query.refetch()} />
      ) : !query.isPending && !query.data?.items.length ? (
        <EmptyState
          icon={Star}
          title={t("crm.search.noFavorites")}
          description={t("crm.search.noFavoritesHelp")}
          action={action}
        />
      ) : (
        <Table className="table-fixed w-full">
          <caption className="sr-only">{t("crm.search.favorites")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("crm.search.record")}</TableHead>
              <TableHead className="hidden sm:table-cell sm:w-40">{t("crm.search.type")}</TableHead>
              <TableHead className="w-20 sm:w-32">
                <ArrowUpDown className="size-4 sm:hidden" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{t("crm.search.order")}</span>
              </TableHead>
              <TableHead className="w-20 text-right">
                <Star className="ml-auto size-4 sm:hidden" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">{t("common.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(2)]:hidden sm:[&_tr>td:nth-child(2)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={4} label={t("common.loading")} />
            ) : (
              query.data?.items.map((entry, index) => {
                const title = entry.record?.title || t("crm.search.unavailable");
                return (
                  <TableRow key={entry.key}>
                    <TableCell className="max-w-64">
                      {entry.record ? (
                        <CrmRecordLink
                          record={entry.record}
                          onUnavailable={() => void query.refetch()}
                        />
                      ) : (
                        <div className="space-y-1">
                          <p className="font-medium">{title}</p>
                          <p className="text-xs text-muted-foreground">
                            {t("crm.search.unavailableHelp")}
                          </p>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {t("crm.search.types." + entry.target.type)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="icon"
                          className="size-11"
                          variant="ghost"
                          aria-label={t("crm.search.moveUp", { title })}
                          disabled={index === 0 || mutation.isPending}
                          onClick={() => mutation.mutate({ index, direction: -1 })}
                        >
                          <ArrowUp className="size-4" aria-hidden="true" />
                        </Button>
                        <Button
                          size="icon"
                          className="size-11"
                          variant="ghost"
                          aria-label={t("crm.search.moveDown", { title })}
                          disabled={
                            index === (query.data?.items.length ?? 0) - 1 || mutation.isPending
                          }
                          onClick={() => mutation.mutate({ index, direction: 1 })}
                        >
                          <ArrowDown className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <CrmFavoriteButton target={entry.target} title={title} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      )}
    </CrudListPageLayout>
  );
}
