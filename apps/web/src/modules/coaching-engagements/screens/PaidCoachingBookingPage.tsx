import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, Input, Label } from "@corely/ui";
import {
  PaidCoachingAvailabilityOutputSchema,
  PaidCoachingOfferOutputSchema,
  PaidCoachingReceiptOutputSchema,
  PaidCoachingCheckoutOutputSchema,
  PaidCoachingVerificationOutputSchema,
} from "@corely/contracts";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { GuestMeetingCard } from "@corely/web-features/modules/meetings/guest-meeting-card";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";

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

export default function PaidCoachingBookingPage() {
  const meetingCopy = useUiCopy("ui.appointment-meeting");
  const { workspaceSlug = "", serviceId = "" } = useParams();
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
          <h1 className="text-3xl font-semibold">Coaching booking status</h1>
          <Link
            className="inline-block text-sm underline"
            to={
              "/w/" +
              encodeURIComponent(workspaceSlug) +
              "/coaching-documents/" +
              encodeURIComponent(receipt)
            }
          >
            View session documents
          </Link>
          {(!token || current.isError) && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                verifyReceipt.mutate();
              }}
            >
              <p>Request a new link using the email address from your booking.</p>
              <Label htmlFor="receipt-email">Email address</Label>
              <Input
                id="receipt-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <Button type="submit" disabled={verifyReceipt.isPending}>
                Send a new link
              </Button>
              {verifyReceipt.isSuccess && (
                <p role="status">
                  If this email matches the booking, a fresh link will arrive shortly.
                </p>
              )}
              {verifyReceipt.isError && (
                <p role="alert">Could not request a new link. Try again shortly.</p>
              )}
            </form>
          )}
          {current.isLoading && <p role="status">Checking your payment…</p>}
          {current.isError && <p role="alert">This booking could not be loaded.</p>}
          {current.data && (
            <p role="status">
              {current.data.bookingStatus === "CONFIRMED"
                ? current.data.refundStatus === "completed"
                  ? "Your booking is confirmed. Your payment has been refunded."
                  : current.data.appointment?.status === "CANCELLED"
                    ? meetingCopy("booking-cancelled")
                    : "Your booking is confirmed."
                : current.data.paymentStatus === "captured"
                  ? current.data.bookingStatus === "ACTIVE"
                    ? Date.parse(current.data.signatureDeadline) <= Date.now()
                      ? "We’re checking whether your agreement was signed before the deadline."
                      : "Payment received. Sign your agreement by " +
                        formatTime(new Date(current.data.signatureDeadline)) +
                        "."
                    : current.data.refundStatus === "completed"
                      ? "Your slot was released and your payment was refunded."
                      : current.data.refundStatus === "needs_attention"
                        ? "Your slot was released. Contact your coach for an update on the refund."
                        : "Your slot was released. We’re processing your full refund."
                  : current.data.paymentStatus === "pending"
                    ? current.data.bookingStatus === "ACTIVE"
                      ? "Waiting for payment confirmation."
                      : "Your reservation has expired. We’ll show any payment update here."
                    : current.data.paymentStatus === "refunded"
                      ? "Your hold has been released and your payment has been refunded."
                      : "Payment status: " + current.data.paymentStatus + "."}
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
        </section>
      ) : (
        <>
          <h1 className="text-3xl font-semibold">
            {service.data?.name ?? "Book a coaching session"}
          </h1>
          {service.data && (
            <p className="text-sm text-muted-foreground">{meetingCopy("booking-online")}</p>
          )}
          {service.isLoading && <p role="status">Loading the coaching service…</p>}
          {service.isError && <p role="alert">This coaching service is unavailable.</p>}
          {service.data && (
            <div className="space-y-5">
              <p>
                {new Intl.NumberFormat(undefined, {
                  style: "currency",
                  currency: service.data.currency,
                }).format(service.data.priceCents / 100)}{" "}
                · {service.data.durationMinutes} minutes
              </p>
              <div className="space-y-2">
                <Label htmlFor="coaching-date">Session date (UTC)</Label>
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
              {availability.isLoading && <p role="status">Finding available times…</p>}
              {availability.isError && <p role="alert">Available times could not be loaded.</p>}
              {availability.data?.timeSlots.length === 0 && (
                <p>No times are available. Choose another date.</p>
              )}
              <div className="flex flex-wrap gap-2" aria-label="Available times">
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
                  Sign by{" "}
                  {formatTime(
                    new Date(
                      Date.parse(slot.startAt) -
                        service.data.signatureDeadlineMinutesBeforeStart * 60_000
                    )
                  )}
                  . An unsigned booking is released and refunded in full.
                </p>
              )}
              {verificationExpired && !verify.isSuccess && (
                <p role="status">Request a fresh verification link to continue.</p>
              )}
              {token ? (
                <Button disabled={!slot || checkout.isPending} onClick={() => checkout.mutate()}>
                  Continue to Stripe
                </Button>
              ) : verify.isSuccess ? (
                <p role="status">Check your email to verify your address and continue.</p>
              ) : (
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    verify.mutate();
                  }}
                >
                  <Label htmlFor="coaching-name">Name</Label>
                  <Input
                    id="coaching-name"
                    autoComplete="name"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <Label htmlFor="coaching-email">Email</Label>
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
                    Verify email
                  </Button>
                </form>
              )}
              {(verify.isError || (token && checkout.isError)) && (
                <p role="alert">
                  We couldn’t continue. Check the email link and choose an available time.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}
