import { useEffect, useId, useRef, useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@corely/ui";
import {
  MeetingLinkSchema,
  type BookingMeetingOutput,
  type SaveBookingMeetingInput,
} from "@corely/contracts";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";

type Props = {
  details: BookingMeetingOutput;
  editing: boolean;
  setEditing: (value: boolean) => void;
  initialMethod?: SaveBookingMeetingInput["provider"];
  busy: boolean;
  error?: string;
  onSave: (input: SaveBookingMeetingInput) => void;
  onConnectGoogle: () => void;
};

/** Host controls for an appointment, with persistence and provider consent supplied by its surface. */
export function AppointmentMeetingCard({
  details,
  editing,
  setEditing,
  initialMethod,
  busy,
  error,
  onSave,
  onConnectGoogle,
}: Props) {
  const copy = useUiCopy("ui.appointment-meeting");
  const fieldId = useId();
  const form = useRef<HTMLFormElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const previouslyEditing = useRef(false);
  const [picked, setPicked] = useState<SaveBookingMeetingInput["provider"] | null>(null);
  const [url, setUrl] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const method =
    details.google === "unavailable"
      ? "manual"
      : (picked ??
        initialMethod ??
        (details.googlePending ? "google_meet" : details.meeting?.provider) ??
        "manual");
  const needsGoogle = method === "google_meet" && details.google === "connect";

  useEffect(() => {
    if (editing) {
      form.current?.querySelector<HTMLInputElement>("input:checked, input[type=url]")?.focus();
    } else if (previouslyEditing.current) {
      setInvalid(false);
      setUrl(undefined);
      setPicked(null);
      editButton.current?.focus();
    }
    previouslyEditing.current = editing;
  }, [editing]);

  function close() {
    setEditing(false);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy("meeting")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {details.googlePending && (
          <p role="status" className="text-sm">
            {copy("google-pending")}
          </p>
        )}
        {details.scheduleNeedsUpdate && (
          <p role="status" className="text-sm">
            {copy("reschedule-pending")}
          </p>
        )}
        {editing && details.canEdit ? (
          <form
            ref={form}
            aria-busy={busy}
            className="max-w-lg space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (method === "google_meet") {
                if (needsGoogle) {
                  onConnectGoogle();
                } else {
                  onSave({ provider: method });
                }
                return;
              }
              const parsed = MeetingLinkSchema.safeParse(url ?? details.meeting?.joinUrl ?? "");
              if (!parsed.success) {
                setInvalid(true);
                form.current?.querySelector<HTMLInputElement>("input[type=url]")?.focus();
                return;
              }
              onSave({ provider: method, joinUrl: parsed.data });
            }}
          >
            {details.google !== "unavailable" && (
              <fieldset className="space-y-2" disabled={busy}>
                <legend className="mb-1 text-sm font-medium">{copy("method")}</legend>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={fieldId}
                    checked={method === "manual"}
                    onChange={() => {
                      setPicked("manual");
                      setInvalid(false);
                    }}
                  />
                  {copy("paste")}
                </label>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={fieldId}
                    checked={method === "google_meet"}
                    onChange={() => {
                      setPicked("google_meet");
                      setInvalid(false);
                    }}
                  />
                  {copy("create-google")}
                </label>
              </fieldset>
            )}
            {method === "manual" ? (
              <div className="space-y-2">
                <Label htmlFor={fieldId}>{copy("participant-link")}</Label>
                <Input
                  id={fieldId}
                  type="url"
                  inputMode="url"
                  required
                  maxLength={2048}
                  placeholder="https://…"
                  disabled={busy}
                  value={url ?? details.meeting?.joinUrl ?? ""}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? `${fieldId}-error` : undefined}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    setInvalid(false);
                  }}
                />
                {invalid && (
                  <p id={`${fieldId}-error`} role="alert" className="text-sm text-destructive">
                    {copy("invalid-link")}
                  </p>
                )}
              </div>
            ) : (
              details.googleEmail && (
                <p className="break-all text-sm text-muted-foreground">
                  {copy("google-account")} {details.googleEmail}
                </p>
              )
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>
                {copy(
                  busy
                    ? "working"
                    : method === "manual"
                      ? "save"
                      : needsGoogle
                        ? "connect"
                        : details.googlePending || details.scheduleNeedsUpdate
                          ? "check-google"
                          : "create-google"
                )}
              </Button>
              {method === "google_meet" && details.google === "connected" && error && (
                <Button type="button" variant="outline" disabled={busy} onClick={onConnectGoogle}>
                  {copy("reconnect")}
                </Button>
              )}
              <Button type="button" variant="outline" disabled={busy} onClick={close}>
                {copy("cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {details.meeting && (
              <Button asChild>
                <a href={details.meeting.joinUrl} target="_blank" rel="noreferrer noopener">
                  {copy("open")}
                </a>
              </Button>
            )}
            {details.canEdit && (
              <Button
                ref={editButton}
                type="button"
                variant={details.meeting ? "outline" : "default"}
                onClick={() => setEditing(true)}
              >
                {copy(details.meeting ? "change" : "set-up")}
              </Button>
            )}
            {!details.canEdit && !details.meeting && (
              <p className="text-sm text-muted-foreground">{copy("unavailable")}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
