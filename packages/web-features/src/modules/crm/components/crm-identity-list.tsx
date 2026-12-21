import { PeopleActions } from "./people-actions";
import { CrmFieldsDialog } from "./crm-fields-dialog";
import { CrmExportDialog } from "./crm-export-dialog";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Building2, Users, Plus } from "lucide-react";
import {
  Button,
  Input,
  Checkbox,
  EmptyState,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableLoadingSkeleton,
} from "@corely/ui";
import { CrudListPageLayout, CrudRowActions } from "@corely/web-shared/shared/crud";
import type { PartyKind, PartyDto } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";
import { useCrmAudience } from "../hooks/use-crm-audience";
import {
  contactFilterIsNarrowed,
  emptyContactFilterDraft,
  toContactFilter,
  type ContactFilterDraft,
} from "../lib/crm-contact-filter";
import { CrmContactFilterBar } from "./crm-contact-filter-bar";
import { CrmSaveSegmentDialog } from "./crm-save-segment-dialog";

export function CrmIdentityList({ kind }: { kind: PartyKind }) {
  const { key } = useCrmAudience();
  return <IdentityDirectory key={JSON.stringify(key(kind))} kind={kind} />;
}

function IdentityDirectory({ kind }: { kind: PartyKind }) {
  const { t, i18n } = useTranslation();
  const { key, canManage } = useCrmIdentityContext();
  const { canCreateSegment } = useCrmAudience();
  const [q, setQ] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [draft, setDraft] = useState<ContactFilterDraft>(emptyContactFilterDraft);
  const people = kind === "INDIVIDUAL";
  // Tag, field and permission filters apply to people only.
  const filter = toContactFilter(people ? draft : emptyContactFilterDraft(), {
    kind,
    q,
    includeArchived,
  });
  const base = kind === "INDIVIDUAL" ? "/crm/contacts" : "/crm/companies";
  const label = kind === "INDIVIDUAL" ? "people" : "companies";
  const Icon = kind === "INDIVIDUAL" ? Users : Building2;
  const query = useInfiniteQuery({
    queryKey: key("list", kind, filter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      crmIdentitiesApi.list({
        ...filter,
        kind,
        includeArchived,
        cursor: pageParam,
        pageSize: 30,
        includeCount: people && !pageParam,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    meta: { persist: false },
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const [selected, setSelected] = useState<PartyDto[]>([]);
  const selectable = people && canCreateSegment;
  const ids = new Set(selected.map((p) => p.id));
  const active = items.filter((p) => !p.archivedAt && !p.mergedIntoPartyId);
  const loaded = active.filter((p) => ids.has(p.id)).length;
  function toggle(rows: PartyDto[], checked: boolean) {
    const changed = new Set(rows.map((p) => p.id));
    setSelected((previous) => [
      ...previous.filter((p) => !changed.has(p.id)),
      ...(checked ? rows : []),
    ]);
  }
  const total = query.data?.pages[0]?.total;
  const narrowed = !!q || includeArchived || (people && contactFilterIsNarrowed(draft));
  const action = canManage ? (
    <Button asChild variant="accent">
      <Link to={base + "/new"}>
        <Plus className="size-4" aria-hidden="true" />
        {t(kind === "INDIVIDUAL" ? "crm.directory.newPerson" : "crm.directory.newCompany")}
      </Link>
    </Button>
  ) : undefined;
  return (
    <CrudListPageLayout
      title={t("crm.directory." + label)}
      primaryAction={action}
      filters={people ? <CrmContactFilterBar value={draft} onChange={setDraft} /> : undefined}
      toolbar={
        <>
          <CrmExportDialog
            source={{
              object: kind === "INDIVIDUAL" ? "PEOPLE" : "COMPANIES",
              filter: { q, includeArchived },
            }}
          />
          <Input
            aria-label={t("crm.directory.search")}
            placeholder={t("crm.directory.search")}
            className="sm:max-w-sm"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          <label className="flex items-center gap-2 min-h-11 text-sm">
            <Checkbox
              checked={includeArchived}
              onCheckedChange={(checked) => setIncludeArchived(checked === true)}
            />
            {t("crm.directory.includeArchived")}
          </label>
          {people && total !== undefined && (
            <p role="status" className="text-sm text-muted-foreground sm:ml-auto">
              {t("crm.audience.matching", {
                count: total,
                formatted: new Intl.NumberFormat(i18n.language).format(total),
              })}
            </p>
          )}
          {people && canCreateSegment && <CrmSaveSegmentDialog filter={filter} total={total} />}
        </>
      }
    >
      {selectable && (
        <PeopleActions selected={selected} clear={() => setSelected([])} canTag={canManage} />
      )}
      {query.isError && !query.data ? (
        <div role="alert" className="p-5 space-y-3">
          <p>{t("common.error")}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : !query.isPending && items.length === 0 ? (
        <EmptyState
          icon={Icon}
          title={t("crm.directory.empty")}
          action={narrowed ? undefined : action}
        />
      ) : (
        <Table>
          <caption className="sr-only">{t("crm.directory." + label)}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>
                <div className="flex items-center gap-3">
                  {selectable && (
                    <Checkbox
                      aria-label={t("crm.bulk.all")}
                      disabled={!active.length}
                      checked={
                        loaded === 0 ? false : loaded === active.length ? true : "indeterminate"
                      }
                      onCheckedChange={(v) => toggle(active, v === true)}
                    />
                  )}
                  {t("crm.directory.name")}
                </div>
              </TableHead>
              <TableHead className="hidden md:table-cell">{t("crm.directory.email")}</TableHead>
              <TableHead className="hidden lg:table-cell">{t("crm.directory.phone")}</TableHead>
              <TableHead className="text-right">{t("common.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(2)]:hidden md:[&_tr>td:nth-child(2)]:table-cell [&_tr>td:nth-child(3)]:hidden lg:[&_tr>td:nth-child(3)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={4} label={t("common.loading")} />
            ) : (
              items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="max-w-56 break-words">
                    <div className="flex items-center gap-3">
                      {selectable && (
                        <Checkbox
                          aria-label={t("crm.bulk.select", { name: item.displayName })}
                          disabled={!!item.archivedAt || !!item.mergedIntoPartyId}
                          checked={ids.has(item.id)}
                          onCheckedChange={(v) => toggle([item], v === true)}
                        />
                      )}
                      <Link
                        className="font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
                        to={base + "/" + item.id}
                      >
                        {item.displayName}
                      </Link>
                    </div>
                    {!item.archivedAt && (
                      <CrmFieldsDialog
                        target={{
                          type: kind === "INDIVIDUAL" ? "PEOPLE" : "COMPANIES",
                          id: item.id,
                        }}
                        title={item.displayName}
                      />
                    )}
                    {item.archivedAt && (
                      <p className="text-xs text-muted-foreground">{t("common.archived")}</p>
                    )}
                    <p className="text-xs text-muted-foreground md:hidden">
                      {[item.email, item.phone].filter(Boolean).join(" · ")}
                    </p>
                  </TableCell>
                  <TableCell className="hidden md:table-cell max-w-64 break-words">
                    {item.email || "—"}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">{item.phone || "—"}</TableCell>
                  <TableCell>
                    <CrudRowActions
                      primaryAction={{ label: t("crm.directory.open"), href: base + "/" + item.id }}
                      secondaryActions={
                        canManage && !item.archivedAt
                          ? [
                              {
                                label: t("crm.directory.edit"),
                                href: base + "/" + item.id + "/edit",
                              },
                            ]
                          : []
                      }
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
      {(query.hasNextPage || query.isFetchNextPageError) && (
        <div className="p-4 space-y-3">
          {query.isFetchNextPageError && <p role="alert">{t("common.error")}</p>}
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t(
              query.isFetchingNextPage
                ? "common.loading"
                : query.isFetchNextPageError
                  ? "common.retry"
                  : "common.loadMore"
            )}
          </Button>
        </div>
      )}
    </CrudListPageLayout>
  );
}
