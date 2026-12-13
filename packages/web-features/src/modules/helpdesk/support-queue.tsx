import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import {
  IssuePrioritySchema,
  SupportTicketCategorySchema,
  type IssuePriority,
  type SupportTicketCategory,
} from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import { helpdeskCopy, memberName, type SupportMember } from "./helpdesk-copy";
import { useSupportMembers, useSupportTicketList } from "./helpdesk-queries";
import { ResponseTargetBadge } from "./response-target-badge";
import {
  DeniedPage,
  FilterSelect,
  isDenied,
  StatusBadge,
  TicketListBody,
} from "./ticket-list-shared";

type Filters = {
  open: "open" | "all";
  category: SupportTicketCategory | "";
  priority: IssuePriority | "";
  assignee: "" | "me" | "unassigned";
  overdue: boolean;
  q: string;
};

/** The shared agent queue. The API refuses it without `helpdesk.queue.manage`. */
export function SupportQueue({
  client,
  scope,
  locale = "en",
  basePath = "/support",
  currentUserId,
  loadMembers,
}: {
  client: HelpdeskClient;
  scope: string;
  locale?: string;
  basePath?: string;
  currentUserId?: string;
  loadMembers?: () => Promise<SupportMember[]>;
}) {
  const t = helpdeskCopy(locale);
  const [filters, setFilters] = useState<Filters>({
    open: "open",
    category: "",
    priority: "",
    assignee: "",
    overdue: false,
    q: "",
  });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const list = useSupportTicketList(client, scope, {
    view: "queue",
    page,
    ...(filters.open === "open" ? { open: true } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.assignee ? { assignee: filters.assignee } : {}),
    ...(filters.overdue ? { overdue: true } : {}),
    ...(filters.q ? { q: filters.q } : {}),
  });
  const members = useSupportMembers(scope, loadMembers, list.isSuccess);

  function change(patch: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  }
  function submitSearch(event: FormEvent) {
    event.preventDefault();
    change({ q: search.trim() });
  }

  if (list.isError && isDenied(list.error)) {
    return <DeniedPage t={t} title={t.queueTitle} />;
  }
  return (
    <CrudListPageLayout
      title={t.queueTitle}
      subtitle={t.queueIntro}
      primaryAction={
        <>
          <Button asChild variant="outline">
            <Link to={basePath}>{t.myTitle}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={`${basePath}/report`}>{t.openReport}</Link>
          </Button>
        </>
      }
      filters={
        <>
          <form
            className="flex min-w-56 flex-1 items-end gap-2"
            role="search"
            onSubmit={submitSearch}
          >
            <div className="flex flex-1 flex-col gap-1">
              <label htmlFor="support-queue-search" className="text-sm font-medium">
                {t.searchLabel}
              </label>
              <Input
                id="support-queue-search"
                type="search"
                maxLength={120}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline">
              {t.search}
            </Button>
          </form>
          <FilterSelect
            id="support-queue-open"
            label={t.colStatus}
            value={filters.open}
            onChange={(value) => change({ open: value as Filters["open"] })}
            options={[
              { value: "open", label: t.filterOpen },
              { value: "all", label: t.filterAll },
            ]}
          />
          <FilterSelect
            id="support-queue-category"
            label={t.colCategory}
            value={filters.category}
            onChange={(value) => change({ category: value as Filters["category"] })}
            options={[
              { value: "", label: t.anyCategory },
              ...SupportTicketCategorySchema.options.map((value) => ({
                value,
                label: t.category[value],
              })),
            ]}
          />
          <FilterSelect
            id="support-queue-priority"
            label={t.colPriority}
            value={filters.priority}
            onChange={(value) => change({ priority: value as Filters["priority"] })}
            options={[
              { value: "", label: t.anyPriority },
              ...IssuePrioritySchema.options.map((value) => ({ value, label: t.priority[value] })),
            ]}
          />
          <FilterSelect
            id="support-queue-assignee"
            label={t.colAssignee}
            value={filters.assignee}
            onChange={(value) => change({ assignee: value as Filters["assignee"] })}
            options={[
              { value: "", label: t.assigneeAnyone },
              { value: "me", label: t.assigneeMe },
              { value: "unassigned", label: t.unassigned },
            ]}
          />
          <label className="flex h-10 items-center gap-2 self-end text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={filters.overdue}
              onChange={(event) => change({ overdue: event.target.checked })}
            />
            {t.overdueOnly}
          </label>
        </>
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
        emptyTitle={t.emptyQueue}
        emptyHint={t.emptyQueueHint}
      >
        {(data) => (
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  t.colReference,
                  t.colTitle,
                  t.colCategory,
                  t.colPriority,
                  t.colStatus,
                  t.colAssignee,
                  t.colTarget,
                ].map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((ticket) => (
                <TableRow key={ticket.id}>
                  <TableCell className="whitespace-nowrap font-mono text-xs">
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
                  <TableCell>{t.category[ticket.category]}</TableCell>
                  <TableCell>
                    {ticket.queue && (
                      <Badge
                        variant={
                          ticket.queue.priority === "URGENT" || ticket.queue.priority === "HIGH"
                            ? "destructive"
                            : "outline"
                        }
                      >
                        {t.priority[ticket.queue.priority]}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge t={t} status={ticket.status} />
                  </TableCell>
                  <TableCell>
                    {memberName(t, members.data, ticket.queue?.assigneeUserId, currentUserId)}
                  </TableCell>
                  <TableCell>
                    <ResponseTargetBadge
                      t={t}
                      locale={locale}
                      target={ticket.queue?.responseTarget ?? null}
                    />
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
