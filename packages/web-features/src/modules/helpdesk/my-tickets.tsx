import { useState } from "react";
import { Link } from "react-router-dom";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import type { HelpdeskClient } from "./helpdesk-client";
import { formatInstant, helpdeskCopy } from "./helpdesk-copy";
import { useSupportTicketList } from "./helpdesk-queries";
import {
  DeniedPage,
  FilterSelect,
  isDenied,
  StatusBadge,
  TicketListBody,
} from "./ticket-list-shared";

type OpenFilter = "open" | "closed" | "all";

/** The signed-in user's own tickets. Queue-only fields are never requested or shown here. */
export function MyTickets({
  client,
  scope,
  locale = "en",
  basePath = "/support",
}: {
  client: HelpdeskClient;
  scope: string;
  locale?: string;
  basePath?: string;
}) {
  const t = helpdeskCopy(locale);
  const [filter, setFilter] = useState<OpenFilter>("open");
  const [page, setPage] = useState(1);
  const list = useSupportTicketList(client, scope, {
    view: "mine",
    page,
    ...(filter === "all" ? {} : { open: filter === "open" }),
  });

  if (list.isError && isDenied(list.error)) {
    return <DeniedPage t={t} title={t.myTitle} />;
  }
  return (
    <CrudListPageLayout
      title={t.myTitle}
      subtitle={t.myIntro}
      primaryAction={
        <>
          {list.data?.canManage && (
            <Button asChild variant="outline">
              <Link to={`${basePath}/queue`}>{t.openQueue}</Link>
            </Button>
          )}
          {list.data?.canSubmit && (
            <Button asChild>
              <Link to={`${basePath}/new`}>{t.newTicket}</Link>
            </Button>
          )}
        </>
      }
      toolbar={
        <FilterSelect
          id="support-my-filter"
          label={t.showFilter}
          value={filter}
          onChange={(value) => {
            setFilter(value as OpenFilter);
            setPage(1);
          }}
          options={[
            { value: "open", label: t.filterOpen },
            { value: "closed", label: t.filterClosed },
            { value: "all", label: t.filterAll },
          ]}
        />
      }
    >
      <TicketListBody
        t={t}
        loading={list.isPending || (list.isError && list.isFetching)}
        failed={list.isError}
        data={list.data}
        page={page}
        onPage={setPage}
        onRetry={() => void list.refetch()}
        emptyTitle={t.emptyMine}
        emptyHint={t.emptyMineHint}
      >
        {(data) => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="hidden sm:table-cell">{t.colReference}</TableHead>
                <TableHead>{t.colTitle}</TableHead>
                <TableHead className="hidden sm:table-cell">{t.colCategory}</TableHead>
                <TableHead>{t.colStatus}</TableHead>
                <TableHead className="hidden sm:table-cell">{t.colUpdated}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((ticket) => (
                <TableRow key={ticket.id}>
                  <TableCell className="hidden whitespace-nowrap font-mono text-xs sm:table-cell">
                    {ticket.reference}
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link
                      className="break-words underline-offset-4 hover:underline"
                      to={`${basePath}/tickets/${ticket.id}`}
                    >
                      {ticket.title}
                    </Link>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {t.category[ticket.category]}
                  </TableCell>
                  <TableCell>
                    <StatusBadge t={t} status={ticket.status} />
                  </TableCell>
                  <TableCell className="hidden whitespace-nowrap sm:table-cell">
                    <time dateTime={ticket.updatedAt}>
                      {formatInstant(ticket.updatedAt, locale)}
                    </time>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TicketListBody>
    </CrudListPageLayout>
  );
}
