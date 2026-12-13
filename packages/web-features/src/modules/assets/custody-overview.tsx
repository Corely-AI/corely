import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { CrudListPageLayout, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CustodyList } from "@corely/contracts";
import type { AssetsClient, CustodyListFilter } from "./assets-client";
import { assetsCopy, formatCivilDate, formatInstant, statusOf } from "./assets-copy";
import { custodianName } from "./equipment-custody";

const selectClass = "h-10 w-full rounded-md border bg-background px-3";

/** Who holds what across the workspace, with items still out with people who left the team. */
export function CustodyOverview({
  client,
  locale = "en",
  basePath = "/equipment",
}: {
  client: AssetsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = assetsCopy(locale);
  const [filter, setFilter] = useState<CustodyListFilter>({
    state: "active",
    departedOnly: false,
    page: 1,
  });
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<CustodyList>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .custodyList(filter, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError([401, 403].includes(statusOf(error)) ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, filter, revision]);

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.overviewTitle} back={{ to: basePath, label: t.back }} />
        <p role="alert">{t.custodyDenied}</p>
      </PageLayout>
    );
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const returned = filter.state !== "active";
  return (
    <CrudListPageLayout
      title={t.overviewTitle}
      subtitle={t.overviewIntro}
      primaryAction={
        <Button asChild variant="outline">
          <Link to={basePath}>{t.back}</Link>
        </Button>
      }
      afterHeading={
        data && data.outstandingFromDeparted > 0 ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/50 p-3 text-sm"
          >
            <span>
              {t.overviewDeparted.replace("{count}", String(data.outstandingFromDeparted))}
            </span>
            {!filter.departedOnly && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setFilter({ state: "active", departedOnly: true, page: 1 })}
              >
                {t.overviewShowDeparted}
              </Button>
            )}
          </div>
        ) : null
      }
      toolbar={
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1">
            <Label htmlFor="custody-state">{t.archivedFilter}</Label>
            <select
              id="custody-state"
              className={selectClass}
              value={filter.state}
              onChange={(event) =>
                setFilter({
                  ...filter,
                  state: event.target.value as CustodyListFilter["state"],
                  page: 1,
                })
              }
            >
              <option value="active">{t.overviewStateActive}</option>
              <option value="returned">{t.overviewStateReturned}</option>
              <option value="all">{t.filterAll}</option>
            </select>
          </div>
          <label className="flex h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filter.departedOnly}
              onChange={(event) =>
                setFilter({ ...filter, departedOnly: event.target.checked, page: 1 })
              }
            />
            {t.overviewDepartedOnly}
          </label>
        </div>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.custodyLoadError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="p-8 text-center">
          <h2 className="font-semibold">{t.overviewEmpty}</h2>
          {filter.page > 1 && (
            <Button
              className="mt-4"
              variant="outline"
              onClick={() => setFilter({ ...filter, page: filter.page - 1 })}
            >
              {t.previous}
            </Button>
          )}
        </div>
      ) : (
        data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {[
                    t.title,
                    t.custodyHolder,
                    t.custodySince,
                    returned ? t.custodyReturnedAt : t.custodyExpectedReturn,
                    t.custodyAcknowledgment,
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((view) => (
                  <TableRow key={view.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        to={`${basePath}/${view.equipment.id}`}
                      >
                        {view.equipment.assetTag}
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {view.equipment.name}
                      </span>
                    </TableCell>
                    <TableCell>
                      {custodianName(t, view)}
                      {view.status === "ACTIVE" && view.custodian.departed && (
                        <Badge variant="destructive" className="ml-2">
                          {t.custodyDeparted}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{formatInstant(view.assignedAt, locale)}</TableCell>
                    <TableCell>
                      {view.returnedAt
                        ? formatInstant(view.returnedAt, locale)
                        : view.expectedReturnDate
                          ? formatCivilDate(view.expectedReturnDate, locale)
                          : t.custodyNotSet}
                    </TableCell>
                    <TableCell>
                      {view.acknowledgedAt
                        ? formatInstant(view.acknowledgedAt, locale)
                        : t.custodyNotAcknowledged}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
              <span>
                {t.page} {data.page} {t.of} {pages} · {data.total}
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
