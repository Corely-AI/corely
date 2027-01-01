import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { normalizeError } from "@corely/api-client";
import type { CoachingProgrammeDto } from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@corely/ui";
import { coachingApi } from "@/lib/coaching-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { coachingKeys } from "../queries";

/** The value a datetime-local input shows for an instant in the browser's time zone. */
export function toLocalInput(instant: string) {
  const date = new Date(instant);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function ProgrammeCard({
  engagementId,
  programme,
}: {
  engagementId: string;
  programme: CoachingProgrammeDto;
}) {
  const { t } = useTranslation();
  const permissions = useEffectivePermissions();
  const canSchedule = hasPermission(permissions.data?.permissions, "coaching.sessions.manage");
  const { sessionCount, completedCount, intervalWeeks, timezone, toSchedule } = programme;
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>{t("coaching.programme.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>
          {t("coaching.programme.progress", { completed: completedCount, total: sessionCount })}
        </p>
        <p className="text-muted-foreground">
          {t("coaching.programme.rhythm", { weeks: intervalWeeks, timezone })}
        </p>
        {toSchedule.length > 0 && (
          <section className="space-y-3" aria-label={t("coaching.programme.toSchedule")}>
            <h3 className="font-medium">{t("coaching.programme.toSchedule")}</h3>
            <p className="text-muted-foreground">{t("coaching.programme.toScheduleHelp")}</p>
            <ul className="divide-y rounded-md border">
              {toSchedule.map((session) => (
                <li key={session.sequenceNo} className="p-3">
                  {canSchedule ? (
                    <ScheduleSession engagementId={engagementId} {...session} />
                  ) : (
                    t("coaching.programme.session", { number: session.sequenceNo })
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  );
}

function ScheduleSession({
  engagementId,
  sequenceNo,
  suggestedStartAt,
}: CoachingProgrammeDto["toSchedule"][number] & { engagementId: string }) {
  const { t } = useTranslation();
  const id = useId();
  const queries = useQueryClient();
  const [startAt, setStartAt] = useState(() => toLocalInput(suggestedStartAt));
  const schedule = useMutation({
    mutationFn: () =>
      coachingApi.scheduleProgrammeSession(engagementId, {
        sequenceNo,
        startAt: new Date(startAt).toISOString(),
      }),
    onSuccess: () => toast.success(t("coaching.programme.scheduled", { number: sequenceNo })),
    // A refused request can mean that the session was already scheduled elsewhere.
    onSettled: () => queries.invalidateQueries({ queryKey: coachingKeys.detail(engagementId) }),
  });
  const unavailable = schedule.isError && normalizeError(schedule.error).status === 409;
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        schedule.mutate();
      }}
    >
      <div className="min-w-56 flex-1 space-y-2">
        <Label htmlFor={id}>{t("coaching.programme.sessionStart", { number: sequenceNo })}</Label>
        <Input
          id={id}
          type="datetime-local"
          required
          value={startAt}
          onChange={(event) => setStartAt(event.target.value)}
        />
      </div>
      <Button type="submit" variant="outline" disabled={schedule.isPending}>
        {t("coaching.programme.schedule")}
      </Button>
      {schedule.isError && (
        <p role="alert" className="w-full text-destructive">
          {t(unavailable ? "coaching.programme.slotTaken" : "coaching.programme.scheduleError")}
        </p>
      )}
    </form>
  );
}
