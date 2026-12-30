import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Badge, Button, Input, Label } from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import {
  customerSupportKeys,
  customerSupportPath,
  privateCustomerQuery,
} from "./customer-support-client";
import {
  customerSupportStatusCopy,
  customerSupportChannelLabel,
  customerSupportCopy,
  formatCustomerAge,
  nextCustomerAction,
} from "./customer-support-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { customerEmailCopy } from "./customer-support-email-copy";
import { supportInsightCopy } from "./support-insight-copy";
import { formatInstant } from "./helpdesk-copy";
import { ResponseTargetBadge } from "./response-target-badge";
import {
  DeniedPage,
  FilterSelect,
  StatusBadge,
  TicketListBody,
  isDenied,
} from "./ticket-list-shared";

export function CustomerSupportQueue({
  client,
  scope,
  locale,
  canConfigure,
}: CustomerSupportViewProps & { canConfigure: boolean }) {
  const c = customerSupportCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const [params, setParams] = useSearchParams();
  const q = params.get("q")?.trim().slice(0, 120) ?? "";
  const requestedPage = Number(params.get("page") ?? 1);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const filter = params.get("status") === "all" ? "all" : "open";
  const [search, setSearch] = useState(q);
  const query = new URLSearchParams({ page: String(page) });
  if (q) {
    query.set("q", q);
  }
  if (filter === "open") {
    query.set("open", "true");
  }
  const list = useQuery({
    ...privateCustomerQuery,
    queryKey: [...customerSupportKeys.lists(scope), query.toString()],
    queryFn: ({ signal }) => client.list(query, signal),
  });

  function navigate(filterValue: string, searchValue: string, nextPage = 1) {
    const next = new URLSearchParams();
    if (filterValue === "all") {
      next.set("status", "all");
    }
    if (searchValue.trim()) {
      next.set("q", searchValue.trim());
    }
    if (nextPage !== 1) {
      next.set("page", String(nextPage));
    }
    setParams(next);
  }
  function searchQueue(event: FormEvent) {
    event.preventDefault();
    navigate(filter, search);
  }

  if (list.isError && isDenied(list.error)) {
    return <DeniedPage t={t} title={c.title} />;
  }
  return (
    <CrudListPageLayout
      title={c.title}
      primaryAction={
        <>
          <Button asChild variant="outline">
            <Link to={`${customerSupportPath}/email-intake`}>
              {customerEmailCopy(locale).title}
            </Link>
          </Button>
          {canConfigure && (
            <Button asChild variant="outline">
              <Link to={`${customerSupportPath}/settings`}>{c.settings}</Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link to={`${customerSupportPath}/reports`}>{supportInsightCopy(locale).title}</Link>
          </Button>
          <Button asChild>
            <Link to={`${customerSupportPath}/new`}>{c.log}</Link>
          </Button>
        </>
      }
      filters={
        <>
          <form
            className="flex min-w-0 flex-1 items-end gap-2"
            role="search"
            onSubmit={searchQueue}
          >
            <div className="grid min-w-0 flex-1 gap-1">
              <Label htmlFor="customer-queue-search">{t.searchLabel}</Label>
              <Input
                id="customer-queue-search"
                type="search"
                value={search}
                maxLength={120}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline">
              {t.search}
            </Button>
          </form>
          <FilterSelect
            id="customer-queue-filter"
            label={t.colStatus}
            value={filter}
            onChange={(value) => navigate(value, q)}
            options={[
              { value: "open", label: t.filterOpen },
              { value: "all", label: t.filterAll },
            ]}
          />
        </>
      }
    >
      <TicketListBody
        t={t}
        loading={list.isPending}
        failed={list.isError}
        data={list.data}
        page={page}
        onPage={(value) => navigate(filter, q, value)}
        onRetry={() => void list.refetch()}
        emptyTitle={q ? c.noSearchResults : c.noConversations}
        emptyHint={q ? "" : c.emptyHint}
      >
        {({ items }) => (
          <ul className="divide-y border-border">
            {items.map((ticket) => (
              <li
                key={ticket.id}
                className="grid min-w-0 gap-4 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <Link
                    className="break-words font-semibold hover:underline"
                    to={`${customerSupportPath}/${ticket.id}`}
                  >
                    {ticket.title}
                  </Link>
                  <p className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                    <span>{ticket.reference}</span>
                    <span>{customerSupportChannelLabel(ticket.channel, c)}</span>
                    <time
                      dateTime={ticket.createdAt}
                      title={formatInstant(ticket.createdAt, locale)}
                    >
                      {formatCustomerAge(ticket.createdAt, locale)}
                    </time>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge t={t} status={ticket.status} />
                  <Badge variant="outline">{t.priority[ticket.queue.priority]}</Badge>
                </div>
                <div className="space-y-2 text-sm">
                  <p>
                    <span className="font-medium">{c.nextAction}</span> ·{" "}
                    {nextCustomerAction(ticket, locale)}
                  </p>
                  <ResponseTargetBadge t={t} locale={locale} target={ticket.queue.responseTarget} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </TicketListBody>
    </CrudListPageLayout>
  );
}
