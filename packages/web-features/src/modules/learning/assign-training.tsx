import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  LEARNING_LIMITS,
  resolveCorelyLocale,
  type AssignTrainingResult,
  type TrainingAssignOptions,
} from "@corely/contracts";
import { recordMessage, staffName } from "./assignment-parts";
import type { LearningClient } from "./learning-client";
import {
  commandErrorKind,
  fill,
  learningCopy,
  statusOf,
  type LearningErrorKind,
} from "./learning-copy";

const selectClass = "h-10 w-full rounded-md border bg-background px-3";
const recordsPath = "/learning/records";
const max = LEARNING_LIMITS.assignStaffMax;

/** Assigns one published path to the chosen staff. Assigning twice changes nothing. */
export function AssignTraining({
  client,
  locale = "en",
}: {
  client: LearningClient;
  locale?: string;
}) {
  const t = learningCopy(locale);
  const [params] = useSearchParams();
  const [options, setOptions] = useState<TrainingAssignOptions>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");
  const [pathId, setPathId] = useState(params.get("pathId") ?? "");
  const [staffIds, setStaffIds] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LearningErrorKind | "assignInvalid" | "assignTooMany" | "">(
    ""
  );
  const [result, setResult] = useState<AssignTrainingResult>();
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setLoadError("");
    void client
      .assignOptions(controller.signal)
      .then((loaded) => !controller.signal.aborted && setOptions(loaded))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setOptions(undefined);
          setLoadError([401, 403].includes(statusOf(failure)) ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, revision]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setResult(undefined);
    if (!pathId || staffIds.length === 0 || staffIds.length > max) {
      setError(staffIds.length > max ? "assignTooMany" : "assignInvalid");
      return;
    }
    const body = {
      pathId,
      staffIds: [...staffIds].sort(),
      dueDate: dueDate || null,
      language: resolveCorelyLocale(locale),
    };
    // A retry of the same selection reuses its key, so it cannot assign twice.
    const signature = JSON.stringify(body);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const signal = load.current?.signal;
    setBusy(true);
    setError("");
    try {
      const assigned = await client.assign(body, key);
      if (signal?.aborted) {
        return;
      }
      keys.current.delete(signature);
      setResult(assigned);
      setStaffIds([]);
    } catch (failure: unknown) {
      if (signal?.aborted) {
        return;
      }
      const kind = commandErrorKind(failure);
      if (kind === "denied") {
        setOptions(undefined);
        setLoadError("denied");
      }
      setError(kind === "invalid" ? "assignInvalid" : kind);
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
      }
    }
  }

  const header = (
    <PageHeader
      title={t.assignAction}
      subtitle={t.assignIntro}
      back={{ to: recordsPath, label: t.backToRecords }}
    />
  );
  if (loading) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.myLoading} />
      </PageLayout>
    );
  }
  if (!options) {
    return (
      <PageLayout>
        {header}
        <div role="alert" className="space-y-3">
          <p>{loadError === "denied" ? t.recordsDenied : t.myError}</p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      </PageLayout>
    );
  }
  const path = options.paths.find((option) => option.id === pathId);
  // A message about the last attempt goes away once the selection changes.
  const edited = () => {
    setError("");
    setResult(undefined);
  };
  const toggle = (staffId: string, checked: boolean) => {
    edited();
    setStaffIds((current) =>
      checked ? [...current, staffId] : current.filter((id) => id !== staffId)
    );
  };
  return (
    <PageLayout aria-busy={busy}>
      {header}
      <form className="max-w-3xl space-y-6" onSubmit={(event) => void submit(event)} noValidate>
        <div className="grid gap-1">
          <Label htmlFor="assign-path">{t.assignPath}</Label>
          {options.paths.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.assignNoPaths}</p>
          ) : (
            <select
              id="assign-path"
              className={selectClass}
              value={path ? pathId : ""}
              onChange={(event) => {
                edited();
                setPathId(event.target.value);
              }}
            >
              <option value="">{t.assignPathPlaceholder}</option>
              {options.paths.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          )}
          {path && (
            <p className="text-sm text-muted-foreground">
              {path.reviewer
                ? `${t.assignReviewer}: ${staffName(t, path.reviewer)}`
                : t.assignNoReviewer}
            </p>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t.assignStaff}</legend>
          {options.staff.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.assignNoStaff}</p>
          ) : (
            <ul className="grid gap-1 rounded-lg border p-2 sm:grid-cols-2">
              {options.staff.map((person) => {
                const inputId = `assign-staff-${person.staffId}`;
                return (
                  <li key={person.staffId} className="flex min-h-11 items-center gap-3 px-2">
                    <input
                      id={inputId}
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      checked={staffIds.includes(person.staffId)}
                      onChange={(event) => toggle(person.staffId, event.target.checked)}
                    />
                    <Label htmlFor={inputId} className="min-w-0 flex-1 break-words font-normal">
                      {staffName(t, person)}
                    </Label>
                  </li>
                );
              })}
            </ul>
          )}
          {staffIds.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {fill(t.assignSelected, { count: staffIds.length, max })}
            </p>
          )}
        </fieldset>
        <div className="grid gap-1 sm:max-w-xs">
          <Label htmlFor="assign-due">{t.assignDue}</Label>
          <Input
            id="assign-due"
            type="date"
            value={dueDate}
            aria-describedby="assign-due-hint"
            onChange={(event) => {
              edited();
              setDueDate(event.target.value);
            }}
          />
          <p id="assign-due-hint" className="text-sm text-muted-foreground">
            {t.assignDueHint}
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error === "assignInvalid"
              ? t.assignInvalid
              : error === "assignTooMany"
                ? fill(t.assignTooMany, { max })
                : recordMessage(t, error)}
          </p>
        )}
        {result && (
          <p role="status" className="text-sm">
            {fill(t.assignResult, { created: result.created, existing: result.existing })}
          </p>
        )}
        <Button type="submit" disabled={busy}>
          {t.assignSubmit}
        </Button>
      </form>
    </PageLayout>
  );
}
