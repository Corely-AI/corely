import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Input, Label } from "@corely/ui";
import {
  PaidCoachingAvailabilityOutputSchema,
  PaidCoachingOfferOutputSchema,
  PaidCoachingReceiptOutputSchema,
  PaidCoachingCheckoutOutputSchema,
  PaidCoachingVerificationOutputSchema,
  type PaidCoachingReceipt,
} from "@corely/contracts";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { GuestMeetingCard } from "@corely/web-features/modules/meetings/guest-meeting-card";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useWorkspacePageTranslations } from "../translations/use-coaching-translations";

const tomorrow = () => new Date(Date.now() + 24 * 60 * 60_000).toISOString().slice(0, 10);
const formatTime = (instant: Date) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(instant);
const appointmentTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
}) as Intl.DateTimeFormat & { formatRange?(start: Date, end: Date): string };

const formatAppointment = (startAt: string, endAt: string) => {
  const start = new Date(startAt);
  const end = new Date(endAt);
  return (
    appointmentTime.formatRange?.(start, end) ??
    `${appointmentTime.format(start)} – ${appointmentTime.format(end)}`
  );
};

class CoachingRequestError extends Error {
  constructor(readonly status: number) {
    super("This coaching service or slot is unavailable.");
  }
}

async function request<T>(
  schema: { parse(value: unknown): T },
  path: string,
  input?: unknown
): Promise<T> {
  const result = await fetch(
    path,
    input === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
  );
  if (!result.ok) {
    throw new CoachingRequestError(result.status);
  }
  return schema.parse(await result.json());
}

function useBookingCopy() {
  const { t } = useTranslation();
  return (key: string, values?: Record<string, string | number>) =>
    t(`ui.coaching-booking.${key}`, values);
}

function ProgrammeSchedule({
  programme,
}: {
  programme: NonNullable<PaidCoachingReceipt["programme"]>;
}) {
  const copy = useBookingCopy();
  const { sessionCount, sessions } = programme;
  return (
    <section className="space-y-3 pt-4">
      <h2 className="text-xl font-semibold">{copy("programme-sessions")}</h2>
      <ol className="divide-y rounded-md border">
        {sessions.map(({ sequenceNo, startAt, endAt, status }) => (
          <li
            key={sequenceNo}
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 p-3 text-sm"
          >
            <span className="font-medium">{copy("session-number", { number: sequenceNo })}</span>
            <span className="text-muted-foreground">
              {formatAppointment(startAt, endAt)}
              {status === "completed" && ` · ${copy("session-completed")}`}
            </span>
          </li>
        ))}
      </ol>
      {sessions.length < sessionCount && (
        <p className="text-sm">
          {copy("programme-pending", { number: sessionCount - sessions.length })}
        </p>
      )}
    </section>
  );
}

export default function PaidCoachingBookingPage() {
  const meetingCopy = useUiCopy("ui.appointment-meeting");
  const copy = useBookingCopy();
  const { workspaceSlug = "", serviceId = "" } = useParams();
  useWorkspacePageTranslations(workspaceSlug);
  const [params] = useSearchParams();
  const receipt = params.get("receipt");
  const scope = "coaching-checkout:" + workspaceSlug + ":" + serviceId;
  const [verificationExpired, setVerificationExpired] = useState(false);
  const [token, setToken] = useState(() => {
    const fragment = window.location.hash.slice(1);
    if (/^[0-9a-f]{64}$/.test(fragment)) {
      sessionStorage.setItem(scope, fragment);
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
      return fragment;
    }
    return sessionStorage.getItem(scope) ?? "";
  });
  const [day, setDay] = useState(tomorrow);
  const [slot, setSlot] = useState<{ startAt: string; idempotencyKey: string } | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const endpoint =
    defaultApiBaseUrl.replace(/\/$/, "") +
    "/w/" +
    encodeURIComponent(workspaceSlug) +
    "/public/coaching/" +
    encodeURIComponent(serviceId);
  const service = useQuery({
    queryKey: [scope, "service"],
    queryFn: () => request(PaidCoachingOfferOutputSchema, endpoint),
    enabled: !receipt,
  });
  const availability = useQuery({
    queryKey: [scope, "slots", day],
    enabled: Boolean(service.data && day && !receipt),
    queryFn: async () => {
      const from = new Date(day + "T00:00:00.000Z");
      const to = new Date(from.getTime() + 24 * 60 * 60_000);
      const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), day });
      return request(PaidCoachingAvailabilityOutputSchema, endpoint + "/availability?" + query);
    },
  });
  const verify = useMutation({
    mutationFn: () =>
      request(PaidCoachingVerificationOutputSchema, endpoint + "/verify-email", { name, email }),
  });
  const verifyReceipt = useMutation({
    mutationFn: () =>
      request(PaidCoachingVerificationOutputSchema, endpoint + "/receipt/verify-email", {
        engagementId: receipt,
        email,
      }),
  });
  const checkout = useMutation({
    mutationFn: () =>
      request(PaidCoachingCheckoutOutputSchema, endpoint + "/checkout", {
        ...slot,
        verificationToken: token,
      }),
    onSuccess: ({ checkoutUrl }) => window.location.assign(checkoutUrl),
    onError: (error) => {
      if (error instanceof CoachingRequestError && error.status === 403) {
        sessionStorage.removeItem(scope);
        setToken("");
        verify.reset();
        setVerificationExpired(true);
      }
    },
  });
  const current = useQuery({
    queryKey: [scope, "receipt", receipt],
    enabled: Boolean(receipt && token),
    queryFn: () =>
      request(PaidCoachingReceiptOutputSchema, endpoint + "/receipt", {
        engagementId: receipt,
        verificationToken: token,
      }),
    refetchInterval: (query) => {
      const result = query.state.data;
      if (!result) {
        return false;
      }
      return result.bookingStatus === "ACTIVE" ||
        result.paymentStatus === "pending" ||
        result.refundStatus === "requested"
        ? 5000
        : result.meeting && result.meeting.status !== "unavailable"
          ? 15000
          : false;
    },
  });
  return (
    <main className="mx-auto min-h-screen max-w-2xl space-y-6 p-5 sm:p-10">
      {receipt ? (
        <section className="space-y-3">
          <h1 className="text-3xl font-semibold">{copy("status-title")}</h1>
          <Link
            className="inline-block text-sm underline"
            to={
              "/w/" +
              encodeURIComponent(workspaceSlug) +
              "/coaching-documents/" +
              encodeURIComponent(receipt)
            }
          >
            {copy("view-documents")}
          </Link>
          {(!token || current.isError) && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                verifyReceipt.mutate();
              }}
            >
              <p>{copy("receipt-help")}</p>
              <Label htmlFor="receipt-email">{copy("email-address")}</Label>
              <Input
                id="receipt-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <Button type="submit" disabled={verifyReceipt.isPending}>
                {copy("send-new-link")}
              </Button>
              {verifyReceipt.isSuccess && <p role="status">{copy("new-link-sent")}</p>}
              {verifyReceipt.isError && <p role="alert">{copy("new-link-error")}</p>}
            </form>
          )}
          {current.isLoading && <p role="status">{copy("checking-payment")}</p>}
          {current.isError && <p role="alert">{copy("booking-load-error")}</p>}
          {current.data && (
            <p role="status">
              {current.data.bookingStatus === "CONFIRMED"
                ? current.data.refundStatus === "completed"
                  ? copy("confirmed-refunded")
                  : current.data.appointment?.status === "CANCELLED"
                    ? meetingCopy("booking-cancelled")
                    : copy("confirmed")
                : current.data.paymentStatus === "captured"
                  ? current.data.bookingStatus === "ACTIVE"
                    ? Date.parse(current.data.signatureDeadline) <= Date.now()
                      ? copy("checking-signature")
                      : copy("sign-by-deadline", {
                          time: formatTime(new Date(current.data.signatureDeadline)),
                        })
                    : current.data.refundStatus === "completed"
                      ? copy("released-refunded")
                      : current.data.refundStatus === "needs_attention"
                        ? copy("released-contact-coach")
                        : copy("released-refund-pending")
                  : current.data.paymentStatus === "pending"
                    ? current.data.bookingStatus === "ACTIVE"
                      ? copy("waiting-payment")
                      : copy("reservation-expired")
                    : current.data.paymentStatus === "refunded"
                      ? copy("hold-released-refunded")
                      : copy("payment-status", { status: current.data.paymentStatus })}
            </p>
          )}
          {token && current.isSuccess && current.data.appointment && (
            <p className="text-sm text-muted-foreground">
              {formatAppointment(current.data.appointment.startAt, current.data.appointment.endAt)}
            </p>
          )}
          {token && current.isSuccess && current.data.meeting && (
            <GuestMeetingCard meeting={current.data.meeting} />
          )}
          {token && current.isSuccess && current.data.programme && (
            <ProgrammeSchedule programme={current.data.programme} />
          )}
        </section>
      ) : (
        <>
          <h1 className="text-3xl font-semibold">{service.data?.name ?? copy("book-title")}</h1>
          {service.data && (
            <p className="text-sm text-muted-foreground">{meetingCopy("booking-online")}</p>
          )}
          {service.isLoading && <p role="status">{copy("loading-service")}</p>}
          {service.isError && <p role="alert">{copy("service-unavailable")}</p>}
          {service.data && (
            <div className="space-y-5">
              <p>
                {copy(service.data.programme ? "programme-price" : "price-duration", {
                  price: new Intl.NumberFormat(undefined, {
                    style: "currency",
                    currency: service.data.currency,
                  }).format(service.data.priceCents / 100),
                  minutes: service.data.durationMinutes,
                })}
              </p>
              {service.data.programme && (
                <div className="space-y-1 rounded-md border p-4">
                  <p className="font-medium">
                    {copy("programme-offer", {
                      sessions: service.data.programme.sessionCount,
                      weeks: service.data.programme.intervalWeeks,
                    })}
                  </p>
                  <p className="text-sm text-muted-foreground">{copy("programme-help")}</p>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="coaching-date">
                  {copy(service.data.programme ? "first-session-date" : "session-date")}
                </Label>
                <Input
                  id="coaching-date"
                  type="date"
                  min={new Date().toISOString().slice(0, 10)}
                  value={day}
                  onChange={(event) => {
                    setDay(event.target.value);
                    setSlot(null);
                  }}
                />
              </div>
              {availability.isLoading && <p role="status">{copy("loading-times")}</p>}
              {availability.isError && <p role="alert">{copy("times-error")}</p>}
              {availability.data?.timeSlots.length === 0 && <p>{copy("no-times")}</p>}
              <div className="flex flex-wrap gap-2" aria-label={copy("available-times")}>
                {availability.data?.timeSlots.map((time) => (
                  <Button
                    key={time.startAt}
                    type="button"
                    variant={slot?.startAt === time.startAt ? "default" : "outline"}
                    aria-pressed={slot?.startAt === time.startAt}
                    onClick={() =>
                      setSlot({ startAt: time.startAt, idempotencyKey: crypto.randomUUID() })
                    }
                  >
                    {formatTime(new Date(time.sessionStartAt))}
                  </Button>
                ))}
              </div>
              {slot && (
                <p>
                  {copy("sign-by", {
                    time: formatTime(
                      new Date(
                        Date.parse(slot.startAt) -
                          service.data.signatureDeadlineMinutesBeforeStart * 60_000
                      )
                    ),
                  })}
                </p>
              )}
              {verificationExpired && !verify.isSuccess && (
                <p role="status">{copy("verification-expired")}</p>
              )}
              {token ? (
                <Button disabled={!slot || checkout.isPending} onClick={() => checkout.mutate()}>
                  {copy("continue-to-stripe")}
                </Button>
              ) : verify.isSuccess ? (
                <p role="status">{copy("check-email")}</p>
              ) : (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    verify.mutate();
                  }}
                >
                  <Label htmlFor="coaching-name">{copy("name")}</Label>
                  <Input
                    id="coaching-name"
                    autoComplete="name"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <Label htmlFor="coaching-email">{copy("email-address")}</Label>
                  <Input
                    id="coaching-email"
                    autoComplete="email"
                    type="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                  <Button type="submit" disabled={verify.isPending}>
                    {copy("verify-email")}
                  </Button>
                </form>
              )}
              {(verify.isError || (token && checkout.isError)) && (
                <p role="alert">{copy("continue-error")}</p>
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}
