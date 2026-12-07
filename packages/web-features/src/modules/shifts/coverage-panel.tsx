import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button } from "@corely/ui";
import type {
  CoverageRequirementInput,
  PlannedShift,
  RosterCoverage,
  RosterPeriodView,
  ShiftEligibility,
  ShiftsStaffOption,
} from "@corely/contracts";
import type { ShiftsClient } from "./shifts-client";
import type { ShiftsCoverageClient } from "./coverage-client";
import { AssignDialog } from "./assign-dialog";
import { ConflictList } from "./conflict-list";
import { CoverageRequirementsDialog } from "./coverage-requirements-dialog";
import { coverageCopy, fill, isStaleVersion } from "./coverage-copy";
import { EligibilityDialog } from "./eligibility-dialog";
import { formatCivilDate, formatInstant, shiftsCopy, statusOf } from "./shifts-copy";

type Open =
  | { kind: "assign"; shiftId: string }
  | { kind: "requirements" | "eligibility"; period: RosterPeriodView };

/**
 * Coverage gaps, conflicts and open shifts of the working draft, evaluated by the server with
 * deterministic rules whenever the draft version changes. Nothing is allocated automatically.
 */
export function CoveragePanel({
  client,
  coverageClient,
  period,
  staff,
  locale,
  onPeriodChange,
  onReload,
  onDenied,
}: {
  client: ShiftsClient;
  coverageClient: ShiftsCoverageClient;
  period: RosterPeriodView;
  staff: ShiftsStaffOption[];
  locale: string;
  onPeriodChange: (period: RosterPeriodView) => void;
  onReload: () => void;
  onDenied: () => void;
}) {
  const t = coverageCopy(locale);
  const [loadedCoverage, setCoverage] = useState<RosterCoverage>();
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState(false);
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const controller = new AbortController();
    setCoverage((current) =>
      current?.periodId === period.id && current.periodVersion === period.version
        ? current
        : undefined
    );
    setLoadError(false);
    setStale(false);
    coverageClient
      .coverage(period.id, controller.signal)
      .then((value) => !controller.signal.aborted && setCoverage(value))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if ([401, 403].includes(statusOf(error))) {
          onDenied();
          return;
        }
        setLoadError(true);
      });
    return () => controller.abort();
  }, [coverageClient, period.id, period.version, refresh, onDenied]);

  const names = useMemo(() => new Map(staff.map((option) => [option.id, option])), [staff]);
  const shifts = useMemo(
    () => new Map(period.shifts.map((shift) => [shift.id, shift])),
    [period.shifts]
  );
  const currentResponse = loadedCoverage?.periodId === period.id ? loadedCoverage : undefined;
  const coverage = currentResponse?.periodVersion === period.version ? currentResponse : undefined;
  const staleCoverage = currentResponse !== undefined && !coverage;
  const reload = () => {
    onReload();
    setRefresh((value) => value + 1);
  };
  const canManage = period.access.canManage && period.status !== "ARCHIVED";
  const openShifts = period.shifts.filter((shift) => !shift.staffId);

  async function saveSettings(path: string, body: object) {
    const signature = JSON.stringify([path, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setSettingsError("");
    try {
      const updated = await client.periodCommand(
        "PATCH",
        `/periods/${period.id}${path}`,
        body,
        key
      );
      keys.current.delete(signature);
      setOpen(null);
      setNotice(true);
      onPeriodChange(updated);
    } catch (error: unknown) {
      const status = statusOf(error);
      if (status === 401 || status === 403) {
        onDenied();
      } else if (isStaleVersion(error)) {
        // Never overwrite someone else's change: reload, re-check, then edit again.
        setOpen(null);
        setStale(true);
      } else {
        setSettingsError(status === 400 ? t.invalid : t.failed);
      }
    } finally {
      setBusy(false);
    }
  }

  const shiftLine = (shift: PlannedShift) =>
    `${formatCivilDate(shift.date, locale)} ${shift.startTime}–${shift.endTime}${
      shift.endTime <= shift.startTime ? ` (${t.nextDay})` : ""
    } · ${shift.label}`;
  const assigning = open?.kind === "assign" ? shifts.get(open.shiftId) : undefined;

  return (
    <section aria-labelledby="coverage-heading" className="space-y-4 rounded-md border p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h2 id="coverage-heading" className="text-lg font-semibold">
            {t.coverage}
          </h2>
          <p className="text-sm text-muted-foreground">{t.intro}</p>
          {coverage && (
            <p className="text-xs text-muted-foreground">
              {t.checkedAt} {formatInstant(coverage.evaluatedAt, locale, period.timezone)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setOpen({ kind: "requirements", period })}
              >
                {t.editRequirements}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setOpen({ kind: "eligibility", period })}
              >
                {t.editEligibility}
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => setRefresh((value) => value + 1)}>
            {t.recheck}
          </Button>
        </div>
      </div>

      {notice && (
        <p role="status" className="text-sm">
          {t.saved}
        </p>
      )}
      {(stale || staleCoverage) && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
        >
          <span>{staleCoverage ? shiftsCopy(locale).conflict : t.stale}</span>
          <Button size="sm" variant="outline" onClick={reload}>
            {t.reload}
          </Button>
        </div>
      )}
      {!coverage && !loadError && !staleCoverage && (
        <p role="status" className="text-sm text-muted-foreground">
          {t.loading}
        </p>
      )}
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t.error}</span>
          <Button size="sm" variant="outline" onClick={() => setRefresh((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      )}

      {coverage && (
        <>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                [t.required, coverage.totals.required],
                [t.staffed, coverage.totals.assigned],
                [t.gaps, coverage.totals.gap],
                [t.openShifts, coverage.totals.openShifts],
                [t.blockingShifts, coverage.totals.shiftsWithBlockingConflicts],
                [t.warningShifts, coverage.totals.shiftsWithWarnings],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-md bg-muted/50 p-2">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>

          {coverage.requirements.length === 0 ? (
            <div className="rounded-md border border-dashed p-3 text-sm">
              <p className="font-medium">{t.noRequirements}</p>
              <p className="text-muted-foreground">{t.noRequirementsHint}</p>
            </div>
          ) : (
            <ul aria-label={t.requirementsTitle} className="divide-y rounded-md border">
              {coverage.requirements.map((requirement) => (
                <li
                  key={requirement.requirementId}
                  className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="font-medium">
                    {formatCivilDate(requirement.date, locale)} {requirement.startTime}–
                    {requirement.endTime}
                    {requirement.endTime <= requirement.startTime && ` (${t.nextDay})`} ·{" "}
                    {requirement.label}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant={requirement.gap > 0 ? "danger" : "success"}>
                      {requirement.gap > 0
                        ? fill(t.gapCount, { count: requirement.gap })
                        : t.statusCovered}
                    </Badge>
                    <span>
                      {fill(t.staffedOf, {
                        assigned: requirement.assigned,
                        required: requirement.required,
                      })}
                    </span>
                    {requirement.open > 0 && (
                      <span className="text-muted-foreground">
                        {fill(t.openCount, { count: requirement.open })}
                      </span>
                    )}
                    {requirement.blocked > 0 && (
                      <span className="text-muted-foreground">
                        {fill(t.blockedCount, { count: requirement.blocked })}
                      </span>
                    )}
                    {requirement.surplus > 0 && (
                      <span className="text-muted-foreground">
                        {fill(t.surplusCount, { count: requirement.surplus })}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <section aria-labelledby="coverage-conflicts" className="space-y-2">
            <h3 id="coverage-conflicts" className="font-medium">
              {t.conflictsHeading}
            </h3>
            {coverage.shiftConflicts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.noConflicts}</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {coverage.shiftConflicts.map((entry) => {
                  const shift = shifts.get(entry.shiftId);
                  return (
                    <li key={entry.shiftId} className="space-y-2 p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-sm font-medium">
                          {shift ? shiftLine(shift) : entry.shiftId} ·{" "}
                          {names.get(entry.staffId)?.displayName ?? entry.staffId}
                        </p>
                        {canManage && shift && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => setOpen({ kind: "assign", shiftId: shift.id })}
                          >
                            {t.reassign}
                          </Button>
                        )}
                      </div>
                      <ConflictList
                        conflicts={entry.conflicts}
                        periodId={period.id}
                        timezone={period.timezone}
                        locale={locale}
                        t={t}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="coverage-open" className="space-y-2">
            <h3 id="coverage-open" className="font-medium">
              {t.openShiftsHeading}
            </h3>
            {openShifts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.noOpenShifts}</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {openShifts.map((shift) => (
                  <li
                    key={shift.id}
                    className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span>{shiftLine(shift)}</span>
                    {canManage && (
                      <Button
                        size="sm"
                        disabled={busy}
                        aria-label={`${t.assign}: ${shiftLine(shift)}`}
                        onClick={() => setOpen({ kind: "assign", shiftId: shift.id })}
                      >
                        {t.assign}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {assigning && (
        <AssignDialog
          client={client}
          coverageClient={coverageClient}
          period={period}
          shift={assigning}
          t={t}
          locale={locale}
          onSaved={(updated) => {
            setOpen(null);
            setNotice(true);
            onPeriodChange(updated);
          }}
          onReload={onReload}
          onDenied={onDenied}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "requirements" && (
        <CoverageRequirementsDialog
          period={open.period}
          t={t}
          locale={locale}
          busy={busy}
          error={settingsError}
          onSave={(requirements: CoverageRequirementInput[]) =>
            void saveSettings("/coverage-requirements", {
              version: open.period.version,
              requirements,
            })
          }
          onClose={() => {
            setOpen(null);
            setSettingsError("");
          }}
        />
      )}
      {open?.kind === "eligibility" && (
        <EligibilityDialog
          period={open.period}
          staff={staff}
          t={t}
          busy={busy}
          error={settingsError}
          onSave={(eligibility: ShiftEligibility[]) =>
            void saveSettings("/eligibility", { version: open.period.version, eligibility })
          }
          onClose={() => {
            setOpen(null);
            setSettingsError("");
          }}
        />
      )}
    </section>
  );
}
