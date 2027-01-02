import { useState, type FormEvent } from "react";
import { Button, Input, Label } from "@corely/ui";
import {
  TEAM_MEETINGS_LIMITS,
  type CreateTeamMeeting,
  type TeamMeetingDetail,
  type TeamMeetingPerson,
  type TeamMeetingStaffOptions,
} from "@corely/contracts";
import {
  fromLocalInput,
  toLocalInput,
  type TeamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";

export interface MeetingFormValues {
  title: string;
  /** `datetime-local` value in the browser's timezone. */
  startsAt: string;
  durationMinutes: string;
  organizerStaffId: string;
  /** Everyone who attends besides the organizer. */
  participantStaffIds: string[];
}

export function meetingFormValues(
  meeting?: TeamMeetingDetail,
  organizerStaffId = ""
): MeetingFormValues {
  const organizer = meeting?.organizer.staffId ?? organizerStaffId;
  return {
    title: meeting?.title ?? "",
    startsAt: meeting ? toLocalInput(meeting.startsAt) : "",
    durationMinutes: meeting?.durationMinutes ? String(meeting.durationMinutes) : "",
    organizerStaffId: organizer,
    participantStaffIds: (meeting?.participants ?? [])
      .map((person) => person.staffId)
      .filter((staffId) => staffId !== organizer),
  };
}

/** `null` when the values cannot be a valid meeting. The organizer is listed first. */
export function meetingFields(values: MeetingFormValues): CreateTeamMeeting | null {
  const title = values.title.trim();
  const startsAt = fromLocalInput(values.startsAt);
  const duration = values.durationMinutes.trim();
  const minutes = duration ? Number(duration) : null;
  const participants = [
    values.organizerStaffId,
    ...values.participantStaffIds.filter((staffId) => staffId !== values.organizerStaffId),
  ];
  if (
    !title ||
    title.length > TEAM_MEETINGS_LIMITS.titleMax ||
    !startsAt ||
    !values.organizerStaffId ||
    (minutes !== null && (!Number.isInteger(minutes) || minutes < 5 || minutes > 480)) ||
    participants.length > TEAM_MEETINGS_LIMITS.participantsPerMeeting
  ) {
    return null;
  }
  return {
    title,
    startsAt,
    durationMinutes: minutes,
    organizerStaffId: values.organizerStaffId,
    participantStaffIds: participants,
  };
}

/** After a stale-version reload: keep what the user edited, take the rest from the new record. */
export function rebaseMeetingValues(
  baseline: TeamMeetingDetail,
  values: MeetingFormValues,
  latest: TeamMeetingDetail
): MeetingFormValues {
  const previous = meetingFormValues(baseline);
  const edited = (Object.keys(values) as (keyof MeetingFormValues)[]).filter(
    (field) => JSON.stringify(values[field]) !== JSON.stringify(previous[field])
  );
  return {
    ...meetingFormValues(latest),
    ...Object.fromEntries(edited.map((field) => [field, values[field]])),
  };
}

/** Errors about the entered values disappear once the values change. */
export function afterMeetingFieldEdit(
  error: TeamMeetingsErrorKind | ""
): TeamMeetingsErrorKind | "" {
  return error === "conflict" || error === "notAllowed" ? error : "";
}

/** Active staff, plus people who already attend but can no longer be chosen anew. */
export function meetingPeople(
  staff: TeamMeetingStaffOptions["items"],
  meeting?: TeamMeetingDetail
): TeamMeetingPerson[] {
  const active = staff.map(({ id, displayName }) => ({
    staffId: id,
    displayName,
    archived: false,
  }));
  const known = new Set(active.map((person) => person.staffId));
  const attending = meeting ? [meeting.organizer, ...meeting.participants] : [];
  return [
    ...active,
    ...attending.filter(
      (person, index) =>
        !known.has(person.staffId) &&
        attending.findIndex((other) => other.staffId === person.staffId) === index
    ),
  ];
}

export const personName = (t: TeamMeetingsCopy, person: Pick<TeamMeetingPerson, "displayName">) =>
  person.displayName || t.unknownPerson;

const selectClass = "h-10 w-full rounded-md border bg-background px-3";

export function MeetingForm({
  t,
  values,
  onChange,
  people,
  canChooseOrganizer,
  currentOrganizerId,
  busy,
  error,
  submitLabel,
  onSubmit,
  onCancel,
  onReload,
}: {
  t: TeamMeetingsCopy;
  values: MeetingFormValues;
  onChange: (values: MeetingFormValues) => void;
  /** Who can be chosen; `undefined` while the staff list is loading. */
  people: TeamMeetingPerson[] | undefined;
  /** Only meeting managers may name another organizer. */
  canChooseOrganizer: boolean;
  /** Who organizes the meeting being edited; they keep attending when someone else takes over. */
  currentOrganizerId?: string;
  busy: boolean;
  error: TeamMeetingsErrorKind | "";
  submitLabel: string;
  onSubmit: (fields: CreateTeamMeeting) => void;
  onCancel: () => void;
  /** Offered after a stale-version conflict; entered values are kept. */
  onReload?: () => void;
}) {
  const [invalid, setInvalid] = useState(false);
  const change = (patch: Partial<MeetingFormValues>) => {
    setInvalid(false);
    onChange({ ...values, ...patch });
  };
  function changeOrganizer(organizerStaffId: string) {
    let participantStaffIds = values.participantStaffIds;
    if (currentOrganizerId && organizerStaffId !== values.organizerStaffId) {
      const others = participantStaffIds.filter((id) => id !== currentOrganizerId);
      if (organizerStaffId === currentOrganizerId) {
        participantStaffIds = others;
      } else if (values.organizerStaffId === currentOrganizerId) {
        // Otherwise handing the meeting over would take them off it without a word.
        participantStaffIds = [...others, currentOrganizerId];
      }
    }
    change({ organizerStaffId, participantStaffIds });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const fields = meetingFields(values);
    setInvalid(!fields);
    if (fields) {
      onSubmit(fields);
    }
  }
  const organizer = people?.find((person) => person.staffId === values.organizerStaffId);
  const others = (people ?? []).filter((person) => person.staffId !== values.organizerStaffId);
  const message = invalid ? t.invalidForm : error ? t[error] : "";
  return (
    <form
      aria-label={submitLabel}
      className="grid max-w-3xl gap-4 rounded-lg border p-4 sm:grid-cols-2"
      onSubmit={submit}
      noValidate
    >
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="meeting-title">{t.meetingTitle}</Label>
        <Input
          id="meeting-title"
          maxLength={TEAM_MEETINGS_LIMITS.titleMax}
          value={values.title}
          onChange={(event) => change({ title: event.target.value })}
        />
      </div>
      <div className="grid content-start gap-1">
        <Label htmlFor="meeting-starts-at">{t.startsAt}</Label>
        <Input
          id="meeting-starts-at"
          type="datetime-local"
          aria-describedby="meeting-starts-at-hint"
          value={values.startsAt}
          onChange={(event) => change({ startsAt: event.target.value })}
        />
        <p id="meeting-starts-at-hint" className="text-xs text-muted-foreground">
          {t.startsAtHint}
        </p>
      </div>
      <div className="grid content-start gap-1">
        <Label htmlFor="meeting-duration">{t.duration}</Label>
        <Input
          id="meeting-duration"
          type="number"
          inputMode="numeric"
          min={5}
          max={480}
          step={5}
          value={values.durationMinutes}
          onChange={(event) => change({ durationMinutes: event.target.value })}
        />
      </div>
      <div className="grid gap-1 sm:col-span-2">
        {canChooseOrganizer ? (
          <>
            <Label htmlFor="meeting-organizer">{t.organizer}</Label>
            <select
              id="meeting-organizer"
              className={selectClass}
              value={values.organizerStaffId}
              disabled={!people}
              onChange={(event) => changeOrganizer(event.target.value)}
            >
              <option value="">{t.chooseOrganizer}</option>
              {(people ?? []).map((person) => (
                <option
                  key={person.staffId}
                  value={person.staffId}
                  disabled={person.archived && person.staffId !== values.organizerStaffId}
                >
                  {personName(t, person)}
                  {person.archived ? ` (${t.archived})` : ""}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <span id="meeting-organizer-fixed" className="text-sm font-medium">
              {t.organizer}
            </span>
            <p aria-labelledby="meeting-organizer-fixed">
              {organizer ? personName(t, organizer) : t.you}
            </p>
            <p className="text-xs text-muted-foreground">{t.organizerFixedHint}</p>
          </>
        )}
      </div>
      <fieldset className="grid gap-2 sm:col-span-2">
        <legend className="text-sm font-medium">{t.participants}</legend>
        <p className="text-xs text-muted-foreground">{t.participantsHint}</p>
        {!people ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t.loadingStaff}
          </p>
        ) : others.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noOtherStaff}</p>
        ) : (
          <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
            {others.map((person) => {
              const checked = values.participantStaffIds.includes(person.staffId);
              return (
                <li key={person.staffId} className="min-w-0">
                  <label className="flex min-h-9 items-center gap-2 break-words">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={checked}
                      // Someone archived can stay, but cannot be added again.
                      disabled={person.archived && !checked}
                      onChange={(event) =>
                        change({
                          participantStaffIds: event.target.checked
                            ? [...values.participantStaffIds, person.staffId]
                            : values.participantStaffIds.filter((id) => id !== person.staffId),
                        })
                      }
                    />
                    <span className="min-w-0">
                      {personName(t, person)}
                      {person.archived ? ` (${t.archived})` : ""}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
      {message && (
        <div role="alert" className="space-y-2 text-sm text-destructive sm:col-span-2">
          <p>{message}</p>
          {!invalid && (error === "conflict" || error === "notAllowed") && onReload && (
            <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
