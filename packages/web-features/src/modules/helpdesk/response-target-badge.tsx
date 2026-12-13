import { Badge } from "@corely/ui";
import type { SupportResponseTarget } from "@corely/contracts";
import { fill, formatInstant, type HelpdeskCopy } from "./helpdesk-copy";

/** Response-target state with its due time in the viewer's local timezone. */
export function ResponseTargetBadge({
  t,
  locale,
  target,
}: {
  t: HelpdeskCopy;
  locale: string;
  target: SupportResponseTarget | null;
}) {
  if (!target) {
    return <span className="text-muted-foreground">{t.noTarget}</span>;
  }
  const late = target.state === "OVERDUE" || target.state === "MISSED";
  return (
    <span className="flex flex-col items-start gap-1">
      <Badge variant={late ? "destructive" : target.state === "MET" ? "secondary" : "outline"}>
        {t.target[target.state]}
      </Badge>
      <span className="text-xs text-muted-foreground">
        {target.respondedAt ? (
          <time dateTime={target.respondedAt}>
            {fill(t.respondedAt, { time: formatInstant(target.respondedAt, locale, true) })}
          </time>
        ) : (
          <time dateTime={target.dueAt}>
            {fill(t.dueAt, { time: formatInstant(target.dueAt, locale, true) })}
          </time>
        )}
      </span>
    </span>
  );
}
