import { useEffect, useRef, useState } from "react";
import { Button, Label } from "@corely/ui";
import type { TrainingPathView, TrainingStaff } from "@corely/contracts";
import { staffName } from "./assignment-parts";
import type { LearningClient } from "./learning-client";
import { commandErrorKind, type LearningCopy, type LearningErrorKind } from "./learning-copy";

const selectClass = "h-10 w-full rounded-md border bg-background px-3 sm:max-w-xs";

/**
 * Who confirms completion of this path. Everyone sees the name; a training owner can change it
 * while the path is not archived.
 */
export function PathReviewer({
  client,
  t,
  path,
  onChanged,
  onLostAccess,
}: {
  client: LearningClient;
  t: LearningCopy;
  path: TrainingPathView;
  onChanged: (path: TrainingPathView) => void;
  onLostAccess: (kind: "denied" | "notFound") => void;
}) {
  const editable = path.access.canManage && path.status !== "archived";
  const [staff, setStaff] = useState<TrainingStaff[]>();
  const [choice, setChoice] = useState(path.reviewer?.staffId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LearningErrorKind | "">("");
  const [saved, setSaved] = useState(false);
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    if (!editable) {
      return;
    }
    const controller = new AbortController();
    void client
      .staffOptions(controller.signal)
      .then((options) => !controller.signal.aborted && setStaff(options.items))
      .catch(() => !controller.signal.aborted && setStaff([]));
    return () => controller.abort();
  }, [client, editable]);
  useEffect(() => setChoice(path.reviewer?.staffId ?? ""), [path.reviewer?.staffId]);

  async function save() {
    const signature = `${path.version}:${choice}`;
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const updated = await client.pathCommand(
        "POST",
        `/${encodeURIComponent(path.id)}/reviewer`,
        { version: path.version, reviewerStaffId: choice || null },
        key
      );
      keys.current.delete(signature);
      onChanged(updated);
      setSaved(true);
    } catch (failure: unknown) {
      const kind = commandErrorKind(failure);
      if (kind === "denied" || kind === "notFound") {
        onLostAccess(kind);
        return;
      }
      setError(kind);
    } finally {
      setBusy(false);
    }
  }

  if (!editable && !path.reviewer) {
    return null;
  }
  // The current reviewer stays selectable even when they have left since.
  const options =
    path.reviewer && !staff?.some((person) => person.staffId === path.reviewer?.staffId)
      ? [path.reviewer, ...(staff ?? [])]
      : (staff ?? []);
  return (
    <section className="max-w-3xl space-y-2" aria-labelledby="path-reviewer">
      <h2 id="path-reviewer" className="text-lg font-semibold">
        {t.reviewerSection}
      </h2>
      {!editable ? (
        <p>
          {t.assignReviewer}: {path.reviewer ? staffName(t, path.reviewer) : t.reviewerNone}
        </p>
      ) : (
        <>
          <p id="path-reviewer-hint" className="text-sm text-muted-foreground">
            {t.reviewerHint}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-0 flex-1 gap-1 sm:max-w-xs">
              <Label htmlFor="path-reviewer-select">{t.assignReviewer}</Label>
              <select
                id="path-reviewer-select"
                className={selectClass}
                aria-describedby="path-reviewer-hint"
                value={choice}
                disabled={busy}
                onChange={(event) => {
                  setChoice(event.target.value);
                  setSaved(false);
                }}
              >
                <option value="">{t.reviewerNone}</option>
                {options.map((person) => (
                  <option key={person.staffId} value={person.staffId}>
                    {staffName(t, person)}
                  </option>
                ))}
              </select>
            </div>
            <Button
              variant="outline"
              disabled={busy || choice === (path.reviewer?.staffId ?? "")}
              onClick={() => void save()}
            >
              {t.reviewerSave}
            </Button>
          </div>
          {saved && !error && (
            <p role="status" className="text-sm">
              {t.saved}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t[error]}
            </p>
          )}
        </>
      )}
    </section>
  );
}
