import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Label,
  Textarea,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import type { CrmMeeting, SaveCrmMeeting } from "@corely/contracts";
import { crmCalendarApi } from "@corely/web-shared/lib/crm-calendar-api";
import { useCrmSearchScope, useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError, useImportRequestKey } from "./crm-import-ui";
import { CrmRecordPicker } from "./crm-record-picker";
const localTime = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export function CrmCalendarEditor({
  meeting,
  date,
  close,
}: {
  meeting?: CrmMeeting;
  date: Date;
  close: () => void;
}) {
  const { t } = useTranslation(),
    { key } = useCrmSearchScope(),
    signal = useCrmScopeSignal(),
    client = useQueryClient(),
    requests = useImportRequestKey();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const initial = new Date(date);
  initial.setHours(9, 0, 0, 0);
  const [subject, setSubject] = useState(meeting?.subject || ""),
    [body, setBody] = useState(meeting?.body || "");
  const [location, setLocation] = useState(meeting?.location || ""),
    [attendees, setAttendees] = useState(meeting?.attendees.join(", ") || "");
  const [start, setStart] = useState(localTime(meeting?.startsAt || initial.toISOString()));
  const [end, setEnd] = useState(
    localTime(meeting?.endsAt || new Date(initial.getTime() + 3600000).toISOString())
  );
  const [target, setTarget] = useState<SaveCrmMeeting["target"] | undefined>(meeting?.target);
  const save = useMutation({
    mutationFn: () => {
      const fields = {
        subject,
        body,
        location,
        attendees: attendees.split(/[\s,;]+/).filter(Boolean),
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(end).toISOString(),
        timeZone: meeting?.timeZone || zone,
        target: target!,
        expectedVersion: meeting?.version || 0,
      };
      return crmCalendarApi.save(
        { ...fields, idempotencyKey: requests.get(JSON.stringify(fields)) },
        meeting?.id,
        signal()
      );
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: key("calendar") });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: key("calendar") });
      close();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) {
          close();
        }
      }}
    >
      <DialogContent
        closeLabel={t("common.close")}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{t(meeting ? "crm.calendar.edit" : "crm.calendar.newMeeting")}</DialogTitle>
          <DialogDescription>{t("crm.calendar.help")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="meeting-subject">{t("crm.calendar.subject")}</Label>
            <Input
              id="meeting-subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              required
              maxLength={300}
            />
          </div>
          <CrmRecordPicker value={target} onChange={setTarget} disabled={!!meeting} />
          <p className="text-sm text-muted-foreground">
            {t("crm.calendar.displayZone", { timeZone: zone })}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="meeting-start">{t("crm.calendar.start")}</Label>
              <Input
                className="min-w-0 [color-scheme:light] dark:[color-scheme:dark]"
                id="meeting-start"
                type="datetime-local"
                value={start}
                onChange={(event) => setStart(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="meeting-end">{t("crm.calendar.end")}</Label>
              <Input
                className="min-w-0 [color-scheme:light] dark:[color-scheme:dark]"
                id="meeting-end"
                type="datetime-local"
                value={end}
                onChange={(event) => setEnd(event.target.value)}
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="meeting-location">{t("crm.calendar.location")}</Label>
            <Input
              id="meeting-location"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              maxLength={500}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="meeting-attendees">{t("crm.calendar.attendees")}</Label>
            <Input
              id="meeting-attendees"
              type="email"
              multiple
              value={attendees}
              onChange={(event) => setAttendees(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("crm.calendar.attendeesHelp")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="meeting-body">{t("crm.calendar.body")}</Label>
            <Textarea
              id="meeting-body"
              rows={4}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              maxLength={8000}
            />
          </div>
          {save.isError && <ImportError error={save.error} />}
          <div className="flex flex-wrap gap-2">
            <Button variant="accent" type="submit" disabled={!target || save.isPending}>
              {t("crm.calendar.save")}
            </Button>
            <Button variant="outline" type="button" disabled={save.isPending} onClick={close}>
              {t("common.cancel")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
