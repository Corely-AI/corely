import { useEffect, useRef, useState } from "react";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { MyShift, MyShiftsPreferences, MyShiftsView } from "@corely/contracts";
import type { ShiftsPublicationClient } from "./shifts-publication-client";
import { fill, localDate, shiftCivilDate, shiftsPublicationCopy } from "./shifts-publication-copy";
import { formatCivilDate, formatInstant, statusOf } from "./shifts-copy";
import type { ShiftRequestsClient } from "./shift-requests-client";
import { shiftRequestsCopy } from "./shift-requests-copy";
import { OpenShiftsSection } from "./open-shifts-section";
import { useShiftClaims } from "./use-shift-proposal";
import { SwapRequestDialog } from "./swap-request-dialog";

type MyShiftsClient = Pick<
  ShiftsPublicationClient,
  "myShifts" | "myPreferences" | "updateMyPreferences"
>;
const rangeDays = 14;

/**
 * Mobile-first staff schedule: own published shifts only, change markers against the previous
 * publication, version and freshness. Drafts and other people's shifts are never requested.
 * With a `requests` client (SHIFT-04) staff can also claim open shifts and request swaps.
 */
export function MyShifts({
  client,
  requests,
  locale = "en",
  today = localDate(new Date()),
}: {
  client: MyShiftsClient;
  requests?: ShiftRequestsClient;
  locale?: string;
  today?: string;
}) {
  const t = shiftsPublicationCopy(locale);
  const requestCopy = shiftRequestsCopy(locale);
  const claims = useShiftClaims(requests, requestCopy);
  const [swapping, setSwapping] = useState<{ periodId: string; shift: MyShift }>();
  const [from, setFrom] = useState(today);
  const to = shiftCivilDate(from, rangeDays - 1);
  const [loadedView, setView] = useState<MyShiftsView>();
  const [error, setError] = useState<"" | "denied" | "failed">("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [preferences, setPreferences] = useState<MyShiftsPreferences>();
  const [prefStatus, setPrefStatus] = useState<"" | "saved" | "failed">("");
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    client
      .myShifts({ from, to }, signal)
      .then((result) => !signal.aborted && setView(result))
      .catch((failure: unknown) => {
        if (!signal.aborted) {
          setView(undefined);
          setError([401, 403].includes(statusOf(failure)) ? "denied" : "failed");
        }
      })
      .finally(() => !signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, from, to, revision]);

  useEffect(() => {
    const controller = new AbortController();
    client
      .myPreferences(controller.signal)
      .then((result) => !controller.signal.aborted && setPreferences(result))
      .catch(() => undefined);
    return () => controller.abort();
  }, [client]);

  async function toggleNotifications(enabled: boolean) {
    if (!preferences || saving.current) {
      return;
    }
    saving.current = true;
    setPrefStatus("");
    try {
      setPreferences(
        await client.updateMyPreferences(
          { version: preferences.version, publicationNotifications: enabled },
          crypto.randomUUID()
        )
      );
      setPrefStatus("saved");
    } catch {
      setPrefStatus("failed");
      await client
        .myPreferences(new AbortController().signal)
        .then(setPreferences)
        .catch(() => undefined);
    } finally {
      saving.current = false;
    }
  }

  const view = loadedView?.from === from && loadedView.to === to ? loadedView : undefined;
  const shifts = (view?.periods ?? [])
    .flatMap((period) => period.shifts.map((shift) => ({ shift, period })))
    .sort((first, second) => first.shift.startsAt.localeCompare(second.shift.startsAt));
  const days = [...new Set(shifts.map(({ shift }) => shift.date))];
  const removed = (view?.periods ?? []).flatMap((period) =>
    period.removedShifts.map((shift) => ({ shift, period }))
  );

  return (
    <PageLayout>
      <PageHeader title={t.myTitle} subtitle={t.myIntro} />
      <div className="w-full max-w-2xl min-w-0 space-y-5">
        <nav className="flex items-center justify-between gap-2" aria-label={t.myTitle}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSwapping(undefined);
              setFrom((current) => shiftCivilDate(current, -rangeDays));
            }}
          >
            ← {t.earlier}
          </Button>
          <span className="text-center text-sm font-medium">
            {formatCivilDate(from, locale, false)} – {formatCivilDate(to, locale, false)}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSwapping(undefined);
              setFrom((current) => shiftCivilDate(current, rangeDays));
            }}
          >
            {t.later} →
          </Button>
        </nav>

        {!view && (loading || !error) ? (
          <LoadingSkeleton variant="list" label={t.loading} />
        ) : error ? (
          <div role="alert" className="space-y-3 rounded-md border p-3 text-sm">
            <p>{error === "denied" ? t.denied : t.failed}</p>
            {error === "failed" && (
              <Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>
                {t.retry}
              </Button>
            )}
          </div>
        ) : view && !view.linked ? (
          <p className="rounded-md border p-3 text-sm">{t.notLinked}</p>
        ) : (
          <>
            {days.length === 0 ? (
              <p className="rounded-md border p-3 text-sm text-muted-foreground">{t.empty}</p>
            ) : (
              <ol className="space-y-3" aria-busy={loading}>
                {days.map((day) => (
                  <li key={day} className="space-y-2">
                    <h2 className="text-sm font-semibold">{formatCivilDate(day, locale)}</h2>
                    <ul className="space-y-2">
                      {shifts
                        .filter(({ shift }) => shift.date === day)
                        .map(({ shift, period }) => (
                          <li key={shift.id} className="space-y-1 rounded-md border p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-base font-medium">
                                {shift.startTime}–{shift.endTime}
                                {shift.endTime <= shift.startTime && (
                                  <span className="ml-1 text-xs text-muted-foreground">
                                    ({t.endsNextDay})
                                  </span>
                                )}
                              </p>
                              {shift.change && (
                                <Badge variant={shift.change === "ADDED" ? "default" : "secondary"}>
                                  {t[`marker${shift.change}`]}
                                </Badge>
                              )}
                            </div>
                            <p className="break-words text-sm">{shift.label}</p>
                            {shift.note && (
                              <p className="break-words text-sm text-muted-foreground">
                                {shift.note}
                              </p>
                            )}
                            <p className="text-xs text-muted-foreground">
                              {period.name} · {period.timezone}
                            </p>
                            {requests && shift.date >= today && (
                              <Button
                                className="mt-1"
                                size="sm"
                                variant="outline"
                                onClick={() => setSwapping({ periodId: period.periodId, shift })}
                              >
                                {requestCopy.swap}
                              </Button>
                            )}
                          </li>
                        ))}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
            {removed.length > 0 && (
              <section aria-labelledby="my-removed-shifts" className="space-y-2">
                <h2 id="my-removed-shifts" className="text-sm font-semibold">
                  {t.removedTitle}
                </h2>
                <ul className="space-y-2">
                  {removed.map(({ shift }) => (
                    <li key={shift.id} className="rounded-md border border-dashed p-3 text-sm">
                      <span className="line-through">
                        {formatCivilDate(shift.date, locale)} {shift.startTime}–{shift.endTime}
                      </span>{" "}
                      · {shift.label}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {requests && view?.linked && (
              <OpenShiftsSection
                client={requests}
                claims={claims}
                from={from}
                to={to}
                locale={locale}
              />
            )}
            {view && (
              <footer className="space-y-1 text-xs text-muted-foreground">
                {view.periods.map((period) => (
                  <p key={period.periodId}>
                    {period.name}:{" "}
                    {fill(t.versionInfo, {
                      version: period.publishedVersion,
                      time: formatInstant(period.publishedAt, locale, period.timezone),
                    })}
                  </p>
                ))}
                <p>{fill(t.freshness, { time: formatInstant(view.evaluatedAt, locale) })}</p>
              </footer>
            )}
          </>
        )}

        {requests && swapping && (
          <SwapRequestDialog
            client={requests}
            periodId={swapping.periodId}
            shift={swapping.shift}
            locale={locale}
            onClose={() => setSwapping(undefined)}
          />
        )}
        {preferences && (
          <div className="space-y-1 rounded-md border p-3">
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0"
                checked={preferences.publicationNotifications}
                onChange={(event) => void toggleNotifications(event.target.checked)}
              />
              <span>{t.notifyLabel}</span>
            </label>
            {prefStatus && (
              <p role={prefStatus === "failed" ? "alert" : "status"} className="text-xs">
                {prefStatus === "failed" ? t.notifyFailed : t.notifySaved}
              </p>
            )}
          </div>
        )}
      </div>
    </PageLayout>
  );
}
