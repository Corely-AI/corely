import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardCheck } from "lucide-react";
import {
  Button,
  EmptyState,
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
import type { TrainingOverview as TrainingOverviewData } from "@corely/contracts";
import type { LearningClient } from "./learning-client";
import { fill, formatDay, learningCopy, statusOf } from "./learning-copy";
import { ExportCsv, overviewPath } from "./overview-parts";

/**
 * Published paths with how many current staff completed them, have them in progress or are
 * overdue. A training owner sees everyone; a manager sees direct reports.
 */
export function TrainingOverview({
  client,
  locale = "en",
}: {
  client: LearningClient;
  locale?: string;
}) {
  const t = learningCopy(locale);
  const [data, setData] = useState<TrainingOverviewData>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .overview(controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError([401, 403].includes(statusOf(error)) ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, revision]);

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.overviewTitle} />
        <p role="alert">{t.overviewDenied}</p>
      </PageLayout>
    );
  }
  const canManage = Boolean(data?.access.canManage);
  return (
    <CrudListPageLayout
      title={t.overviewTitle}
      subtitle={t.overviewIntro}
      primaryAction={
        data && data.items.length > 0 ? <ExportCsv t={t} client={client} asOf={data.asOf} /> : null
      }
      afterHeading={
        <p className="text-sm text-muted-foreground">
          {t.overviewNote}
          {data && ` ${fill(t.asOfDate, { date: formatDay(data.asOf, locale) })}.`}
        </p>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.overviewLoading} />
      ) : loadError || !data ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.overviewError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={canManage ? t.overviewEmpty : t.overviewEmptyTeam}
          description={canManage ? t.overviewEmptyHint : undefined}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {[
                t.assignPath,
                t.colAssigned,
                t.stCompleted,
                t.stInProgress,
                t.overdue,
                t.actions,
              ].map((label) => (
                <TableHead key={label}>{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map(({ path, counts }) => (
              <TableRow key={path.id}>
                <TableCell className="font-medium">
                  <Link
                    className="underline-offset-4 hover:underline"
                    to={`${overviewPath}/${path.id}`}
                  >
                    {path.name}
                  </Link>
                </TableCell>
                <TableCell>{counts.assigned}</TableCell>
                <TableCell>{counts.completed}</TableCell>
                <TableCell>{counts.inProgress}</TableCell>
                <TableCell>{counts.overdue}</TableCell>
                <TableCell>
                  <CrudRowActions
                    primaryAction={{ label: t.open, href: `${overviewPath}/${path.id}` }}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </CrudListPageLayout>
  );
}
