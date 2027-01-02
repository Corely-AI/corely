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
import { CrudListPageLayout, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { MyTraining as MyTrainingData, TrainingAssignmentListItem } from "@corely/contracts";
import { AssignmentStatusBadge, DueDate, progressText, staffName } from "./assignment-parts";
import type { LearningClient } from "./learning-client";
import { learningCopy, statusOf, type LearningCopy } from "./learning-copy";

const ownPath = "/learning/my";

function Rows({
  t,
  locale,
  items,
  caption,
  showPerson,
}: {
  t: LearningCopy;
  locale: string;
  items: TrainingAssignmentListItem[];
  caption: string;
  showPerson?: boolean;
}) {
  return (
    <Table aria-label={caption}>
      <TableHeader>
        <TableRow>
          {[t.assignPath, ...(showPerson ? [t.person] : []), t.status, t.progress, t.due].map(
            (label) => (
              <TableHead key={label}>{label}</TableHead>
            )
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="font-medium">
              <Link
                className="underline-offset-4 hover:underline"
                to={`/learning/assignments/${item.id}`}
                state={{ from: ownPath }}
              >
                {item.path.name}
              </Link>
            </TableCell>
            {showPerson && <TableCell>{staffName(t, item.staff)}</TableCell>}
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
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The reader's own assigned training, and records that wait for their confirmation. */
export function MyTraining({ client, locale = "en" }: { client: LearningClient; locale?: string }) {
  const t = learningCopy(locale);
  const [data, setData] = useState<MyTrainingData>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .myTraining(controller.signal)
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
        <PageHeader title={t.myTitle} />
        <p role="alert">{t.myDenied}</p>
      </PageLayout>
    );
  }
  return (
    <CrudListPageLayout title={t.myTitle} subtitle={t.myIntro}>
      {loading ? (
        <LoadingSkeleton variant="list" label={t.myLoading} />
      ) : loadError || !data ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.myError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : !data.staffLinked ? (
        <EmptyState icon={ClipboardCheck} title={t.myNotLinked} description={t.myNotLinkedHint} />
      ) : (
        <>
          {data.items.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title={t.myEmpty} description={t.myEmptyHint} />
          ) : (
            <Rows t={t} locale={locale} items={data.items} caption={t.myTitle} />
          )}
          {data.toConfirm.length > 0 && (
            <section className="space-y-2 border-t p-4" aria-labelledby="to-confirm">
              <h2 id="to-confirm" className="text-lg font-semibold">
                {t.toConfirmTitle}
              </h2>
              <p className="text-sm text-muted-foreground">{t.toConfirmIntro}</p>
              <Rows
                t={t}
                locale={locale}
                items={data.toConfirm}
                caption={t.toConfirmTitle}
                showPerson
              />
            </section>
          )}
        </>
      )}
    </CrudListPageLayout>
  );
}
