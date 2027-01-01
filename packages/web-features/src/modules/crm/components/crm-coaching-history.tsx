import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  CoachingClientHistorySchema,
  CoachingPrepDownloadSchema,
  type CoachingClientAppointment,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";

export function CrmCoachingHistory({ clientPartyId }: { clientPartyId: string }) {
  const { t } = useTranslation();
  const { key, permissions } = useCrmSearchScope();
  const [page, setPage] = useState(1);
  const [completion, setCompletion] = useState<CoachingClientAppointment | null>(null);
  const [notes, setNotes] = useState("");
  const allowed = hasPermission(permissions.data?.permissions, "coaching.engagements.read");
  const canComplete = hasPermission(permissions.data?.permissions, "coaching.sessions.manage");
  const history = useQuery({
    queryKey: key("coaching", clientPartyId, page),
    queryFn: async ({ signal }) =>
      CoachingClientHistorySchema.parse(
        await apiClient.request(
          "/coaching-engagements/clients/" + encodeURIComponent(clientPartyId) + "?page=" + page,
          { method: "GET" },
          { signal }
        )
      ),
    enabled: allowed,
    meta: { persist: false },
  });
  const complete = useMutation({
    mutationFn: (sessionId: string) =>
      apiClient.post("/coaching-sessions/" + encodeURIComponent(sessionId) + "/complete", {
        notes,
      }),
    onSuccess: async () => {
      setCompletion(null);
      setNotes("");
      await history.refetch();
    },
  });
  function openCompletion(appointment: CoachingClientAppointment) {
    complete.reset();
    setNotes("");
    setCompletion(appointment);
  }

  if (!allowed) {
    return null;
  }
  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-5"
      aria-label={t("crm.coaching.title")}
    >
      <h2 className="text-lg font-semibold">{t("crm.coaching.title")}</h2>
      <Dialog
        open={completion !== null}
        onOpenChange={(open) => {
          if (!open && !complete.isPending) {
            setCompletion(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("crm.coaching.complete")}</DialogTitle>
            <DialogDescription>{t("crm.coaching.privateNoteHelp")}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (completion && !complete.isPending) {
                complete.mutate(completion.sessionId);
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="coaching-private-note">{t("crm.coaching.privateNote")}</Label>
              <Textarea
                disabled={complete.isPending}
                id="coaching-private-note"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={8000}
              />
            </div>
            {complete.isError && <p role="alert">{t("common.error")}</p>}
            <DialogFooter>
              <Button type="submit" disabled={complete.isPending}>
                {t("crm.coaching.complete")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {history.isPending && <LoadingSkeleton variant="cards" label={t("common.loading")} />}
      {history.isError && (
        <div className="space-y-2" role="alert">
          <p>{t("common.error")}</p>
          <Button variant="outline" onClick={() => void history.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      )}
      {history.data && (
        <>
          {history.data.nextAppointment && (
            <div className="space-y-2">
              <h3 className="font-semibold">{t("crm.coaching.next")}</h3>
              <Appointment
                clientPartyId={clientPartyId}
                appointment={history.data.nextAppointment}
              />
            </div>
          )}
          {history.data.appointments.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("crm.coaching.empty")}</p>
          )}
          {history.data.appointments.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-semibold">{t("crm.coaching.history")}</h3>
              <ul className="space-y-2">
                {history.data.appointments.map((appointment) => (
                  <li key={appointment.sessionId}>
                    <Appointment
                      clientPartyId={clientPartyId}
                      appointment={appointment}
                      onComplete={canComplete ? openCompletion : undefined}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(page > 1 || history.data.hasNextPage) && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                {t("crm.coaching.newer")}
              </Button>
              <Button
                variant="outline"
                disabled={!history.data.hasNextPage}
                onClick={() => setPage(page + 1)}
              >
                {t("crm.coaching.older")}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Appointment({
  appointment,
  clientPartyId,
  onComplete,
}: {
  appointment: CoachingClientAppointment;
  clientPartyId: string;
  onComplete?: (value: CoachingClientAppointment) => void;
}) {
  const { t, i18n } = useTranslation();
  const response = useMutation({
    mutationFn: async () =>
      CoachingPrepDownloadSchema.parse(
        await apiClient.get(
          "/coaching-engagements/clients/" +
            encodeURIComponent(clientPartyId) +
            "/preparation/" +
            encodeURIComponent(appointment.sessionId)
        )
      ),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const formatDate = (time: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(time)
    );
  return (
    <div className="min-w-0 space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium break-words">{appointment.title}</p>
        {appointment.programme && (
          <p className="text-sm text-muted-foreground">
            {t("crm.coaching.programmeSession", {
              number: appointment.programme.sequenceNo,
              total: appointment.programme.sessionCount,
            })}
          </p>
        )}
        <Badge variant="outline">{t("crm.coaching.status." + appointment.status)}</Badge>
      </div>
      {appointment.paymentStatus === "refunded" && (
        <p className="text-sm">{t("crm.coaching.refunded")}</p>
      )}
      {appointment.debriefStatus && (
        <p className="text-sm">{t("crm.coaching.debrief." + appointment.debriefStatus)}</p>
      )}
      {appointment.privateNote && (
        <p className="whitespace-pre-wrap break-words text-sm">
          <strong>{t("crm.coaching.privateNote")}</strong> {appointment.privateNote}
        </p>
      )}
      {onComplete &&
        ["confirmed", "preparation_due", "ready_for_session"].includes(appointment.status) &&
        new Date(appointment.startAt).getTime() <= Date.now() && (
          <Button type="button" variant="outline" onClick={() => onComplete(appointment)}>
            {t("crm.coaching.complete")}
          </Button>
        )}
      <time className="block text-sm text-muted-foreground" dateTime={appointment.startAt}>
        {formatDate(appointment.startAt)}
      </time>
      {appointment.status === "awaiting_signature" && appointment.signatureDeadline && (
        <p className="text-sm">
          {t("crm.coaching.deadline", { date: formatDate(appointment.signatureDeadline) })}
        </p>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm underline">
        <Link to={"/coaching/engagements/" + encodeURIComponent(appointment.engagementId)}>
          {t("crm.coaching.engagement")}
        </Link>
        {appointment.bookingId && (
          <Link to={"/booking/bookings/" + encodeURIComponent(appointment.bookingId)}>
            {t("crm.coaching.booking")}
          </Link>
        )}
        {appointment.invoiceId && (
          <Link to={"/invoices/" + encodeURIComponent(appointment.invoiceId)}>
            {t("crm.coaching.invoice")}
          </Link>
        )}
        {appointment.signRequestId && (
          <Link to={"/sign/requests/" + encodeURIComponent(appointment.signRequestId)}>
            {t("crm.coaching.agreement")}
          </Link>
        )}
        {appointment.hasPreparationResponse && (
          <button
            type="button"
            className="underline"
            disabled={response.isPending}
            onClick={() => response.mutate()}
          >
            {t(response.isPending ? "common.loading" : "crm.coaching.preparation_response")}
          </button>
        )}
      </div>
      {response.isError && <p role="alert">{t("common.error")}</p>}
    </div>
  );
}
