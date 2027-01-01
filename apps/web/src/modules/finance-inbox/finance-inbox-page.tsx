import { FinanceRegisterPage } from "./finance-register-page";
import { FinanceFollowUpsPage } from "./finance-follow-ups-page";
import type { FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Inbox, Upload } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HttpError } from "@corely/api-client";
import {
  FinanceInboxActionSchema,
  FinanceInboxSourceSchema,
  ListFinanceInboxInputSchema,
  ListFinanceInboxOutputSchema,
  type FinanceInboxItem,
} from "@corely/contracts";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
  LoadingSkeleton,
  TableLoadingSkeleton,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import {
  canUploadFinanceDocument,
  financeInboxRecordPath,
  type FinanceInboxLocationState,
} from "./finance-inbox-links";

const filterNames = ["q", "source", "action", "fromDate", "toDate"] as const;
const sourceOptions = FinanceInboxSourceSchema.options;
const headers = ["record", "date", "amount", "action", "status"] as const;
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

function RecordHeading({ row }: { row: FinanceInboxItem }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="text-sm font-medium">{t(`financeInbox.source.${row.source}`)}</div>
      {row.label && <div className="break-words text-sm">{row.label}</div>}
      {row.counterparty && (
        <div className="break-words text-xs text-muted-foreground">{row.counterparty}</div>
      )}
    </div>
  );
}

function Action({ row }: { row: FinanceInboxItem }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-0.5">
      <div className="font-medium">{t(`financeInbox.action.${row.nextAction}`)}</div>
      <div className="text-xs text-muted-foreground">
        {t(`financeInbox.role.${row.responsibleRole}`)}
      </div>
      {row.overdue && <Badge variant="destructive">{t("financeInbox.overdue")}</Badge>}
    </div>
  );
}

function Indicators({ row }: { row: FinanceInboxItem }) {
  const { t } = useTranslation();
  const statuses = [
    ["review", row.reviewStatus],
    ["payment", row.paymentStatus],
    ["filing", row.filingStatus],
  ] as const;
  return (
    <dl className="space-y-0.5 text-xs">
      {statuses.map(([type, value]) => (
        <div className="flex items-start gap-1.5" key={type}>
          <dt className="text-muted-foreground">{t(`financeInbox.indicator.${type}`)}</dt>
          <dd>{value ? t(`financeInbox.indicatorValue.${value}`) : "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function FinanceInboxPage() {
  const [params] = useSearchParams();
  if (params.get("view") === "register") return <FinanceRegisterPage />;
  if (params.get("view") === "follow-ups") return <FinanceFollowUpsPage />;
  return <ExistingFinanceInbox />;
}

function ExistingFinanceInbox() {
  const { t } = useTranslation();
  const { activeWorkspaceId, isLoading: workspaceLoading } = useWorkspace();
  const { user } = useAuth();
  const userId = user?.userId;
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { data: effective } = useEffectivePermissions();
  const canUpload = canUploadFinanceDocument(location.pathname, effective?.permissions);
  const history = (location.state as FinanceInboxLocationState | null)?.pagination;
  const cursors =
    history?.workspaceId === activeWorkspaceId && history.userId === userId ? history.cursors : [];
  const cursor = cursors.at(-1);
  const filters = Object.fromEntries(
    filterNames.flatMap((name) => {
      const value = params.get(name)?.trim();
      return value ? [[name, value]] : [];
    })
  );
  const input = ListFinanceInboxInputSchema.safeParse({ ...filters, cursor });
  const result = useQuery({
    queryKey: ["finance-inbox", userId, activeWorkspaceId, filters, cursor],
    queryFn: async ({ signal }) => {
      if (!input.success || !activeWorkspaceId) {
        throw new Error("Finance inbox request has no valid workspace or filters");
      }
      const search = new URLSearchParams(filters);
      if (cursor) {
        search.set("cursor", cursor);
      }
      return ListFinanceInboxOutputSchema.parse(
        await apiClient.request<unknown>(
          `/finance-inbox?${search}`,
          { method: "GET" },
          { signal, workspaceId: activeWorkspaceId }
        )
      );
    },
    enabled: Boolean(userId && activeWorkspaceId && input.success),
    staleTime: 0,
    meta: { persist: false },
    retry: false,
  });
  const denied = result.error instanceof HttpError && result.error.status === 403;
  const failed = sourceOptions.filter((source) => result.data?.sources[source] === "FAILED");
  const unavailable = sourceOptions.filter(
    (source) => result.data?.sources[source] === "UNAVAILABLE"
  );
  const items = result.data?.items ?? [];
  const loading =
    workspaceLoading || (Boolean(activeWorkspaceId && input.success) && result.isPending);
  const noSelectedSource =
    filters.source &&
    result.data &&
    result.data.sources[filters.source as keyof typeof result.data.sources] === "UNAVAILABLE";
  const setCursorHistory = (nextCursors: string[]) => {
    if (activeWorkspaceId && userId) {
      setParams(params, {
        state: { pagination: { workspaceId: activeWorkspaceId, userId, cursors: nextCursors } },
      });
    }
  };
  const submitFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const updated = new URLSearchParams();
    const form = new FormData(event.currentTarget);
    for (const name of filterNames) {
      const value = form.get(name)?.toString().trim();
      if (value) {
        updated.set(name, value);
      }
    }
    setParams(updated);
  };
  const clear = () => setParams(new URLSearchParams());
  const open = (row: FinanceInboxItem) => {
    const state = {
      financeInbox: {
        workspaceId: activeWorkspaceId,
        pathname: location.pathname,
        search: location.search,
        pagination: history,
      },
    };
    return (
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <Link
            to={financeInboxRecordPath(row)}
            aria-label={t("financeInbox.openRecord", {
              record: row.label || row.counterparty || t("financeInbox.source." + row.source),
            })}
            state={state}
          >
            {t("financeInbox.open")} <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Button>
        {(row.source === "RECEIPT_DRAFT" || row.canRouteDocument) && (
          <Button asChild size="sm" variant="ghost">
            <Link
              to={
                location.pathname +
                "/documents/" +
                row.source +
                "/" +
                encodeURIComponent(row.id) +
                (row.source === "RECEIPT_DRAFT" ? "" : "?target")
              }
              state={state}
            >
              {t("financeRouting.classify")}
            </Link>
          </Button>
        )}
      </div>
    );
  };
  const locale = t("common.locale");
  const date = (row: FinanceInboxItem) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(row.date)
    );
  const amount = (row: FinanceInboxItem) =>
    row.amountMinor !== null && row.currency && /^[A-Z]{3}$/.test(row.currency)
      ? formatMinorUnitMoney(row.amountMinor, locale, row.currency, row.amountScale)
      : "—";

  return (
    <CrudListPageLayout
      title={t("financeInbox.title")}
      primaryAction={
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to="?view=register">{t("financeRegister.title", "Finance register")}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/finance/workspace-rules" state={{ inboxPath: location.pathname }}>
              {t("financeRules.title")}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="?view=follow-ups">{t("financeFollowUps.title", "Finance follow-ups")}</Link>
          </Button>
          {canUpload && (
            <Button asChild>
              <Link to={location.pathname + "/documents/new"}>
                <Upload aria-hidden="true" className="size-4" />
                {t("financeRouting.upload")}
              </Link>
            </Button>
          )}
        </div>
      }
      filters={
        <form
          key={location.search}
          onSubmit={submitFilters}
          className="grid w-full grid-cols-2 gap-3 xl:grid-cols-[minmax(10rem,1.3fr)_repeat(2,minmax(10rem,1.25fr))_repeat(2,minmax(7rem,1fr))_auto] xl:items-end"
        >
          <div className="col-span-2 min-w-0 space-y-1 xl:col-span-1">
            <Label htmlFor="finance-inbox-search">{t("financeInbox.search")}</Label>
            <Input id="finance-inbox-search" name="q" maxLength={120} defaultValue={filters.q} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="finance-inbox-source">{t("financeInbox.filterSource")}</Label>
            <select
              id="finance-inbox-source"
              name="source"
              defaultValue={filters.source ?? ""}
              className={selectClass}
            >
              <option value="">{t("financeInbox.allSources")}</option>
              {sourceOptions.map((source) => (
                <option
                  key={source}
                  value={source}
                  disabled={unavailable.includes(source) && filters.source !== source}
                >
                  {t(`financeInbox.source.${source}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="finance-inbox-action">{t("financeInbox.actionHeading")}</Label>
            <select
              id="finance-inbox-action"
              name="action"
              defaultValue={filters.action ?? ""}
              className={selectClass}
            >
              <option value="">{t("financeInbox.allActions")}</option>
              {FinanceInboxActionSchema.options.map((action) => (
                <option key={action} value={action}>
                  {t(`financeInbox.action.${action}`)}
                </option>
              ))}
            </select>
          </div>
          {(["fromDate", "toDate"] as const).map((field) => (
            <div className="min-w-0 space-y-1" key={field}>
              <Label htmlFor={`finance-inbox-${field}`}>{t(`financeInbox.${field}`)}</Label>
              <Input
                className="min-w-0 dark:[color-scheme:dark]"
                type="date"
                id={`finance-inbox-${field}`}
                name={field}
                defaultValue={filters[field]}
              />
            </div>
          ))}
          <Button type="submit" className="col-span-2 xl:col-span-1">
            {t("financeInbox.apply")}
          </Button>
        </form>
      }
      afterHeading={
        unavailable.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {t("financeInbox.unavailable", {
              sources: unavailable.map((source) => t(`financeInbox.source.${source}`)).join(", "),
            })}
          </p>
        )
      }
    >
      {(!input.success || denied || result.isError || failed.length > 0) && (
        <div
          role="alert"
          className="m-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"
        >
          {!input.success
            ? t("financeInbox.invalid")
            : denied
              ? t("financeInbox.denied")
              : failed.length
                ? t("financeInbox.partial", {
                    sources: failed.map((source) => t(`financeInbox.source.${source}`)).join(", "),
                  })
                : t("financeInbox.error")}
          {!denied && (
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={
                !input.success
                  ? clear
                  : cursors.length
                    ? () => setCursorHistory([])
                    : () => void result.refetch()
              }
            >
              {t(!input.success ? "financeInbox.clear" : "financeInbox.retry")}
            </Button>
          )}
        </div>
      )}
      {(items.length > 0 || loading) && (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  {headers.map((header) => (
                    <th key={header} scope="col" className="px-4 py-3 font-medium">
                      {t(
                        header === "action"
                          ? "financeInbox.actionHeading"
                          : `financeInbox.${header}`
                      )}
                    </th>
                  ))}
                  <th scope="col">
                    <span className="sr-only">{t("financeInbox.open")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <TableLoadingSkeleton columns={6} label={t("financeInbox.loading")} />
                ) : (
                  items.map((row) => (
                    <tr className="border-b last:border-b-0" key={`${row.source}:${row.id}`}>
                      <td className="max-w-56 px-4 py-3">
                        <RecordHeading row={row} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{date(row)}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{amount(row)}</td>
                      <td className="px-4 py-3">
                        <Action row={row} />
                      </td>
                      <td className="px-4 py-3">
                        <Indicators row={row} />
                      </td>
                      <td className="px-4 py-3 text-right">{open(row)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="md:hidden">
            {loading ? (
              <LoadingSkeleton label={t("financeInbox.loading")} variant="cards" />
            ) : (
              <ul className="divide-y divide-border">
                {items.map((row) => (
                  <li className="space-y-3 p-4 text-sm" key={`${row.source}:${row.id}`}>
                    <div className="flex flex-wrap justify-between gap-2">
                      <RecordHeading row={row} />
                      <div className="text-right">
                        <div className="font-medium tabular-nums">{amount(row)}</div>
                        <div className="text-xs text-muted-foreground">{date(row)}</div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Action row={row} />
                      <Indicators row={row} />
                    </div>
                    {open(row)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {!loading && !activeWorkspaceId && (
        <EmptyState title={t("financeInbox.selectWorkspace")} icon={Inbox} />
      )}
      {!loading && result.data && !items.length && !failed.length && (
        <EmptyState
          icon={Inbox}
          title={t(
            noSelectedSource
              ? "financeInbox.sourceUnavailable"
              : result.data.nextCursor
                ? "financeInbox.pageEmpty"
                : "financeInbox.empty"
          )}
          action={
            Object.keys(filters).length > 0 && (
              <Button variant="outline" onClick={clear}>
                {t("financeInbox.clear")}
              </Button>
            )
          }
        />
      )}
      {(cursors.length > 0 || result.data?.nextCursor) && (
        <nav className="flex justify-end gap-2 border-t p-3" aria-label={t("financeInbox.pages")}>
          <Button
            variant="outline"
            size="sm"
            disabled={!cursors.length}
            onClick={() => setCursorHistory(cursors.slice(0, -1))}
          >
            {t("financeInbox.previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!result.data?.nextCursor}
            onClick={() => {
              if (result.data?.nextCursor) {
                setCursorHistory([...cursors, result.data.nextCursor]);
              }
            }}
          >
            {t("financeInbox.next")}
          </Button>
        </nav>
      )}
    </CrudListPageLayout>
  );
}
