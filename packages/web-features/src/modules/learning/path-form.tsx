import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Button, Input, Label, Textarea } from "@corely/ui";
import {
  CreateTrainingPathSchema,
  LEARNING_LIMITS,
  TrainingLinkUrlSchema,
  type CreateTrainingPath,
  type TrainingPathView,
  type TrainingProcedureOptions,
} from "@corely/contracts";
import type { LearningClient } from "./learning-client";
import type { LearningCopy, LearningErrorKind } from "./learning-copy";
import { statusOf } from "./learning-copy";

/** A step while it is edited. `id` is set for steps the path already has. */
export type EditorStep =
  | { key: string; id?: string; kind: "procedure"; procedureId: string; title: string | null }
  | { key: string; id?: string; kind: "link"; title: string; url: string };

export interface PathFormValues {
  name: string;
  description: string;
  steps: EditorStep[];
  takeOwnership: boolean;
}

export type PathFormFields = Required<CreateTrainingPath>;

export function pathFormValues(path?: TrainingPathView): PathFormValues {
  return {
    name: path?.name ?? "",
    description: path?.description ?? "",
    steps: (path?.steps ?? []).map((step) =>
      step.kind === "link"
        ? { key: step.id, id: step.id, kind: "link", title: step.title, url: step.url }
        : {
            key: step.id,
            id: step.id,
            kind: "procedure",
            procedureId: step.procedureId,
            title: step.available ? step.title : null,
          }
    ),
    takeOwnership: false,
  };
}

/** The request fields, or null when the form cannot be sent as it is. */
export function pathFields(values: PathFormValues): PathFormFields | null {
  const parsed = CreateTrainingPathSchema.safeParse({
    name: values.name,
    description: values.description.trim() ? values.description : null,
    steps: values.steps.map((step) =>
      step.kind === "link"
        ? { ...(step.id ? { id: step.id } : {}), kind: step.kind, title: step.title, url: step.url }
        : { ...(step.id ? { id: step.id } : {}), kind: step.kind, procedureId: step.procedureId }
    ),
  });
  return parsed.success ? (parsed.data as PathFormFields) : null;
}

/** An error about the sent input is stale once the input changes. */
export function afterPathFieldEdit(error: LearningErrorKind | ""): LearningErrorKind | "" {
  return error === "conflict" || error === "denied" || error === "notFound" ? error : "";
}

export function PathForm({
  t,
  client,
  values,
  onChange,
  busy,
  error,
  submitLabel,
  onSubmit,
  onCancel,
  onReload,
  offerOwnership = false,
}: {
  t: LearningCopy;
  client: Pick<LearningClient, "procedureOptions">;
  values: PathFormValues;
  onChange: (values: PathFormValues) => void;
  busy: boolean;
  error: LearningErrorKind | "";
  submitLabel: string;
  onSubmit: (fields: PathFormFields) => void;
  onCancel: () => void;
  /** Offered on a stale-version conflict. */
  onReload?: () => void;
  /** Shown when another training owner currently owns the path. */
  offerOwnership?: boolean;
}) {
  const [invalid, setInvalid] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState({ query: "", revision: 0 });
  const [options, setOptions] = useState<TrainingProcedureOptions>();
  const [optionsState, setOptionsState] = useState<"loading" | "error" | "">("loading");
  const [link, setLink] = useState({ title: "", url: "" });
  const [linkError, setLinkError] = useState<"linkInvalid" | "linkPending" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setOptionsState("loading");
    void client
      .procedureOptions(search.query, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setOptions(result);
          setOptionsState("");
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          // Without the manage permission the whole form is refused on submit anyway.
          setOptions(
            [401, 403].includes(statusOf(failure))
              ? { knowledgeAvailable: false, items: [], limited: false }
              : undefined
          );
          setOptionsState([401, 403].includes(statusOf(failure)) ? "" : "error");
        }
      });
    return () => controller.abort();
  }, [client, search]);

  const update = (patch: Partial<PathFormValues>) => {
    setInvalid(false);
    onChange({ ...values, ...patch });
  };
  const full = values.steps.length >= LEARNING_LIMITS.stepsPerPath;
  const hasProcedure = (procedureId: string) =>
    values.steps.some((step) => step.kind === "procedure" && step.procedureId === procedureId);
  function move(index: number, offset: -1 | 1) {
    const steps = [...values.steps];
    const [step] = steps.splice(index, 1);
    steps.splice(index + offset, 0, step);
    update({ steps });
  }
  function addLink() {
    const title = link.title.trim();
    const url = link.url.trim();
    const ok =
      title.length > 0 &&
      title.length <= LEARNING_LIMITS.stepTitleMax &&
      TrainingLinkUrlSchema.safeParse(url).success &&
      !values.steps.some((step) => step.kind === "link" && step.url === url);
    setLinkError(ok ? "" : "linkInvalid");
    if (ok) {
      update({
        steps: [...values.steps, { key: crypto.randomUUID(), kind: "link", title, url }],
      });
      setLink({ title: "", url: "" });
    }
  }
  const linkFields = (patch: Partial<typeof link>) => {
    setLinkError("");
    setLink({ ...link, ...patch });
  };
  /** Enter in a link field adds the link; it would otherwise save the path without it. */
  function addLinkOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!full) {
        addLink();
      }
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (link.title.trim() || link.url.trim()) {
      // A link that was typed but not added would be lost without a word.
      setLinkError("linkPending");
      return;
    }
    const fields = pathFields(values);
    setInvalid(!fields);
    if (fields) {
      onSubmit(fields);
    }
  }
  const stepName = (step: EditorStep) => step.title ?? t.stepUnavailable;
  const message = invalid ? t.invalidForm : error ? t[error] : "";

  return (
    <form aria-label={submitLabel} className="grid max-w-3xl gap-6" onSubmit={submit} noValidate>
      <div className="grid gap-4 rounded-lg border p-4">
        <div className="grid gap-1">
          <Label htmlFor="path-name">{t.name}</Label>
          <Input
            id="path-name"
            maxLength={LEARNING_LIMITS.nameMax}
            value={values.name}
            onChange={(event) => update({ name: event.target.value })}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="path-description">{t.description}</Label>
          <Textarea
            id="path-description"
            rows={3}
            maxLength={LEARNING_LIMITS.descriptionMax}
            value={values.description}
            onChange={(event) => update({ description: event.target.value })}
          />
        </div>
        {offerOwnership && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={values.takeOwnership}
              onChange={(event) => update({ takeOwnership: event.target.checked })}
            />
            {t.takeOwnership}
          </label>
        )}
      </div>

      <fieldset className="grid gap-3 rounded-lg border p-4">
        <legend className="px-1 text-lg font-semibold">{t.steps}</legend>
        <p className="text-sm text-muted-foreground">{t.stepsHint}</p>
        {values.steps.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            {t.noSteps}
          </p>
        ) : (
          <ol className="divide-y rounded-lg border">
            {values.steps.map((step, index) => (
              <li key={step.key} className="flex flex-wrap items-center gap-3 p-3">
                <span
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium"
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 basis-56">
                  {step.kind === "link" ? (
                    <div className="grid gap-1">
                      <Label htmlFor={`step-title-${step.key}`} className="sr-only">
                        {t.linkTitle}
                      </Label>
                      <Input
                        id={`step-title-${step.key}`}
                        maxLength={LEARNING_LIMITS.stepTitleMax}
                        value={step.title}
                        onChange={(event) =>
                          update({
                            steps: values.steps.map((current) =>
                              current.key === step.key && current.kind === "link"
                                ? { ...current, title: event.target.value }
                                : current
                            ),
                          })
                        }
                      />
                      <p className="break-all text-xs text-muted-foreground">
                        {t.stepLink} · {step.url}
                      </p>
                    </div>
                  ) : (
                    <>
                      <p className="break-words font-medium">{stepName(step)}</p>
                      <p className="text-xs text-muted-foreground">
                        {step.title === null ? t.stepUnavailableHint : t.stepProcedure}
                      </p>
                    </>
                  )}
                </div>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`${t.moveUp}: ${stepName(step)}`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`${t.moveDown}: ${stepName(step)}`}
                    disabled={index === values.steps.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`${t.remove}: ${stepName(step)}`}
                    onClick={() =>
                      update({ steps: values.steps.filter((current) => current.key !== step.key) })
                    }
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}

        <section className="grid gap-2" aria-labelledby="add-procedure">
          <h3 id="add-procedure" className="font-medium">
            {t.addProcedure}
          </h3>
          {options && !options.knowledgeAvailable ? (
            <p role="note" className="text-sm text-muted-foreground">
              {t.knowledgeUnavailable}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <div className="grid min-w-0 flex-1 gap-1 sm:max-w-xs">
                  <Label htmlFor="procedure-search">{t.procedureSearch}</Label>
                  <Input
                    id="procedure-search"
                    type="search"
                    maxLength={LEARNING_LIMITS.searchMax}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        setSearch({ query, revision: search.revision + 1 });
                      }
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={optionsState === "loading"}
                  onClick={() => setSearch({ query, revision: search.revision + 1 })}
                >
                  {t.procedureSearchAction}
                </Button>
              </div>
              {optionsState === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                  {t.procedureLoadError}
                </p>
              ) : options && options.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.procedureNone}</p>
              ) : (
                options && (
                  <ul className="divide-y rounded-lg border" aria-label={t.addProcedure}>
                    {options.items.map((option) => {
                      const present = hasProcedure(option.procedureId);
                      return (
                        <li
                          key={option.procedureId}
                          className="flex flex-wrap items-center justify-between gap-2 p-3"
                        >
                          <span className="min-w-0 break-words">
                            {option.title}
                            <span className="block text-xs text-muted-foreground">
                              {t.procedureVersion} {option.procedureVersion}
                            </span>
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={`${present ? t.added : t.add}: ${option.title}`}
                            disabled={present || full}
                            onClick={() =>
                              update({
                                steps: [
                                  ...values.steps,
                                  {
                                    key: crypto.randomUUID(),
                                    kind: "procedure",
                                    procedureId: option.procedureId,
                                    title: option.title,
                                  },
                                ],
                              })
                            }
                          >
                            {present ? t.added : t.add}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
              {options?.limited && (
                <p className="text-xs text-muted-foreground">{t.procedureLimited}</p>
              )}
            </>
          )}
        </section>

        <section className="grid gap-2" aria-labelledby="add-link">
          <h3 id="add-link" className="font-medium">
            {t.addLink}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid content-start gap-1">
              <Label htmlFor="link-title">{t.linkTitle}</Label>
              <Input
                id="link-title"
                maxLength={LEARNING_LIMITS.stepTitleMax}
                value={link.title}
                onChange={(event) => linkFields({ title: event.target.value })}
                onKeyDown={addLinkOnEnter}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="link-url">{t.linkUrl}</Label>
              <Input
                id="link-url"
                type="url"
                inputMode="url"
                maxLength={LEARNING_LIMITS.urlMax}
                aria-describedby="link-url-hint"
                value={link.url}
                onChange={(event) => linkFields({ url: event.target.value })}
                onKeyDown={addLinkOnEnter}
              />
              <p id="link-url-hint" className="text-xs text-muted-foreground">
                {t.linkUrlHint}
              </p>
            </div>
          </div>
          {linkError && (
            <p role="alert" className="text-sm text-destructive">
              {t[linkError]}
            </p>
          )}
          <div>
            <Button type="button" variant="outline" disabled={full} onClick={addLink}>
              {t.addLink}
            </Button>
          </div>
        </section>
      </fieldset>

      {message && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{message}</p>
          {error === "conflict" && onReload && (
            <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
