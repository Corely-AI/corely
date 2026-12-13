import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Input, Label } from "@corely/ui";
import {
  EquipmentConditionSchema,
  type CustodyAssignmentView,
  type CustodyStaffOptions,
  type EquipmentCondition,
  type EquipmentCustody as EquipmentCustodyData,
  type EquipmentView,
} from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import {
  commandErrorKind,
  formatCivilDate,
  formatInstant,
  statusOf,
  type AssetsCopy,
  type AssetsErrorKind,
} from "./assets-copy";

const selectClass = "h-10 w-full rounded-md border bg-background px-3";

type Mode = "assign" | "handover" | "return";
interface CustodyFormValues {
  staffId: string;
  at: string;
  condition: EquipmentCondition;
  expectedReturnDate: string;
  requestId: string;
  note: string;
}

/** `datetime-local` value for the browser's own timezone. */
function localNow(): string {
  // Round up to a whole second so the default never predates a just-recorded handover.
  const now = new Date(Math.ceil(Date.now() / 1000) * 1000);
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

export function custodianName(t: AssetsCopy, view: CustodyAssignmentView): string {
  return view.custodian.displayName ?? t.custodyUnknownStaff;
}

/**
 * Who holds the item, with handover, return and earlier holders. Shown only to people who may
 * read custody; other readers see only whether the item is assigned.
 */
export function EquipmentCustody({
  t,
  client,
  equipment,
  locale,
  onChanged,
}: {
  t: AssetsCopy;
  client: AssetsClient;
  equipment: EquipmentView;
  locale: string;
  /** Called after a custody command: the item's condition and version may have changed. */
  onChanged: () => void;
}) {
  const [data, setData] = useState<EquipmentCustodyData>();
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<Mode | null>(null);
  const [values, setValues] = useState<CustodyFormValues>();
  const [staff, setStaff] = useState<CustodyStaffOptions["items"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AssetsErrorKind | "invalidCustodyForm" | "">("");
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    void client
      .custody(equipment.id, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch(() => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError(true);
        }
      });
    return () => controller.abort();
  }, [client, equipment.id, revision]);

  function open(next: Mode) {
    setError("");
    setMode(next);
    setValues({
      staffId: "",
      at: localNow(),
      condition: equipment.condition,
      expectedReturnDate: "",
      requestId: "",
      note: "",
    });
    if (next !== "return" && !staff) {
      void client
        .staffOptions()
        .then((result) => setStaff(result.items))
        .catch(() => setStaff([]));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values || !mode || !data) {
      return;
    }
    const at = new Date(values.at);
    if (Number.isNaN(at.getTime()) || (mode !== "return" && !values.staffId)) {
      setError("invalidCustodyForm");
      return;
    }
    const handover = {
      condition: values.condition,
      expectedReturnDate: values.expectedReturnDate || null,
      requestId: values.requestId.trim() || null,
      note: values.note.trim() || null,
    };
    const current = data.current;
    const [path, body] =
      mode === "assign"
        ? ["", { staffId: values.staffId, assignedAt: at.toISOString(), ...handover }]
        : mode === "handover"
          ? [
              `/${current?.id}/handover`,
              {
                version: current?.version,
                toStaffId: values.staffId,
                effectiveAt: at.toISOString(),
                ...handover,
              },
            ]
          : [
              `/${current?.id}/return`,
              {
                version: current?.version,
                returnedAt: at.toISOString(),
                condition: values.condition,
                note: values.note.trim() || null,
              },
            ];
    // A retry of the same command and input reuses its key, so it cannot hand over twice.
    const signature = JSON.stringify([mode, path, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      setData(await client.custodyCommand(equipment.id, path, body, key));
      keys.current.delete(signature);
      setMode(null);
      onChanged();
    } catch (failure: unknown) {
      setError(commandErrorKind(failure));
      if ([401, 403, 404].includes(statusOf(failure))) {
        setData(undefined);
        setLoadError(true);
        setMode(null);
      }
    } finally {
      setBusy(false);
    }
  }

  const set = (name: keyof CustodyFormValues) => (event: { target: { value: string } }) =>
    setValues((current) => current && { ...current, [name]: event.target.value });
  const assignable = !equipment.archivedAt && equipment.status === "IN_SERVICE";
  const canManage = Boolean(data?.access.canManage);
  const current = data?.current ?? null;

  return (
    <section aria-labelledby="equipment-custody" className="space-y-3">
      <h2 id="equipment-custody" className="text-lg font-semibold">
        {t.custodyTitle}
      </h2>
      {loadError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t.custodyLoadError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : !data ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t.loading}
        </p>
      ) : (
        <>
          {current ? (
            <CustodyCard t={t} view={current} locale={locale} />
          ) : (
            <p className="text-sm">{t.custodyNone}</p>
          )}
          {canManage && !mode && (
            <div className="flex flex-wrap gap-2">
              {current ? (
                <>
                  <Button disabled={busy} onClick={() => open("return")}>
                    {t.custodyReturn}
                  </Button>
                  {assignable && (
                    <Button variant="outline" disabled={busy} onClick={() => open("handover")}>
                      {t.custodyHandover}
                    </Button>
                  )}
                </>
              ) : assignable ? (
                <Button disabled={busy} onClick={() => open("assign")}>
                  {t.custodyAssign}
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">{t.notAssignable}</p>
              )}
            </div>
          )}
          {mode && values && (
            <form
              aria-label={t[`custodyMode_${mode}`]}
              className="grid max-w-xl gap-3 rounded-lg border p-4"
              onSubmit={(event) => void submit(event)}
            >
              <h3 className="font-medium">{t[`custodyMode_${mode}`]}</h3>
              {mode !== "return" && (
                <div className="grid gap-1">
                  <Label htmlFor="custody-staff">{t.custodyStaff}</Label>
                  <select
                    id="custody-staff"
                    className={selectClass}
                    value={values.staffId}
                    onChange={set("staffId")}
                    required
                  >
                    <option value="">{staff ? t.custodyChooseStaff : t.loading}</option>
                    {staff
                      ?.filter((option) => option.staffId !== current?.staffId)
                      .map((option) => (
                        <option key={option.staffId} value={option.staffId}>
                          {option.displayName}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <div className="grid gap-1">
                <Label htmlFor="custody-at">{t.custodyAt}</Label>
                <Input
                  id="custody-at"
                  type="datetime-local"
                  step={1}
                  value={values.at}
                  max={localNow()}
                  onChange={set("at")}
                  required
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="custody-condition">{t.condition}</Label>
                <select
                  id="custody-condition"
                  className={selectClass}
                  value={values.condition}
                  onChange={set("condition")}
                >
                  {EquipmentConditionSchema.options.map((value) => (
                    <option key={value} value={value}>
                      {t[`condition${value}`]}
                    </option>
                  ))}
                </select>
              </div>
              {mode !== "return" && (
                <>
                  <div className="grid gap-1">
                    <Label htmlFor="custody-expected">{t.custodyExpectedReturnField}</Label>
                    <Input
                      id="custody-expected"
                      type="date"
                      value={values.expectedReturnDate}
                      onChange={set("expectedReturnDate")}
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="custody-request">{t.custodyRequestField}</Label>
                    <Input
                      id="custody-request"
                      maxLength={160}
                      value={values.requestId}
                      onChange={set("requestId")}
                      aria-describedby="custody-request-hint"
                    />
                    <p id="custody-request-hint" className="text-xs text-muted-foreground">
                      {t.custodyRequestHint}
                    </p>
                  </div>
                </>
              )}
              <div className="grid gap-1">
                <Label htmlFor="custody-note">{t.custodyNoteField}</Label>
                <Input
                  id="custody-note"
                  maxLength={280}
                  value={values.note}
                  onChange={set("note")}
                />
              </div>
              {error && (
                <div role="alert" className="space-y-2 text-sm text-destructive">
                  <p>{t[custodyErrorKey(error)]}</p>
                  {error === "conflict" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        // The holder changed meanwhile, so this form no longer applies.
                        setError("");
                        setMode(null);
                        setRevision((value) => value + 1);
                        onChanged();
                      }}
                    >
                      {t.reload}
                    </Button>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  {t.custodySave}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setMode(null);
                    setError("");
                  }}
                >
                  {t.cancel}
                </Button>
              </div>
            </form>
          )}
          <div className="space-y-2">
            <h3 className="font-medium">{t.custodyPast}</h3>
            {data.past.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.custodyPastNone}</p>
            ) : (
              <ol className="space-y-2">
                {data.past.map((view) => (
                  <li key={view.id}>
                    <CustodyCard t={t} view={view} locale={locale} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function custodyErrorKey(error: AssetsErrorKind | "invalidCustodyForm"): keyof AssetsCopy {
  const custody: Partial<Record<AssetsErrorKind | "invalidCustodyForm", keyof AssetsCopy>> = {
    invalidCustodyForm: "custodyInvalidForm",
    conflict: "custodyConflict",
    invalid: "custodyInvalid",
  };
  return custody[error] ?? (error as keyof AssetsCopy);
}

/** One custody period: name, times, conditions and acknowledgment. No other personnel data. */
export function CustodyCard({
  t,
  view,
  locale,
}: {
  t: AssetsCopy;
  view: CustodyAssignmentView;
  locale: string;
}) {
  const active = view.status === "ACTIVE";
  const facts: [string, string][] = [
    [t.custodySince, formatInstant(view.assignedAt, locale)],
    [t.custodyConditionOut, t[`condition${view.conditionAtHandover}`]],
    ...(active
      ? ([
          [
            t.custodyExpectedReturn,
            view.expectedReturnDate
              ? formatCivilDate(view.expectedReturnDate, locale)
              : t.custodyNotSet,
          ],
        ] as [string, string][])
      : ([
          [t.custodyReturnedAt, view.returnedAt ? formatInstant(view.returnedAt, locale) : ""],
          [
            t.custodyConditionIn,
            view.conditionAtReturn ? t[`condition${view.conditionAtReturn}`] : "",
          ],
        ] as [string, string][])),
    [
      t.custodyAcknowledgment,
      view.acknowledgedAt ? formatInstant(view.acknowledgedAt, locale) : t.custodyNotAcknowledged,
    ],
    ...(view.note ? ([[t.custodyNote, view.note]] as [string, string][]) : []),
    ...(view.returnNote ? ([[t.custodyReturnNote, view.returnNote]] as [string, string][]) : []),
  ];
  return (
    <div className="space-y-2 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{custodianName(t, view)}</span>
        {active && view.custodian.departed && (
          <Badge variant="destructive">{t.custodyDeparted}</Badge>
        )}
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {view.requestId && (
        <p className="text-sm">
          <Link
            className="underline underline-offset-4"
            to={`/requests/${encodeURIComponent(view.requestId)}`}
          >
            {t.custodyRequest}
          </Link>{" "}
          <span className="text-muted-foreground">{t.custodyRequestNote}</span>
        </p>
      )}
    </div>
  );
}
