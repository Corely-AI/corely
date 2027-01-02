import { useState } from "react";
import { Button } from "@corely/ui";
import type { TrainingOverviewCounts } from "@corely/contracts";
import { saveFile } from "./assignment-parts";
import type { LearningClient } from "./learning-client";
import type { LearningCopy } from "./learning-copy";

export const overviewPath = "/learning/overview";

/** The four counts in words, so they read the same on a phone and to a screen reader. */
export function countsText(t: LearningCopy, counts: TrainingOverviewCounts): string {
  return [
    `${t.colAssigned}: ${counts.assigned}`,
    `${t.stCompleted}: ${counts.completed}`,
    `${t.stInProgress}: ${counts.inProgress}`,
    `${t.overdue}: ${counts.overdue}`,
  ].join(" · ");
}

/** Downloads the overview rows the reader may see, for every published path or for one. */
export function ExportCsv({
  t,
  client,
  pathId,
  asOf,
}: {
  t: LearningCopy;
  client: LearningClient;
  pathId?: string;
  asOf: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      saveFile(await client.overviewCsv(pathId), `training-overview-${asOf}.csv`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => void download()}>
        {t.exportCsv}
      </Button>
      {failed && (
        <p role="alert" className="basis-full text-sm text-destructive">
          {t.exportFailed}
        </p>
      )}
    </>
  );
}
