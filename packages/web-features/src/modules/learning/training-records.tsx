import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardCheck } from "lucide-react";
import {
  Button,
  EmptyState,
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
  TrainingAssignmentFilterSchema,
  type TrainingAssignmentFilter,
  type TrainingAssignmentList,
} from "@corely/contracts";
import { AssignmentStatusBadge, DueDate, progressText, staffName } from "./assignment-parts";
import type { LearningClient, RecordListFilter } from "./learning-client";
import { learningCopy, statusOf, type LearningCopy } from "./learning-copy";

const selectClass = "h-10 rounded-md border bg-background px-3";
const recordsPath = "/learning/records";
const filterLabels = {
  open: "filterOpen",
  overdue: "overdue",
  awaitingConfirmation: "stAwaiting",
  completed: "stCompleted",
  withdrawn: "stWithdrawn",
  all: "filterAll",
} as const satisfies Record<TrainingAssignmentFilter, keyof LearningCopy>;

/** Training records: all of them for a training owner, direct reports' for a manager. */
export function TrainingRecords({
  client,
  locale = "en",
}: {
  client: LearningClient;
  locale?: string;
}) {
  const t = learningCopy(locale);
  const [filter, setFilter] = useState<RecordListFilter>({ status: "open", page: 1 });
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<TrainingAssignmentList>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .assignments(filter, controller.signal)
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
        <PageHeader title={t.recordsTitle} />
        <p role="alert">{t.recordsDenied}</p>
      </PageLayout>
    );
  }
  const canManage = Boolean(data?.access.canManage);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = filter.status !== "open";
  const empty = data?.items.length === 0;
  const assign = (
    <Button asChild>
      <Link to={`${recordsPath}/assign`}>{t.assignAction}</Link>
    </Button>
  );
  return (
    <CrudListPageLayout
      title={t.recordsTitle}
      subtitle={t.recordsIntro}
      primaryAction={canManage && (!empty || filtered) ? assign : null}
      afterHeading={<p className="text-sm text-muted-foreground">{t.recordsNote}</p>}
      toolbar={
        <div className="grid gap-1">
          <Label htmlFor="record-status">{t.show}</Label>
          <select
            id="record-status"
            className={selectClass}
            value={filter.status}
            onChange={(event) =>
              setFilter({
                status: TrainingAssignmentFilterSchema.parse(event.target.value),
                page: 1,
              })
            }
          >
            {TrainingAssignmentFilterSchema.options.map((value) => (
              <option key={value} value={value}>
                {t[filterLabels[value]]}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.myLoading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.myError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : empty ? (
        <EmptyState
          icon={ClipboardCheck}
          title={t.recordsEmpty}
          description={
            filtered || filter.page > 1
              ? t.recordsEmptyHint
              : canManage
                ? t.recordsEmptyAssignHint
                : undefined
          }
          action={
            filter.page > 1 ? (
              <Button variant="outline" onClick={() => setFilter({ ...filter, page: 1 })}>
                {t.previous}
              </Button>
            ) : filtered ? (
              <Button variant="outline" onClick={() => setFilter({ status: "open", page: 1 })}>
                {t.clearFilters}
              </Button>
            ) : canManage ? (
              assign
            ) : null
          }
        />
      ) : (
        data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {[t.person, t.assignPath, t.status, t.progress, t.due, t.reviewer, t.actions].map(
                    (label) => (
                      <TableHead key={label}>{label}</TableHead>
                    )
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        to={`/learning/assignments/${item.id}`}
                        state={{ from: recordsPath }}
                      >
                        {staffName(t, item.staff)}
                      </Link>
                    </TableCell>
                    <TableCell>{item.path.name}</TableCell>
                    <TableCell>
                      <AssignmentStatusBadge
                        t={t}
                        status={item.status}
                        askedAgain={item.reattestationOpen}
                      />
                    </TableCell>
                    <TableCell>{progressText(t, item.progress)}</TableCell>
                    <TableCell>
                      <DueDate t={t} locale={locale} item={item} />
                    </TableCell>
                    <TableCell>
                      {item.reviewer ? staffName(t, item.reviewer) : t.noReviewer}
                    </TableCell>
                    <TableCell>
                      <CrudRowActions
                        primaryAction={{
                          label: t.open,
                          href: `/learning/assignments/${item.id}`,
                        }}
                      />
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
