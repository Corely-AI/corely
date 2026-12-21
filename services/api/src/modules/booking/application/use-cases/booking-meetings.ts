import { randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import type {
  AppointmentMeeting,
  BookingMeetingOutput,
  SaveBookingMeetingInput,
} from "@corely/contracts";
import {
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { AUDIT_PORT, type AuditPort } from "../../../../shared/ports/audit.port";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { TenantEntitlementService } from "../../../platform/public";
import { GoogleCalendarConnection, GoogleCalendarMeetings } from "../../../integrations/public";
import {
  COACHING_BOOKING_HOST_QUERY,
  type CoachingBookingHostQuery,
} from "../../../coaching-engagements/public/booking-checkouts";
import type { BookingEntity } from "../../domain/booking.entities";
import {
  BOOKING_MEETING_STORE,
  type BookingCalendarEvent,
  type BookingMeetingStorePort,
  type BookingMeetingRecord,
  type BookingMeetingScope,
} from "../ports/booking-meeting-store.port";
import { CoachingBookingHolds } from "../../infrastructure/adapters/coaching-booking-holds";
import { BOOKING_REPOSITORY, type BookingRepositoryPort } from "../ports/booking-repo.ports";

export const BOOKING_MEETING_CHANGED = "booking.meeting.changed.v1";
export const BOOKING_MEETING_RECONCILE = "booking.meeting.reconcile.v1";
export const BOOKING_MEETING_CALENDAR_CLEANUP = "booking.meeting.calendar-cleanup.v1";

const calendarRecoveryDelayMs = 45_000;

function isSameMeetingLink(current: string, replacement: string) {
  if (current === replacement) {
    return true;
  }
  const existing = new URL(current);
  const next = new URL(replacement);
  return (
    existing.origin === "https://meet.google.com" &&
    next.origin === existing.origin &&
    existing.pathname.replace(/\/$/, "") === next.pathname.replace(/\/$/, "")
  );
}

@Injectable()
export class BookingMeetings {
  constructor(
    @Inject(BOOKING_REPOSITORY) private readonly bookings: BookingRepositoryPort,
    private readonly holds: CoachingBookingHolds,
    @Inject(BOOKING_MEETING_STORE) private readonly store: BookingMeetingStorePort,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly connection: GoogleCalendarConnection,
    private readonly calendar: GoogleCalendarMeetings,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(COACHING_BOOKING_HOST_QUERY) private readonly coachingHosts: CoachingBookingHostQuery,
    private readonly env: EnvService
  ) {}

  async assignHost(scope: BookingMeetingScope, userId: string, tx: TransactionContext) {
    await this.store.set(scope, { ...(await this.store.get(scope, tx)), hostUserId: userId }, tx);
  }

  async get(bookingId: string, ctx: UseCaseContext): Promise<BookingMeetingOutput> {
    const { booking, record, scope, isHost } = await this.authorize(bookingId, ctx);
    const canEdit = this.isOpen(booking);
    const googleAvailable = canEdit && isHost && this.connection.isConfigured();
    const account = googleAvailable
      ? await this.connection.account(scope, record.google?.accountId)
      : null;
    return {
      meeting:
        canEdit && record.link
          ? { provider: record.link.provider, joinUrl: record.link.joinUrl }
          : null,
      canEdit,
      google: googleAvailable ? (account ? "connected" : "connect") : "unavailable",
      googleEmail: account?.email ?? null,
      googlePending: Boolean(record.google?.pending),
      scheduleNeedsUpdate: this.isStale(booking, record),
    };
  }

  async startGoogle(bookingId: string, ctx: UseCaseContext) {
    const access = await this.authorize(bookingId, ctx);
    this.requireGoogleHost(access);
    return this.connection.start(access.scope, this.returnPath(bookingId));
  }

  async completeGoogle(
    bookingId: string,
    ctx: UseCaseContext,
    ticket: string,
    browserProof: string
  ) {
    const access = await this.authorize(bookingId, ctx);
    this.requireGoogleHost(access);
    await this.connection.complete(
      access.scope,
      this.returnPath(bookingId),
      ticket,
      browserProof,
      access.record.google?.accountId
    );
    return this.get(bookingId, ctx);
  }

  async save(bookingId: string, input: SaveBookingMeetingInput, ctx: UseCaseContext) {
    if (input.provider === "manual") {
      await this.uow.withinTransaction(async (tx) => {
        const access = await this.authorize(bookingId, ctx, tx);
        this.requireOpen(access.booking);
        const { record, scope } = access;
        const { google, link } = record;
        if (google) {
          const keepsGoogleRoom =
            link &&
            (link.provider === "google_meet" || google.startAt) &&
            isSameMeetingLink(link.joinUrl, input.joinUrl);
          if (!keepsGoogleRoom) {
            // A timed-out create can still reach Calendar after the replacement is saved.
            await this.enqueueCalendarCleanup(scope, google, tx, google.pending);
            delete record.google;
            await this.store.set(scope, record, tx);
          } else if (google.pending) {
            google.pending = false;
            await this.store.set(scope, record, tx);
          }
        }
        await this.publish(scope, record, input, scope.userId, tx);
      });
      return this.get(bookingId, ctx);
    }

    const access = await this.authorize(bookingId, ctx);
    this.requireGoogleHost(access);
    const account = await this.connection.account(access.scope, access.record.google?.accountId);
    if (!account) {
      throw new ConflictException("Connect Google before creating a meeting.");
    }
    const provision = await this.uow.withinTransaction(async (tx) => {
      const current = await this.authorize(bookingId, ctx, tx);
      this.requireGoogleHost(current);
      const { record, scope, booking } = current;
      if (
        record.google &&
        (record.google.accountId !== account.sub || record.google.userId !== scope.userId)
      ) {
        throw new ConflictException(
          "Reconnect the Google account that owns this meeting, or paste a link."
        );
      }
      const google = {
        ...record.google,
        eventId: record.google?.eventId ?? randomUUID().replace(/-/g, ""),
        accountId: account.sub,
        userId: scope.userId,
        pending: true,
      };
      await this.store.set(scope, { ...record, google }, tx);
      // Reconcile even if this process exits after Calendar receives the create request.
      await this.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: BOOKING_MEETING_RECONCILE,
          payload: { bookingId: scope.bookingId, workspaceId: scope.workspaceId },
          availableAt: new Date(this.clock.now().getTime() + calendarRecoveryDelayMs),
          dispatch: "outbox-only",
        },
        tx
      );
      return { scope, booking, google };
    });
    await this.provisionGoogle(provision.scope, provision.booking, provision.google, true);
    return this.get(bookingId, ctx);
  }

  /** Called by the owning guest flow after participant identity and prerequisites are checked. */
  async linkForGuest(scope: BookingMeetingScope, tx?: TransactionContext) {
    const active = await this.getActiveMeeting(scope, tx);
    if (!active) {
      return { link: null, allowsServiceLink: false };
    }
    const { booking, record } = active;
    return {
      link: this.isStale(booking, record) ? null : (record.link ?? null),
      allowsServiceLink: !record.link && !record.google?.pending,
    };
  }

  /** Staff views retain the existing service link until the replacement is stored. */
  async allowsLegacyLinkForStaff(scope: BookingMeetingScope) {
    const active = await this.getActiveMeeting(scope);
    return Boolean(active && !active.record.link);
  }

  private async getActiveMeeting(scope: BookingMeetingScope, tx?: TransactionContext) {
    const [booking, record] = await Promise.all([
      this.bookings.findById(scope.bookingId, scope.tenantId, tx),
      this.store.get(scope, tx),
    ]);
    return booking?.workspaceId === scope.workspaceId && this.isOpen(booking)
      ? { booking, record }
      : null;
  }

  async synchronize(scope: BookingMeetingScope, retryWhilePending: boolean) {
    const record = await this.store.get(scope);
    if (!record.google) {
      return;
    }
    const booking = await this.bookings.findById(scope.bookingId, scope.tenantId);
    if (!booking || booking.workspaceId !== scope.workspaceId) {
      return;
    }
    const accountScope = { ...scope, userId: record.google.userId };
    if (booking.status === "CANCELLED") {
      // Cancellation cleans up only the stored event even if the original host has left Corely.
      await this.calendar.cancel(accountScope, record.google);
    } else if (
      this.isOpen(booking) &&
      (record.google.pending || record.link?.provider === "google_meet")
    ) {
      await this.workspaces.execute(accountScope);
      const ready = await this.provisionGoogle(accountScope, booking, record.google);
      if (!ready && retryWhilePending) {
        throw new ServiceUnavailableException("Google Meet is still preparing the link.");
      }
    }
  }

  async cleanupCalendarEvent(scope: BookingMeetingScope, calendarEvent: BookingCalendarEvent) {
    const [booking, record] = await Promise.all([
      this.bookings.findById(scope.bookingId, scope.tenantId),
      this.store.get(scope),
    ]);
    if (
      booking?.workspaceId === scope.workspaceId &&
      record.google?.eventId !== calendarEvent.eventId
    ) {
      await this.calendar.cancel({ ...scope, userId: calendarEvent.userId }, calendarEvent);
    }
  }

  private async provisionGoogle(
    scope: BookingMeetingScope & { userId: string },
    booking: BookingEntity,
    google: NonNullable<BookingMeetingRecord["google"]>,
    scheduleCheck = false
  ) {
    const joinUrl = await this.calendar.ensure(scope, {
      ...google,
      startAt: booking.startAt,
      endAt: booking.endAt,
    });
    await this.uow.withinTransaction(async (tx) => {
      await this.bookings.lockMutation(scope.tenantId, scope.bookingId, tx);
      const current = await this.bookings.findById(scope.bookingId, scope.tenantId, tx);
      if (!current || current.workspaceId !== scope.workspaceId) {
        return;
      }
      const record = await this.store.get(scope, tx);
      if (record.google?.eventId !== google.eventId) {
        // A superseded request can finish after the first cleanup attempt.
        await this.enqueueCalendarCleanup(scope, google, tx);
        return;
      }
      if (
        current.status === "CANCELLED" ||
        current.startAt.getTime() !== booking.startAt.getTime() ||
        current.endAt.getTime() !== booking.endAt.getTime()
      ) {
        await this.outbox.enqueue(
          {
            tenantId: scope.tenantId,
            eventType: BOOKING_MEETING_RECONCILE,
            payload: { bookingId: scope.bookingId, workspaceId: scope.workspaceId },
          },
          tx
        );
        return;
      }
      if (!this.isOpen(current)) {
        return;
      }
      await this.workspaces.execute(scope, tx);
      if (!record.google.pending && record.link?.provider !== "google_meet") {
        return;
      }
      if (!joinUrl) {
        if (scheduleCheck) {
          await this.outbox.enqueue(
            {
              tenantId: scope.tenantId,
              eventType: BOOKING_MEETING_RECONCILE,
              availableAt: new Date(this.clock.now().getTime() + 5000),
              dispatch: "outbox-only",
              payload: { bookingId: scope.bookingId, workspaceId: scope.workspaceId },
            },
            tx
          );
        }
        return;
      }
      const currentLink = record.link;
      const rescheduled =
        currentLink?.provider === "google_meet" &&
        currentLink.joinUrl === joinUrl &&
        this.isStale(current, record);
      record.google = {
        ...record.google,
        pending: false,
        startAt: current.startAt.toISOString(),
        endAt: current.endAt.toISOString(),
      };
      await this.store.set(scope, record, tx);
      if (rescheduled) {
        await this.enqueueChanged(scope, currentLink.version, tx);
        return;
      }
      await this.publish(scope, record, { provider: "google_meet", joinUrl }, scope.userId, tx);
    });
    return Boolean(joinUrl);
  }

  private async publish(
    scope: BookingMeetingScope,
    record: BookingMeetingRecord,
    link: AppointmentMeeting,
    userId: string,
    tx: TransactionContext
  ) {
    if (record.link?.provider === link.provider && record.link.joinUrl === link.joinUrl) {
      return;
    }
    const version = randomUUID();
    await this.store.set(scope, { ...record, link: { ...link, version } }, tx);
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: "booking.meeting.changed",
        entityType: "Booking",
        entityId: scope.bookingId,
        metadata: { workspaceId: scope.workspaceId, provider: link.provider },
      },
      tx
    );
    await this.enqueueChanged(scope, version, tx);
  }

  private async enqueueChanged(
    scope: BookingMeetingScope,
    version: string,
    tx: TransactionContext
  ) {
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: BOOKING_MEETING_CHANGED,
        payload: { bookingId: scope.bookingId, workspaceId: scope.workspaceId, version },
      },
      tx
    );
  }

  private async enqueueCalendarCleanup(
    scope: BookingMeetingScope,
    { eventId, accountId, userId }: BookingCalendarEvent,
    tx: TransactionContext,
    waitForProvider = false
  ) {
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: BOOKING_MEETING_CALENDAR_CLEANUP,
        payload: {
          bookingId: scope.bookingId,
          workspaceId: scope.workspaceId,
          calendarEvent: { eventId, accountId, userId },
        },
        ...(waitForProvider && {
          availableAt: new Date(this.clock.now().getTime() + calendarRecoveryDelayMs),
          dispatch: "outbox-only",
        }),
      },
      tx
    );
  }

  private async authorize(bookingId: string, ctx: UseCaseContext, tx?: TransactionContext) {
    if (!this.env.COACHING_APPOINTMENT_PREP_ENABLED) {
      throw new NotFoundException("Appointment meetings are unavailable.");
    }
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Select a workspace.");
    }
    const scope = { tenantId, workspaceId, userId, bookingId };
    const membership = await this.workspaces.execute(scope, tx);
    if (!(await this.entitlements.isAppEnabled(tenantId, "booking", tx))) {
      throw new NotFoundException("Booking not found.");
    }
    if (tx) {
      await this.bookings.lockMutation(tenantId, bookingId, tx);
    }
    const booking = await this.bookings.findById(bookingId, tenantId, tx);
    // The first guest delivery surface is paid coaching. Other session owners can use the same provider.
    const hold =
      booking?.workspaceId === workspaceId && booking.holdId
        ? await this.holds.get({ ...scope, holdId: booking.holdId }, tx)
        : null;
    if (!booking || hold?.status !== "CONFIRMED" || hold.confirmedBookingId !== bookingId) {
      throw new NotFoundException("Online appointment not found.");
    }
    const record = await this.store.get(scope, tx);
    const hostUserId =
      record.hostUserId ??
      (hold.bookedByPartyId
        ? await this.coachingHosts.hostForHold(
            { ...scope, holdId: hold.id, clientPartyId: hold.bookedByPartyId },
            tx
          )
        : null);
    const isHost = hostUserId === userId;
    if (!isHost && !membership.canManage) {
      throw new ForbiddenException("You cannot manage this meeting.");
    }
    return { scope, booking, record, isHost };
  }

  private requireGoogleHost({ booking, isHost }: { booking: BookingEntity; isHost: boolean }) {
    this.requireOpen(booking);
    if (!isHost) {
      throw new ForbiddenException("The assigned host can create a Google Meet.");
    }
  }

  private requireOpen(booking: BookingEntity) {
    if (!this.isOpen(booking)) {
      throw new ConflictException("Only active, confirmed appointments can have a meeting link.");
    }
  }

  private isOpen(booking: BookingEntity) {
    return booking.status === "CONFIRMED" && booking.endAt > this.clock.now();
  }

  private isStale(booking: BookingEntity, record: BookingMeetingRecord) {
    return (
      record.link?.provider === "google_meet" &&
      (record.google?.startAt !== booking.startAt.toISOString() ||
        record.google?.endAt !== booking.endAt.toISOString())
    );
  }

  private returnPath(bookingId: string) {
    return `/booking/bookings/${encodeURIComponent(bookingId)}`;
  }
}
