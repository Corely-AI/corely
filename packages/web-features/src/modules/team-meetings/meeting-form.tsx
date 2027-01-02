import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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

/**
 * `null` when the values cannot be a valid meeting. The organizer is listed first.
 * `currentStartsAt` is the stored start of the meeting being edited.
 */
export function meetingFields(
  values: MeetingFormValues,
  currentStartsAt?: string
): CreateTeamMeeting | null {
  const title = values.title.trim();
  // The field has no seconds or offset: read back, an unchanged time could name another instant,
  // such as the other of the two hours when clocks go back.
  const startsAt =
    currentStartsAt && values.startsAt === toLocalInput(currentStartsAt)
      ? currentStartsAt
      : fromLocalInput(values.startsAt);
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
  const current = meetingFormValues(latest);
  const keep = <K extends "title" | "startsAt" | "durationMinutes" | "organizerStaffId">(
    field: K
  ) => (values[field] === previous[field] ? current[field] : values[field]);
  const organizerStaffId = keep("organizerStaffId");
  // Everyone who attends, organizers included, so that a change of organizer on either side
  // neither drops nor adds anyone.
  const before = [previous.organizerStaffId, ...previous.participantStaffIds];
  const entered = [values.organizerStaffId, ...values.participantStaffIds];
  const now = [current.organizerStaffId, ...current.participantStaffIds];
  const attending = [
    ...now.filter((id) => entered.includes(id) || !before.includes(id)),
    ...entered.filter((id) => !before.includes(id) && !now.includes(id)),
  ];
  return {
    title: keep("title"),
    startsAt: keep("startsAt"),
    durationMinutes: keep("durationMinutes"),
    organizerStaffId,
    // Like an edit without a reload, the list keeps a chosen organizer who would attend anyway, so
    // that undoing the choice brings them back; someone only tried as organizer is left out.
    participantStaffIds: attending.filter(
      (id) =>
        id !== organizerStaffId ||
        (id !== current.organizerStaffId &&
          (values.participantStaffIds.includes(id) || (!before.includes(id) && now.includes(id))))
    ),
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

/**
 * Holds the fields of a form while it is being saved, so nothing typed meanwhile is lost when the
 * form closes. Disabling a field takes the keyboard out of it, so it is put back afterwards.
 */
export function FormFields({ saving, children }: { saving: boolean; children: ReactNode }) {
  const fields = useRef<HTMLFieldSetElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (saving) {
      focused.current =
        active instanceof HTMLElement && fields.current?.contains(active) ? active : null;
    } else {
      // Only when nothing else took the keyboard: it is on the page or on a dialog around the form.
      if (!active || active === focused.current || active.contains(fields.current)) {
        focused.current?.focus();
      }
      focused.current = null;
    }
  }, [saving]);
  return (
    <fieldset ref={fields} className="contents" disabled={saving}>
      {children}
    </fieldset>
  );
}

const selectClass = "h-10 w-full rounded-md border bg-background px-3";

export function MeetingForm({
  t,
  values,
  onChange,
  people,
  canChooseOrganizer,
  currentOrganizerId,
  currentStartsAt,
  onRetryStaff,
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
  /** The stored start of the meeting being edited, sent back as it is while the time is unchanged. */
  currentStartsAt?: string;
  /** Set when the staff list could not be loaded, so that `people` only has current attendees. */
  onRetryStaff?: () => void;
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
    const fields = meetingFields(values, currentStartsAt);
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
      <FormFields saving={busy}>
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
          ) : others.length === 0 && !onRetryStaff ? (
            <p className="text-sm text-muted-foreground">{t.noOtherStaff}</p>
          ) : (
            others.length > 0 && (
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
            )
          )}
          {onRetryStaff && (
            <div role="alert" className="space-y-2 text-sm">
              <p>{t.staffFailed}</p>
              <Button type="button" variant="outline" disabled={busy} onClick={onRetryStaff}>
                {t.retry}
              </Button>
            </div>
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
      </FormFields>
    </form>
  );
}
