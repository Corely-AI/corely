import { Badge } from "@corely/ui";
import type { ShiftConflict } from "@corely/contracts";
import { conflictText, formatRange, type CoverageCopy } from "./coverage-copy";

/**
 * Neutral explanation of deterministic conflicts. Absences show only that an approved absence
 * exists in People and when it overlaps — never its kind, reason or notes.
 */
export function ConflictList({
  conflicts,
  periodId,
  timezone,
  locale,
  t,
}: {
  conflicts: readonly ShiftConflict[];
  periodId: string;
  timezone: string;
  locale: string;
  t: CoverageCopy;
}) {
  if (conflicts.length === 0) {
    return null;
  }
  return (
    <ul className="space-y-1 text-sm">
      {conflicts.map((conflict) => (
        <li
          key={`${conflict.code}:${conflict.source.type}:${conflict.source.id}:${conflict.startsAt ?? ""}`}
          className="flex flex-wrap items-center gap-2"
        >
          <Badge variant={conflict.severity === "BLOCKING" ? "danger" : "warning"}>
            {conflict.severity === "BLOCKING" ? t.blocking : t.warning}
          </Badge>
          <span>
            {conflictText(t, conflict, periodId)}
            {conflict.startsAt && conflict.endsAt && (
              <span className="text-muted-foreground">
                {" "}
                ({formatRange(conflict.startsAt, conflict.endsAt, locale, timezone)})
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
