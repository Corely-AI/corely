import { Link } from "react-router-dom";
import { ExternalLink, FileText, Link2, TriangleAlert } from "lucide-react";
import type { TrainingPathStepView } from "@corely/contracts";
import type { LearningCopy } from "./learning-copy";

/** Reader view of a Knowledge procedure; the step itself holds only its id. */
export const procedureHref = (procedureId: string) =>
  `/knowledge/published/${encodeURIComponent(procedureId)}`;

/** What a step is called on screen. An unavailable procedure shows no title. */
export function stepLabel(t: LearningCopy, step: TrainingPathStepView): string {
  return step.kind === "link" ? step.title : (step.title ?? t.stepUnavailable);
}

/** One step's title, kind and target, without any list markup. */
export function StepSummary({ t, step }: { t: LearningCopy; step: TrainingPathStepView }) {
  if (step.kind === "link") {
    return (
      <div className="min-w-0">
        <a
          className="inline-flex max-w-full items-center gap-1 break-words font-medium underline-offset-4 hover:underline"
          href={step.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Link2 className="size-4 shrink-0" aria-hidden="true" />
          {step.title}
          <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          <span className="sr-only">({t.opensNewTab})</span>
        </a>
        <p className="break-all text-xs text-muted-foreground">
          {t.stepLink} · {step.url}
        </p>
      </div>
    );
  }
  if (!step.available || step.title === null) {
    return (
      <div className="min-w-0">
        <p className="inline-flex items-center gap-1 font-medium">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {t.stepUnavailable}
        </p>
        <p className="text-xs text-muted-foreground">{t.stepUnavailableHint}</p>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <Link
        className="inline-flex max-w-full items-center gap-1 break-words font-medium underline-offset-4 hover:underline"
        to={procedureHref(step.procedureId)}
      >
        <FileText className="size-4 shrink-0" aria-hidden="true" />
        {step.title}
      </Link>
      <p className="text-xs text-muted-foreground">
        {t.stepProcedure}
        {step.procedureVersion !== null && ` · ${t.procedureVersion} ${step.procedureVersion}`}
      </p>
    </div>
  );
}
