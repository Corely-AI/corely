import { useEffect, useRef, useState } from "react";
import {
  OpenBukReplacementSchema,
  type OpenBukAppointment,
  type OpenBukReplacement,
} from "@corely/contracts";
import { Button } from "@corely/ui";
import { api } from "../../shared/api";
import { useLanguage } from "../../shared/i18n";
import { Field, time } from "../../shared/ui";
import { agendaCommand, agendaErrorStatus } from "./agenda-client";

type Props = {
  appointment: OpenBukAppointment;
  workspaceId: string;
  timezone: string;
  onClose: (changed?: boolean) => void;
  onConflict: () => void;
};

export function CoverageEditor({ appointment, workspaceId, timezone, onClose, onConflict }: Props) {
  const { t, locale } = useLanguage();
  const [options, setOptions] = useState<OpenBukReplacement[]>();
  const [member, setMember] = useState("");
  const [error, setError] = useState<"agendaConflict" | "requestFailed" | "staffAccess">();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mutation = useRef<{ member: string; key: string } | null>(null);
  const selected = options?.find((item) => item.replacement.resourceId === member);
  const refresh = useRef(onConflict);
  useEffect(() => {
    refresh.current = onConflict;
  }, [onConflict]);
  function failed(reason: unknown) {
    const status = agendaErrorStatus(reason);
    if (status === 409 || status === 404) {
      setError("agendaConflict");
      setOptions(undefined);
      refresh.current();
    } else if (status === 403 || status === 401) {
      setError("staffAccess");
      setOptions(undefined);
      refresh.current();
    } else {
      setError("requestFailed");
    }
  }

  useEffect(() => {
    let current = true;
    setError(undefined);
    setOptions(undefined);
    setMember("");
    void agendaCommand<unknown>(workspaceId, "agenda/coverage", {
      bookingId: appointment.id,
      version: appointment.version,
      absenceVersion: appointment.absenceVersion,
    })
      .then((response) => {
        if (current) {
          setOptions(OpenBukReplacementSchema.array().parse(response));
        }
      })
      .catch((reason) => {
        if (current) {
          failed(reason);
        }
      });
    return () => {
      current = false;
    };
  }, [appointment, workspaceId, attempt]);

  async function confirm() {
    if (!selected || busy) {
      return;
    }
    if (mutation.current?.member !== member) {
      mutation.current = { member, key: api.generateIdempotencyKey() };
    }
    setBusy(true);
    setError(undefined);
    try {
      await agendaCommand(workspaceId, "booking-changes/apply", selected, mutation.current.key);
      onClose(true);
    } catch (reason) {
      failed(reason);
    } finally {
      setBusy(false);
    }
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: timezone }).format(
    new Date(appointment.startAt)
  );
  return (
    <section className="agenda-editor coverage-editor" aria-labelledby="coverage-title">
      <h2 id="coverage-title" tabIndex={-1} ref={focusTitle}>
        {t("agendaCover")}
      </h2>
      <p>
        <strong>{appointment.customerName || appointment.reference}</strong> ·{" "}
        {appointment.serviceName}
      </p>
      <p>
        {date} · {time(appointment.startAt, timezone, locale)}–
        {time(appointment.endAt, timezone, locale)} · {timezone}
      </p>
      {error && (
        <p className="error" role="alert">
          {t(error)}
        </p>
      )}
      {!options && !error && <p role="status">{t("loading")}</p>}
      {options?.length === 0 && <p role="status">{t("agendaNoCover")}</p>}
      {options && options.length > 0 && (
        <>
          <Field label={t("agendaReplacement")}>
            <select
              value={member}
              disabled={busy}
              onChange={(event) => {
                setMember(event.target.value);
                setError(undefined);
              }}
            >
              <option value="">{t("chooseBookingStaff")}</option>
              {options.map(({ replacement }) => (
                <option key={replacement.resourceId} value={replacement.resourceId}>
                  {replacement.resourceName}
                </option>
              ))}
            </select>
          </Field>
          {selected && (
            <p className="coverage-preview" aria-live="polite">
              <strong>
                {selected.current.resourceName} → {selected.replacement.resourceName}
              </strong>{" "}
              · {t("agendaSameTime")}
            </p>
          )}
        </>
      )}
      <div className="actions">
        <Button
          className="button secondary"
          variant="outline"
          disabled={busy}
          onClick={() => onClose()}
        >
          {t("agendaBack")}
        </Button>
        {!options && error === "requestFailed" && (
          <Button className="button" onClick={() => setAttempt((n) => n + 1)}>
            {t("retry")}
          </Button>
        )}
        {options && options.length > 0 && (
          <Button className="button" disabled={!selected || busy} onClick={() => void confirm()}>
            {t(busy ? "confirming" : "agendaConfirmCover")}
          </Button>
        )}
      </div>
    </section>
  );
}

function focusTitle(element: HTMLHeadingElement | null) {
  element?.focus();
}
