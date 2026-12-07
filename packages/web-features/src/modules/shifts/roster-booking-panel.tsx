import { useEffect, useRef, useState } from "react";
import { Badge, Button, Label, LoadingSkeleton, Skeleton } from "@corely/ui";
import type {
  ShiftsBookingConstraint,
  ShiftsBookingExceptionList,
  ShiftsSettings,
} from "@corely/contracts";
import type { ShiftsPublicationClient } from "./shifts-publication-client";
import { fill, shiftsPublicationCopy } from "./shifts-publication-copy";
import { formatInstant, statusOf } from "./shifts-copy";

type PanelClient = Pick<
  ShiftsPublicationClient,
  "bookingExceptions" | "settings" | "updateSettings"
>;
const constraints: ShiftsBookingConstraint[] = ["NONE", "PUBLISHED_SHIFTS"];

/**
 * Roster detail panel: the workspace booking policy (publishers) and the Booking commitments
 * that fall outside the latest published shifts. Read-only towards Booking: nothing is cancelled.
 */
export function RosterBookingPanel({
  client,
  periodId,
  publishedVersion,
  canPublish,
  timezone,
  locale,
}: {
  client: PanelClient;
  periodId: string;
  publishedVersion: number | null;
  canPublish: boolean;
  timezone: string;
  locale: string;
}) {
  const t = shiftsPublicationCopy(locale);
  const [exceptions, setExceptions] = useState<ShiftsBookingExceptionList>();
  const [settings, setSettings] = useState<ShiftsSettings>();
  const [selection, setSelection] = useState<ShiftsBookingConstraint>();
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<"" | "saved" | "conflict" | "failed">("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const settingsLoad = useRef<AbortController>();
  const choice = selection ?? settings?.bookingConstraint ?? "NONE";
  const pendingKey = useRef<{ signature: string; key: string }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoadFailed(false);
    void client
      .bookingExceptions(periodId, signal)
      .then((list) => !signal.aborted && setExceptions(list))
      .catch(() => !signal.aborted && setLoadFailed(true));
    return () => controller.abort();
  }, [client, periodId, publishedVersion, revision]);

  useEffect(() => {
    if (!canPublish || saving) {
      return;
    }
    const controller = new AbortController();
    settingsLoad.current = controller;
    setSettingsFailed(false);
    void client
      .settings(controller.signal)
      .then((current) => {
        if (!controller.signal.aborted) {
          setSettings((previous) =>
            previous && previous.version > current.version ? previous : current
          );
        }
      })
      .catch(() => !controller.signal.aborted && setSettingsFailed(true));
    return () => controller.abort();
  }, [client, canPublish, saving, revision]);

  async function savePolicy() {
    if (!settings) {
      return;
    }
    // A retried save of the same intent keeps its Idempotency-Key.
    const signature = JSON.stringify([settings.version, choice]);
    if (pendingKey.current?.signature !== signature) {
      pendingKey.current = { signature, key: crypto.randomUUID() };
    }
    settingsLoad.current?.abort();
    setSaving(true);
    setStatus("");
    try {
      const next = await client.updateSettings(
        { version: settings.version, bookingConstraint: choice },
        pendingKey.current.key
      );
      pendingKey.current = undefined;
      setSettings(next);
      setSelection(undefined);
      setStatus("saved");
      setRevision((value) => value + 1);
    } catch (failure: unknown) {
      setStatus(statusOf(failure) === 409 ? "conflict" : "failed");
    } finally {
      setSaving(false);
    }
  }

  const policy = settings?.bookingConstraint ?? exceptions?.bookingConstraint;
  return (
    <section aria-labelledby="roster-booking" className="space-y-3 rounded-md border p-3">
      <h2 id="roster-booking" className="text-lg font-semibold">
        {t.bookingTitle}
      </h2>
      {canPublish && settings && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="grid w-full min-w-0 grid-cols-1 gap-1 sm:flex-1">
            <Label htmlFor="booking-policy" className="break-words">
              {t.policyLabel}
            </Label>
            <select
              id="booking-policy"
              className="h-10 w-full min-w-0 max-w-full truncate rounded-md border bg-background px-3"
              value={choice}
              disabled={saving}
              onChange={(event) => setSelection(event.target.value as ShiftsBookingConstraint)}
            >
              {constraints.map((value) => (
                <option key={value} value={value}>
                  {t[`policy${value}`]}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="outline"
            disabled={saving || choice === settings.bookingConstraint}
            onClick={() => void savePolicy()}
          >
            {t.savePolicy}
          </Button>
        </div>
      )}
      {canPublish && settingsFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>{t.policyFailed}</span>
          <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      )}
      {!canPublish && policy && (
        <p className="text-sm">
          {t.policyLabel}: <span className="font-medium">{t[`policy${policy}`]}</span>
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t.policyHint}</p>
      {status === "saved" && (
        <p role="status" className="text-sm">
          {t.policySaved}
        </p>
      )}
      {(status === "conflict" || status === "failed") && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>{status === "conflict" ? t.policyConflict : t.policyFailed}</span>
          {status === "conflict" && (
            <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.reload}
            </Button>
          )}
        </div>
      )}

      <h3 className="font-semibold">{t.exceptionsTitle}</h3>
      {loadFailed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>{t.exceptionsFailed}</span>
          <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : null}
      {!exceptions && !loadFailed ? (
        <LoadingSkeleton label={t.exceptionsLoading}>
          <div className="divide-y rounded-md border">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex flex-col gap-1 p-2 sm:flex-row sm:justify-between">
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-5 w-44 max-w-full" />
              </div>
            ))}
          </div>
        </LoadingSkeleton>
      ) : !exceptions ? null : exceptions.publishedVersion === null ? (
        <p className="text-sm text-muted-foreground">{t.exceptionsNotPublished}</p>
      ) : exceptions.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.exceptionsEmpty}</p>
      ) : (
        <>
          <p className="text-sm">{t.exceptionsHint}</p>
          {exceptions.bookingConstraint === "NONE" && (
            <p className="text-sm text-muted-foreground">{t.policyNoneNotice}</p>
          )}
          <ul className="divide-y rounded-md border" aria-label={t.exceptionsTitle}>
            {exceptions.items.map((item) => (
              <li
                key={`${item.staffId}:${item.kind}:${item.commitmentId}`}
                className="flex flex-col gap-1 p-2 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="min-w-0 break-words font-medium">{item.staffDisplayName}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {item.kind === "hold" ? t.kindHold : t.kindBooking}
                  </Badge>
                  {formatInstant(item.startAt, locale, timezone)} –{" "}
                  {new Intl.DateTimeFormat(locale, {
                    timeStyle: "short",
                    timeZone: timezone,
                  }).format(new Date(item.endAt))}
                </span>
              </li>
            ))}
          </ul>
          {exceptions.truncated && (
            <p className="text-xs">{fill(t.truncated, { count: exceptions.items.length })}</p>
          )}
        </>
      )}
      {exceptions && (
        <p className="text-xs text-muted-foreground">
          {fill(t.checkedAt, { time: formatInstant(exceptions.evaluatedAt, locale, timezone) })}
        </p>
      )}
    </section>
  );
}
