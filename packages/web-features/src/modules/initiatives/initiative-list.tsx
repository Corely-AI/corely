import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Map as MapIcon } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import {
  CrudListPageLayout,
  CrudRowActions,
  PageHeader,
  PageLayout,
} from "@corely/web-shared/shared/crud";
import {
  InitiativeStatusSchema,
  type Initiative,
  type InitiativeList as InitiativeListData,
} from "@corely/contracts";
import type { InitiativeListFilter, InitiativesClient } from "./initiatives-client";
import {
  errorKind,
  formatCivilDate,
  initiativesCopy,
  personName,
  type InitiativesCopy,
} from "./initiatives-copy";

const selectClass = "h-10 rounded-md border bg-background px-3";
const noFilter: InitiativeListFilter = { q: "", status: "", archived: "active", page: 1 };

export function InitiativeBadges({
  t,
  initiative,
}: {
  t: InitiativesCopy;
  initiative: Pick<Initiative, "status" | "archivedAt">;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      <Badge variant={initiative.status === "ACTIVE" ? "default" : "secondary"}>
        {t.status[initiative.status]}
      </Badge>
      {initiative.archivedAt && <Badge variant="outline">{t.archived}</Badge>}
    </div>
  );
}

export function InitiativeList({
  client,
  locale = "en",
}: {
  client: InitiativesClient;
  locale?: string;
}) {
  const t = initiativesCopy(locale);
  const [filter, setFilter] = useState(noFilter);
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<InitiativeListData>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .list(filter, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError(errorKind(error) === "denied" ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, filter, revision]);

  const change = (patch: Partial<InitiativeListFilter>) =>
    setFilter((current) => ({ ...current, page: 1, ...patch }));

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.title} />
        <p role="alert">{t.denied}</p>
      </PageLayout>
    );
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = Boolean(filter.q.trim() || filter.status || filter.archived !== "active");
  const empty = data?.items.length === 0;
  const canManage = data?.access.canManage;
  const createLink = (
    <Button asChild>
      <Link to="/initiatives/new">{t.newInitiative}</Link>
    </Button>
  );
  return (
    <CrudListPageLayout
      title={t.title}
      subtitle={t.intro}
      primaryAction={canManage && (!empty || filtered || filter.page > 1) ? createLink : null}
      toolbar={
        <form
          className="flex w-full flex-wrap items-end gap-3"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            change({ q: search });
          }}
        >
          <div className="grid min-w-0 flex-1 gap-1 sm:max-w-sm">
            <Label htmlFor="initiative-search">{t.search}</Label>
            <Input
              id="initiative-search"
              type="search"
              maxLength={120}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline">
            {t.search}
          </Button>
          <div className="grid gap-1">
            <Label htmlFor="initiative-status-filter">{t.statusLabel}</Label>
            <select
              id="initiative-status-filter"
              className={selectClass}
              value={filter.status}
              onChange={(event) => change({ status: event.target.value })}
            >
              <option value="">{t.any}</option>
              {InitiativeStatusSchema.options.map((value) => (
                <option key={value} value={value}>
                  {t.status[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="initiative-archived">{t.show}</Label>
            <select
              id="initiative-archived"
              className={selectClass}
              value={filter.archived}
              onChange={(event) =>
                change({ archived: event.target.value as InitiativeListFilter["archived"] })
              }
            >
              <option value="active">{t.showActive}</option>
              <option value="archived">{t.showArchived}</option>
              <option value="all">{t.showAll}</option>
            </select>
          </div>
        </form>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.loadError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : empty ? (
        <EmptyState
          icon={MapIcon}
          title={filtered ? t.noMatch : t.empty}
          description={filtered ? t.noMatchHint : canManage ? t.emptyHint : t.emptyMemberHint}
          action={
            filtered || filter.page > 1 ? (
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("");
                  setFilter(noFilter);
                }}
              >
                {t.clearFilters}
              </Button>
            ) : canManage ? (
              createLink
            ) : null
          }
        />
      ) : (
        data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {[t.name, t.owner, t.statusLabel, t.targetDate, t.members, t.actions].map(
                    (label) => (
                      <TableHead key={label}>{label}</TableHead>
                    )
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((initiative) => (
                  <TableRow key={initiative.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        to={`/initiatives/${initiative.id}`}
                      >
                        {initiative.name}
                      </Link>
                    </TableCell>
                    <TableCell>{personName(t, initiative.owner)}</TableCell>
                    <TableCell>
                      <InitiativeBadges t={t} initiative={initiative} />
                    </TableCell>
                    <TableCell>
                      {initiative.targetDate
                        ? formatCivilDate(initiative.targetDate, locale)
                        : t.notSet}
                    </TableCell>
                    <TableCell>{initiative.memberCount}</TableCell>
                    <TableCell>
                      <CrudRowActions
                        primaryAction={{ label: t.open, href: `/initiatives/${initiative.id}` }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
              <span>
                {t.page} {data.page} / {pages} · {data.total}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={data.page <= 1}
                  onClick={() => setFilter({ ...filter, page: filter.page - 1 })}
                >
                  {t.previous}
                </Button>
                <Button
                  variant="outline"
                  disabled={data.page >= pages}
                  onClick={() => setFilter({ ...filter, page: filter.page + 1 })}
                >
                  {t.next}
                </Button>
              </div>
            </div>
          </>
        )
      )}
    </CrudListPageLayout>
  );
}
