import type { OperationalRequest, ShiftRequestShift } from "@corely/contracts";
import type { RequestsCopy } from "./requests-copy";

type ShiftChange = NonNullable<OperationalRequest["shiftChange"]>;

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  );

function shiftText(shift: ShiftRequestShift, locale: string) {
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${shift.date}T00:00:00Z`));
  return `${day} · ${shift.startTime}–${shift.endTime} · ${shift.label}`;
}

/**
 * Read-only summary of an open-shift claim or swap (SHIFT-04): the published shifts and the
 * participants as Shifts describes them. It carries no reason or personnel detail.
 */
export function RequestShiftChange({
  context,
  kind,
  copy,
  locale,
}: {
  context: ShiftChange | null | undefined;
  kind: "SHIFT_CLAIM" | "SHIFT_SWAP";
  copy: RequestsCopy;
  locale: string;
}) {
  if (!context) {
    return null;
  }
  if (context.state === "unavailable") {
    return (
      <p role="status" className="text-sm text-muted-foreground sm:col-span-2">
        {copy.shiftUnavailable}
      </p>
    );
  }
  const rows: [string, string][] = [
    [copy.shiftRoster, `${context.periodName} · ${context.timezone}`],
    [copy.shiftRequested, context.shift ? shiftText(context.shift, locale) : copy.shiftMissing],
    [copy.shiftRequester, context.requesterName ?? "—"],
  ];
  if (kind === "SHIFT_SWAP") {
    rows.push([copy.shiftCounterpart, context.counterpartName ?? "—"]);
    rows.push([
      copy.shiftInReturn,
      context.counterpartShift
        ? shiftText(context.counterpartShift, locale)
        : copy.shiftNothingInReturn,
    ]);
  }
  const republished =
    context.currentVersion !== null && context.currentVersion !== context.requestedVersion;
  return (
    <div className="min-w-0 space-y-3 sm:col-span-2">
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-medium text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {fill(copy.shiftVersion, { version: context.requestedVersion })}
      </p>
      {republished && (
        <p role="status" className="rounded-md border border-dashed p-2 text-sm">
          {fill(copy.shiftRepublished, {
            current: context.currentVersion ?? "",
            requested: context.requestedVersion,
          })}
        </p>
      )}
    </div>
  );
}
