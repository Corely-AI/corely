import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { enUS, de, vi } from "date-fns/locale";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import {
  Button,
  Calendar,
  Card,
  CardContent,
  Badge,
  EmptyState,
  LoadingSkeleton,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import type { CrmMeeting } from "@corely/contracts";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { crmCalendarApi } from "@corely/web-shared/lib/crm-calendar-api";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { useCrmSearchScope, useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError, ImportSelect, useImportRequestKey } from "../components/crm-import-ui";
import { CrmCalendarEditor } from "../components/crm-calendar-editor";
type Mode = "day" | "week" | "month" | "agenda";
export default function CrmCalendarPage() {
  const { key, permissions } = useCrmSearchScope(),
    { t } = useTranslation();
  if (permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="calendar" label={t("common.loading")} />;
  }
  if (permissions.isError) {
    return <ImportError error={permissions.error} retry={() => void permissions.refetch()} />;
  }
  if (!hasPermission(permissions.data?.permissions, "crm.calendar.read")) {
    return (
      <p role="alert" className="p-6">
        {t("crm.calendar.denied")}
      </p>
    );
  }
  return <CalendarContent key={JSON.stringify(key())} />;
}
function CalendarContent() {
  const { key, permissions } = useCrmSearchScope(),
    signal = useCrmScopeSignal(),
    requests = useImportRequestKey();
  const { t, i18n } = useTranslation();
  const [anchor, setAnchor] = useState(() => new Date()),
    [mode, setMode] = useState<Mode>("month");
  const [editor, setEditor] = useState<{ meeting?: CrmMeeting }>(),
    [transition, setTransition] = useState<{
      meeting: CrmMeeting;
      status: "COMPLETED" | "CANCELED";
    }>();
  const manage = ["crm.calendar.manage", "crm.activities.manage"].every((grant) =>
    hasPermission(permissions.data?.permissions, grant)
  );
  const from = new Date(anchor);
  from.setHours(0, 0, 0, 0);
  if (mode === "month" || mode === "agenda") {
    from.setDate(1);
  }
  if (mode === "week") {
    from.setDate(from.getDate() - ((from.getDay() + 6) % 7));
  }
  const to = new Date(from);
  if (mode === "month" || mode === "agenda") {
    to.setMonth(to.getMonth() + 1);
  } else {
    to.setDate(to.getDate() + (mode === "week" ? 7 : 1));
  }
  const query = useQuery({
    queryKey: key("calendar", from.toISOString(), to.toISOString()),
    queryFn: ({ signal }) => crmCalendarApi.list(from.toISOString(), to.toISOString(), signal),
    meta: { persist: false },
  });
  const close = useMutation({
    mutationFn: () =>
      crmCalendarApi.transition(
        transition!.meeting.id,
        transition!.status,
        transition!.meeting.version,
        requests.get(
          JSON.stringify([transition!.meeting.id, transition!.status, transition!.meeting.version])
        ),
        signal()
      ),
    onSuccess: async () => {
      await query.refetch();
      setTransition(undefined);
      requests.clear();
    },
  });
  const move = (direction: -1 | 1) => {
    const next = new Date(anchor);
    if (mode === "month" || mode === "agenda") {
      next.setDate(1);
      next.setMonth(next.getMonth() + direction);
    } else {
      next.setDate(next.getDate() + direction * (mode === "week" ? 7 : 1));
    }
    setAnchor(next);
  };
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" });
  const timeFormat = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <CrudListPageLayout
      title={t("crm.calendar.title")}
      subtitle={t("crm.calendar.help")}
      primaryAction={
        manage ? (
          <Button variant="accent" onClick={() => setEditor({})}>
            {t("crm.calendar.newMeeting")}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-end gap-3">
          <ImportSelect
            id="calendar-mode"
            label={t("crm.calendar.title")}
            value={mode}
            onChange={(value) => setMode(value as Mode)}
            options={["day", "week", "month", "agenda"].map((value) => ({
              value,
              label: t("crm.calendar." + value),
            }))}
          />
          <Button
            size="icon"
            className="size-11"
            variant="outline"
            aria-label={t("crm.calendar.previous")}
            onClick={() => move(-1)}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <p className="min-w-0 flex-1 text-sm font-medium" aria-live="polite">
            {dateFormat.format(from)}
            {mode !== "day" && " – " + dateFormat.format(new Date(to.getTime() - 1))}
          </p>
          <Button
            size="icon"
            className="size-11"
            variant="outline"
            aria-label={t("crm.calendar.next")}
            onClick={() => move(1)}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("crm.calendar.displayZone", {
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })}
        </p>
        <div className="grid min-w-0 gap-6 lg:grid-cols-[auto_1fr]">
          <div className="max-w-full overflow-x-auto">
            <Calendar
              className="rounded-lg border bg-card"
              mode="single"
              selected={anchor}
              month={anchor}
              onMonthChange={setAnchor}
              onSelect={(date) => {
                if (date) {
                  setAnchor(date);
                }
              }}
              locale={
                i18n.language.startsWith("de") ? de : i18n.language.startsWith("vi") ? vi : enUS
              }
              weekStartsOn={1}
            />
          </div>
          <div className="min-w-0 space-y-4">
            {query.isPending ? (
              <LoadingSkeleton variant="calendar" label={t("common.loading")} />
            ) : query.isError ? (
              <ImportError error={query.error} retry={() => void query.refetch()} />
            ) : !query.data?.items.length ? (
              <EmptyState
                icon={CalendarDays}
                title={t("crm.calendar.empty")}
                description={t("crm.calendar.emptyHelp")}
              />
            ) : (
              query.data.items.map((meeting) => (
                <Card key={meeting.id}>
                  <CardContent className="space-y-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="min-w-0 break-words font-semibold">{meeting.subject}</h2>
                      <Badge variant={meeting.status === "OPEN" ? "accent" : "muted"}>
                        {t("crm.calendar.status." + meeting.status)}
                      </Badge>
                    </div>
                    <p className="text-sm">
                      {timeFormat.format(new Date(meeting.startsAt))} –{" "}
                      {timeFormat.format(new Date(meeting.endsAt))}
                    </p>
                    {meeting.location && (
                      <p className="break-words text-sm text-muted-foreground">
                        {meeting.location}
                      </p>
                    )}
                    {meeting.body && (
                      <p className="whitespace-pre-wrap break-words text-sm">{meeting.body}</p>
                    )}
                    {meeting.attendees.length > 0 && (
                      <p className="break-all text-xs text-muted-foreground">
                        {meeting.attendees.join(", ")}
                      </p>
                    )}
                    {manage && meeting.status === "OPEN" && (
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => setEditor({ meeting })}>
                          {t("crm.calendar.edit")}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => {
                            close.reset();
                            setTransition({ meeting, status: "COMPLETED" });
                          }}
                        >
                          {t("crm.calendar.complete")}
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            close.reset();
                            setTransition({ meeting, status: "CANCELED" });
                          }}
                        >
                          {t("crm.calendar.cancel")}
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
            {query.data?.hasMore && (
              <p className="text-sm text-muted-foreground">{t("crm.calendar.limit")}</p>
            )}
          </div>
        </div>
      </div>
      {editor && (
        <CrmCalendarEditor
          meeting={editor.meeting}
          date={anchor}
          close={() => setEditor(undefined)}
        />
      )}
      <Dialog
        open={!!transition}
        onOpenChange={(open) => {
          if (!open && !close.isPending) {
            setTransition(undefined);
          }
        }}
      >
        <DialogContent closeLabel={t("common.close")}>
          <DialogHeader>
            <DialogTitle>
              {t(
                transition?.status === "COMPLETED" ? "crm.calendar.complete" : "crm.calendar.cancel"
              )}
            </DialogTitle>
            <DialogDescription>{t("crm.calendar.closeWarning")}</DialogDescription>
          </DialogHeader>
          {close.isError && <ImportError error={close.error} />}
          <div className="flex flex-wrap gap-2">
            <Button variant="accent" disabled={close.isPending} onClick={() => close.mutate()}>
              {t("common.confirm")}
            </Button>
            <Button
              variant="outline"
              disabled={close.isPending}
              onClick={() => setTransition(undefined)}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </CrudListPageLayout>
  );
}
