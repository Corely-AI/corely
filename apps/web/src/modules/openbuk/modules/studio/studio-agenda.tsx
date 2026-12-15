import { Plus } from "lucide-react";
import { Button, Input } from "@corely/ui";
import { useState, useRef, useLayoutEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { OpenBukAgendaQuery, OpenBukAppointment, OpenBukStudio } from "@corely/contracts";
import { useLanguage } from "../../shared/i18n";
import { Field, Loading, localDay, time } from "../../shared/ui";
import { offsetAgendaDay, useAgenda } from "./agenda-client";
import { AgendaEditor, type AgendaAction } from "./agenda-editor";
import "../../styles/agenda.css";

export function StudioAgenda({
  workspaceId,
  studio,
  showWeek,
  publicBooking,
  reviewsEnabled = false,
}: {
  workspaceId: string;
  studio: OpenBukStudio;
  showWeek: boolean;
  publicBooking: ReactNode;
  reviewsEnabled?: boolean;
}) {
  const { t, locale } = useLanguage();
  const confirmationLabel =
    locale === "de"
      ? "Buchungsbestätigung entwerfen"
      : locale === "vi"
        ? "Soạn xác nhận đặt lịch"
        : "Draft booking confirmation";
  const reviewLabel =
    locale === "de"
      ? "Betriebsplan prüfen"
      : locale === "vi"
        ? "Xem kế hoạch vận hành"
        : "Review a plan";
  const [query, setQuery] = useState<OpenBukAgendaQuery>(() => ({
    day: localDay(studio.timezone),
    span: showWeek ? "week" : "day",
  }));
  const [action, setAction] = useState<AgendaAction | null>(null);
  const [saved, setSaved] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const coverButtons = useRef(new Map<string, HTMLButtonElement>());
  const restoreCover = useRef<string | null>(null);
  const toolbar = useRef<HTMLButtonElement | null>(null);
  const { phase, data, dataMatchesQuery, refresh } = useAgenda(workspaceId, query);
  const selection = data?.selection;
  const service = data?.services.find((item) => item.serviceId === selection?.serviceId);
  const staff = service?.staff.find((item) => item.staffId === selection?.staffId);
  const ready = phase === "ready";
  const visibleDays = dataMatchesQuery ? (data?.days ?? []) : [];
  const labelDay = (day: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "full",
      timeZone: "UTC",
    }).format(new Date(`${day}T12:00:00Z`));

  function open(next: AgendaAction, button: HTMLButtonElement) {
    opener.current = button;
    setSaved(false);
    setAction(next);
  }

  function close(changed = false) {
    restoreCover.current = !changed && action?.kind === "cover" ? action.appointment.id : null;
    setAction(null);
    if (changed) {
      setSaved(true);
      refresh();
    }
  }

  useLayoutEffect(() => {
    if (action || !opener.current) {
      return;
    }
    const origin = restoreCover.current
      ? coverButtons.current.get(restoreCover.current)
      : opener.current;
    const target = origin?.isConnected && !origin.disabled ? origin : toolbar.current;
    opener.current = null;
    target?.focus();
  }, [action]);

  function card(appointment: OpenBukAppointment) {
    const cancellable =
      ["DRAFT", "CONFIRMED", "HOLD"].includes(appointment.status) && appointment.version;
    const movable =
      appointment.status === "CONFIRMED" &&
      appointment.serviceId &&
      appointment.staffId &&
      data?.services.some(
        (item) =>
          item.serviceId === appointment.serviceId &&
          item.staff.some((member) => member.staffId === appointment.staffId)
      ) &&
      Date.parse(appointment.startAt) > Date.now();
    return (
      <article
        key={appointment.id}
        className="appointment agenda-appointment"
        data-review={appointment.absenceVersion ? "pending" : undefined}
      >
        <div className="appointment-time">
          <strong>{time(appointment.startAt, data?.timezone ?? studio.timezone, locale)}</strong>
          <small>{time(appointment.endAt, data?.timezone ?? studio.timezone, locale)}</small>
        </div>
        <div className="appointment-person">
          {appointment.absenceVersion && (
            <strong className="agenda-conflict">{t("agendaUnavailable")}</strong>
          )}
          <h3>{appointment.customerName || appointment.reference}</h3>
          <p>{[appointment.serviceName, appointment.staffName].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="badge">
          {appointment.status === "CANCELLED"
            ? t("cancelled")
            : appointment.status === "NO_SHOW"
              ? t("noShow")
              : appointment.status === "COMPLETED"
                ? t("completed")
                : appointment.status === "CONFIRMED"
                  ? t("confirmed")
                  : appointment.status}
        </span>
        {ready && !action && (cancellable || movable) && (
          <div className="actions agenda-row-actions">
            {appointment.absenceVersion && (
              <Button
                variant="accent"
                size="sm"
                className="button small"
                ref={(button) => {
                  if (button) {
                    coverButtons.current.set(appointment.id, button);
                  } else {
                    coverButtons.current.delete(appointment.id);
                  }
                }}
                onClick={(e) => open({ kind: "cover", appointment }, e.currentTarget)}
              >
                {t("agendaCover")}
              </Button>
            )}
            {movable && (
              <Button
                variant="outline"
                size="sm"
                className="button secondary small"
                onClick={(e) => open({ kind: "move", appointment }, e.currentTarget)}
              >
                {t("agendaMove")}
              </Button>
            )}
            {movable && !appointment.absenceVersion && reviewsEnabled && (
              <Link
                className="button secondary small"
                to={
                  "/openbuk/app/reviews/new?" +
                  new URLSearchParams({ booking: appointment.id, workspaceId })
                }
              >
                {reviewLabel}
              </Link>
            )}
            {movable && !appointment.absenceVersion && reviewsEnabled && (
              <Link
                className="button secondary small"
                to={
                  "/openbuk/app/reviews/new?" +
                  new URLSearchParams({ confirmation: appointment.id, workspaceId })
                }
              >
                {confirmationLabel}
              </Link>
            )}
            {cancellable && (
              <Button
                variant="outline"
                size="sm"
                className="button secondary small"
                onClick={(e) => open({ kind: "cancel", appointment }, e.currentTarget)}
              >
                {t("agendaCancel")}
              </Button>
            )}
          </div>
        )}
      </article>
    );
  }

  const step = query.span === "week" ? 7 : 1;
  return (
    <section className="studio-agenda" aria-labelledby="studio-agenda-heading">
      <div className="page-heading">
        <div>
          <h1 id="studio-agenda-heading" className="text-h1 text-foreground">
            {t("calendar")}
          </h1>
          <p className="muted">{t("scheduleIntro")}</p>
        </div>
        <div className="actions">
          {reviewsEnabled ? (
            <Link
              className="button secondary small"
              to={"/openbuk/app/reviews/new?" + new URLSearchParams({ workspaceId })}
            >
              {reviewLabel}
            </Link>
          ) : null}
          <Button
            variant="accent"
            className="button"
            disabled={!ready || !selection || !!action}
            onClick={(e) => {
              if (selection?.serviceId && selection.staffId) {
                open(
                  {
                    kind: "create",
                    day: query.day,
                    selection: { serviceId: selection.serviceId, staffId: selection.staffId },
                  },
                  e.currentTarget
                );
              }
            }}
          >
            <Plus aria-hidden="true" />
            {t("agendaCreate")}
          </Button>
        </div>
      </div>
      {publicBooking}

      <div className="agenda-toolbar">
        <div className="agenda-range">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="button secondary small"
            onClick={() => setQuery({ ...query, day: offsetAgendaDay(query.day, -step) })}
            aria-label={t("agendaPrevious")}
          >
            ‹
          </Button>
          <Field label={t("date")}>
            <Input
              type="date"
              value={query.day}
              onChange={(e) => e.target.value && setQuery({ ...query, day: e.target.value })}
            />
          </Field>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="button secondary small"
            onClick={() => setQuery({ ...query, day: offsetAgendaDay(query.day, step) })}
            aria-label={t("agendaNext")}
          >
            ›
          </Button>
        </div>
        <div className="actions" aria-label={t("calendar")}>
          <Button
            size="sm"
            ref={toolbar}
            variant={query.span === "day" ? "default" : "outline"}
            className={`button small${query.span === "day" ? "" : " secondary"}`}
            aria-pressed={query.span === "day"}
            onClick={() => setQuery({ ...query, span: "day" })}
          >
            {t("agendaDay")}
          </Button>
          <Button
            size="sm"
            variant={query.span === "week" ? "default" : "outline"}
            className={`button small${query.span === "week" ? "" : " secondary"}`}
            aria-pressed={query.span === "week"}
            onClick={() => setQuery({ ...query, span: "week" })}
          >
            {t("agendaWeek")}
          </Button>
        </div>
      </div>
      {service && selection && data && (
        <div className="agenda-filters">
          <Field label={t("chooseService")}>
            <select
              value={selection.serviceId}
              onChange={(e) => {
                const next = data.services.find((item) => item.serviceId === e.target.value);
                if (next?.staff[0]) {
                  setQuery({ ...query, serviceId: next.serviceId, staffId: next.staff[0].staffId });
                }
              }}
            >
              {data.services.map((item) => (
                <option key={item.serviceId} value={item.serviceId}>
                  {item.serviceName}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("chooseBookingStaff")}>
            <select
              value={selection.staffId}
              onChange={(e) =>
                setQuery({ ...query, serviceId: selection.serviceId, staffId: e.target.value })
              }
            >
              {service.staff.map((item) => (
                <option key={item.staffId} value={item.staffId}>
                  {item.staffName}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      {phase === "denied" ? (
        <p className="error" role="alert">
          {t("staffAccess")}
        </p>
      ) : (
        <>
          {saved && <p role="status">{t("agendaSaved")}</p>}
          {action && (
            <AgendaEditor
              workspaceId={workspaceId}
              action={action}
              timezone={studio.timezone}
              onClose={close}
              onConflict={refresh}
            />
          )}
          {phase === "loading" && <Loading variant="calendar" />}
          {phase === "error" && (
            <div className="agenda-notice">
              <p className="error" role="alert">
                {t(visibleDays.length ? "agendaStale" : "requestFailed")}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="button secondary small"
                onClick={refresh}
              >
                {t("retry")}
              </Button>
            </div>
          )}
          {phase !== "loading" &&
            visibleDays.map((day) => (
              <section key={day.day} className="schedule agenda-day">
                <div className="schedule-header">
                  <h2>{labelDay(day.day)}</h2>
                  <span className="muted">{data?.timezone}</span>
                </div>
                {day.appointments.length ? (
                  <div className="appointments">{day.appointments.map(card)}</div>
                ) : (
                  <p className="agenda-empty muted">{t("empty")}</p>
                )}
                {staff && (
                  <details className="agenda-availability">
                    <summary>
                      {t("available")} · {staff.staffName} ({day.slots.length}) · {staff.timezone}
                    </summary>
                    {day.slots.length ? (
                      <p>
                        {day.slots
                          .map((slot) => time(slot.startAt, staff.timezone, locale))
                          .join(" · ")}
                      </p>
                    ) : (
                      <p className="muted">{t("noSlots")}</p>
                    )}
                  </details>
                )}
              </section>
            ))}
        </>
      )}
    </section>
  );
}
