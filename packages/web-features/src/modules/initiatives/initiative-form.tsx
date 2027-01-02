import { useEffect, useState, type FormEvent } from "react";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import {
  InitiativeOpenStatusSchema,
  type CreateInitiative,
  type InitiativeOpenStatus,
  type InitiativePerson,
  type InitiativeView,
} from "@corely/contracts";
import type { InitiativesClient } from "./initiatives-client";
import {
  errorKind,
  personName,
  type InitiativesCopy,
  type InitiativesErrorKind,
} from "./initiatives-copy";

export interface InitiativeFormValues {
  name: string;
  description: string;
  ownerStaffId: string;
  memberStaffIds: string[];
  startDate: string;
  targetDate: string;
  status: InitiativeOpenStatus;
}

export function initiativeFormValues(initiative?: InitiativeView): InitiativeFormValues {
  return {
    name: initiative?.name ?? "",
    description: initiative?.description ?? "",
    ownerStaffId: initiative?.ownerStaffId ?? "",
    memberStaffIds: initiative?.memberStaffIds ?? [],
    startDate: initiative?.startDate ?? "",
    targetDate: initiative?.targetDate ?? "",
    // The form opens only for initiatives that are not completed.
    status: InitiativeOpenStatusSchema.catch("ACTIVE").parse(initiative?.status ?? "PLANNED"),
  };
}

function toFields(values: InitiativeFormValues): Required<CreateInitiative> {
  return {
    name: values.name.trim(),
    description: values.description.trim() || null,
    ownerStaffId: values.ownerStaffId,
    memberStaffIds: values.memberStaffIds.filter((id) => id !== values.ownerStaffId),
    startDate: values.startDate || null,
    targetDate: values.targetDate || null,
    status: values.status,
  };
}

const controlClass = "w-full rounded-md border bg-background px-3";

export function InitiativeForm({
  t,
  client,
  values,
  onChange,
  current = [],
  busy,
  error,
  submitLabel,
  onSubmit,
  onCancel,
  onReload,
}: {
  t: InitiativesCopy;
  client: InitiativesClient;
  values: InitiativeFormValues;
  onChange: (values: InitiativeFormValues) => void;
  /** People already on the record; kept selectable after they left. */
  current?: InitiativePerson[];
  busy: boolean;
  error: InitiativesErrorKind | "";
  submitLabel: string;
  onSubmit: (fields: Required<CreateInitiative>) => void;
  onCancel: () => void;
  /** Given while the record is out of date; entered values are kept. */
  onReload?: () => void;
}) {
  const [active, setActive] = useState<InitiativePerson[]>();
  const [staffError, setStaffError] = useState<"denied" | "error" | "">("");
  const [revision, setRevision] = useState(0);
  const [problem, setProblem] = useState<"missingFields" | "invalidDates" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setStaffError("");
    void client
      .staffOptions(controller.signal)
      .then(
        ({ items }) =>
          !controller.signal.aborted &&
          setActive(items.map((person) => ({ ...person, archived: false })))
      )
      .catch(
        (failure: unknown) =>
          !controller.signal.aborted &&
          setStaffError(errorKind(failure) === "denied" ? "denied" : "error")
      );
    return () => controller.abort();
  }, [client, revision]);

  const set = (patch: Partial<InitiativeFormValues>) => {
    setProblem("");
    onChange({ ...values, ...patch });
  };
  function submit(event: FormEvent) {
    event.preventDefault();
    const next =
      !values.name.trim() || !values.ownerStaffId
        ? "missingFields"
        : values.startDate && values.targetDate && values.startDate > values.targetDate
          ? "invalidDates"
          : "";
    setProblem(next);
    if (!next) {
      onSubmit(toFields(values));
    }
  }

  if (staffError) {
    return (
      <div role="alert" className="space-y-3">
        <p>{staffError === "denied" ? t.denied : t.staffError}</p>
        {staffError === "error" && (
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        )}
      </div>
    );
  }
  if (!active) {
    return <LoadingSkeleton variant="form" label={t.loading} />;
  }
  const people = [
    ...active,
    ...current.filter((person) => !active.some(({ staffId }) => staffId === person.staffId)),
  ];
  const message = problem ? t[problem] : error ? t[error] : "";
  return (
    <form
      aria-label={submitLabel}
      className="grid max-w-3xl gap-4 rounded-lg border p-4 sm:grid-cols-2"
      onSubmit={submit}
      noValidate
    >
      {/* What is typed during a save would be lost when it succeeds. */}
      <fieldset disabled={busy} className="contents">
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="initiative-name">{t.name}</Label>
          <Input
            id="initiative-name"
            maxLength={120}
            value={values.name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </div>
        <div className="grid content-start gap-1">
          <Label htmlFor="initiative-owner">{t.owner}</Label>
          <select
            id="initiative-owner"
            className={`${controlClass} h-10`}
            value={values.ownerStaffId}
            onChange={(event) => set({ ownerStaffId: event.target.value })}
          >
            <option value="">{t.chooseOwner}</option>
            {people.map((person) => (
              <option key={person.staffId} value={person.staffId}>
                {personName(t, person)}
              </option>
            ))}
          </select>
          {people.length === 0 && <p className="text-xs text-muted-foreground">{t.noStaff}</p>}
        </div>
        <div className="grid content-start gap-1">
          <Label htmlFor="initiative-status">{t.statusLabel}</Label>
          <select
            id="initiative-status"
            className={`${controlClass} h-10`}
            value={values.status}
            onChange={(event) => set({ status: event.target.value as InitiativeOpenStatus })}
          >
            {InitiativeOpenStatusSchema.options.map((value) => (
              <option key={value} value={value}>
                {t.status[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="initiative-start">{t.startDateOptional}</Label>
          <Input
            id="initiative-start"
            type="date"
            value={values.startDate}
            onChange={(event) => set({ startDate: event.target.value })}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="initiative-target">{t.targetDateOptional}</Label>
          <Input
            id="initiative-target"
            type="date"
            value={values.targetDate}
            onChange={(event) => set({ targetDate: event.target.value })}
          />
        </div>
        <fieldset className="grid gap-2 sm:col-span-2" aria-describedby="initiative-members-hint">
          <legend className="text-sm font-medium">{t.members}</legend>
          <p id="initiative-members-hint" className="text-xs text-muted-foreground">
            {t.membersHint}
          </p>
          <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
            {people
              .filter(({ staffId }) => staffId !== values.ownerStaffId)
              .map((person) => (
                <label key={person.staffId} className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={values.memberStaffIds.includes(person.staffId)}
                    onChange={(event) =>
                      set({
                        memberStaffIds: event.target.checked
                          ? [...values.memberStaffIds, person.staffId]
                          : values.memberStaffIds.filter((id) => id !== person.staffId),
                      })
                    }
                  />
                  {personName(t, person)}
                </label>
              ))}
          </div>
        </fieldset>
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="initiative-description">{t.descriptionOptional}</Label>
          <textarea
            id="initiative-description"
            className={`${controlClass} min-h-24 py-2`}
            maxLength={2000}
            value={values.description}
            onChange={(event) => set({ description: event.target.value })}
          />
        </div>
        {message && (
          <div role="alert" className="space-y-2 text-sm text-destructive sm:col-span-2">
            <p>{message}</p>
            {onReload && !problem && (
              <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
                {t.reload}
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {submitLabel}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {t.cancel}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
