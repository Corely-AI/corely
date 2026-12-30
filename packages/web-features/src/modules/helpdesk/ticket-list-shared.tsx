import type { ReactNode } from "react";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { SupportTicketList, SupportTicketStatus } from "@corely/contracts";
import { fill, statusOf, type HelpdeskCopy } from "./helpdesk-copy";

export const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

export function StatusBadge({ t, status }: { t: HelpdeskCopy; status: SupportTicketStatus }) {
  return (
    <Badge variant={status === "RESOLVED" || status === "CLOSED" ? "secondary" : "default"}>
      {t.status[status]}
    </Badge>
  );
}

/** A labelled native select: keyboard operable and announced with its label. */
export function FilterSelect({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex min-w-36 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        className={selectClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function DeniedPage({ t, title }: { t: HelpdeskCopy; title: string }) {
  return (
    <PageLayout>
      <PageHeader title={title} />
      <p role="alert">{t.denied}</p>
    </PageLayout>
  );
}

export const isDenied = (error: unknown) => [401, 403].includes(statusOf(error));

/** Loading, error, empty and paging states shared by "My tickets" and the queue. */
export function TicketListBody<T>({
  t,
  loading,
  failed,
  data,
  page,
  onPage,
  onRetry,
  emptyTitle,
  emptyHint,
  children,
}: {
  t: HelpdeskCopy;
  loading: boolean;
  failed: boolean;
  data: (Pick<SupportTicketList, "page" | "pageSize" | "total"> & { items?: T[] }) | undefined;
  page: number;
  onPage: (page: number) => void;
  onRetry: () => void;
  emptyTitle: string;
  emptyHint: string;
  children: (list: { items: T[] }) => ReactNode;
}) {
  if (loading) {
    return <LoadingSkeleton className="p-4" variant="list" label={t.loading} />;
  }
  if (failed || !data) {
    return (
      <div className="space-y-3 p-6" role="alert">
        <p>{t.loadFailed}</p>
        <Button variant="outline" onClick={onRetry}>
          {t.retry}
        </Button>
      </div>
    );
  }
  if (!data.items?.length) {
    return (
      <div className="p-8 text-center">
        <h2 className="font-semibold">{emptyTitle}</h2>
        <p className="text-muted-foreground">{emptyHint}</p>
        {page > 1 && (
          <Button className="mt-4" variant="outline" onClick={() => onPage(page - 1)}>
            {t.previous}
          </Button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="overflow-x-auto">{children({ items: data.items })}</div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
        <span>{fill(t.pageOf, { page: data.page, total: data.total })}</span>
        <div className="flex gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {t.previous}
          </Button>
          <Button
            variant="outline"
            disabled={data.page * data.pageSize >= data.total}
            onClick={() => onPage(page + 1)}
          >
            {t.next}
          </Button>
        </div>
      </div>
    </>
  );
}
