import {
  OpenBukReplacementInputSchema,
  OpenBukReplacementSchema,
  type OpenBukReplacement,
  type OpenBukCoverageQuery,
  type OpenBukStudio,
  type OpenBukReplacementInput,
} from "@corely/contracts";
import {
  CLOCK_PORT_TOKEN,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import type { BookingAllocation, BookingEntity } from "../../domain/booking.entities";
import { BOOKING_POLICIES, enforceBookingPolicy } from "../booking-policy";
import type { BookingPolicyRegistration } from "@corely/booking/extensions";
import { BOOKING_REPOSITORY, type BookingRepositoryPort } from "../ports/booking-repo.ports";
import {
  OPENBUK_REPOSITORY,
  type OpenBukRepositoryPort,
  type StudioScope,
} from "../ports/openbuk-repository.port";
import { OpenBukStudioUseCase } from "./openbuk-studio.usecase";
import { RescheduleBookingUseCase } from "./reschedule-booking.usecase";

type ManagedBooking = { scope: StudioScope; booking: BookingEntity; userId: string };
type AppointmentSource = {
  scope: StudioScope;
  booking: BookingEntity;
  allocation: BookingAllocation;
  serviceId: string;
};

@Injectable()
export class OpenBukAppointmentChangeUseCase {
  constructor(
    @Inject(BOOKING_REPOSITORY) private readonly bookings: BookingRepositoryPort,
    @Inject(OPENBUK_REPOSITORY) private readonly studioRepository: OpenBukRepositoryPort,
    private readonly studioApp: OpenBukStudioUseCase,
    @Inject(AuthorizeWorkspaceUseCase)
    private readonly authorize: Pick<AuthorizeWorkspaceUseCase, "execute">,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(BOOKING_POLICIES) private readonly policies: readonly BookingPolicyRegistration[],
    private readonly reschedule: RescheduleBookingUseCase
  ) {}

  async preview(input: OpenBukReplacementInput, ctx: UseCaseContext) {
    return this.check(OpenBukReplacementInputSchema.parse(input), ctx);
  }

  /** Internal collaboration with the reviewed notification workflow. */
  async customerMessageContext(scope: StudioScope, bookingId: string, tx?: TransactionContext) {
    const current = await this.currentCustomerBooking(scope, bookingId, tx);
    if (!current) {
      return null;
    }
    const { booking, recipient } = current;
    const allocation = booking.allocations[0];
    const selection =
      booking.serviceOfferingId && booking.allocations.length === 1 && allocation
        ? { serviceId: booking.serviceOfferingId, staffId: allocation.resourceId }
        : null;
    const studio = selection ? await this.studioRepository.studio(scope, tx, selection) : null;
    if (!studio) {
      return null;
    }
    return {
      bookingVersion: booking.updatedAt.toISOString(),
      recipient,
      reference: booking.referenceNumber ?? booking.id,
      startAt: booking.startAt.toISOString(),
      endAt: booking.endAt.toISOString(),
      timezone: studio.timezone,
      locale: studio.locale,
    };
  }

  async confirmationMessageContext(scope: StudioScope, bookingId: string, tx: TransactionContext) {
    const current = await this.currentCustomerBooking(scope, bookingId, tx);
    if (!current) {
      return null;
    }
    const { booking, recipient } = current;
    const snapshot = await this.studioRepository.snapshot(scope, bookingId, tx);
    if (!snapshot?.confirmationEmailRequested || !snapshot.locale) {
      return null;
    }
    return {
      bookingVersion: booking.updatedAt.toISOString(),
      recipient,
      reference: snapshot.reference,
      serviceName: snapshot.serviceName,
      startAt: booking.startAt.toISOString(),
      timezone: snapshot.timezone,
      locale: snapshot.locale,
    };
  }

  private async currentCustomerBooking(
    scope: StudioScope,
    bookingId: string,
    tx?: TransactionContext
  ) {
    if (tx) {
      await this.bookings.lockMutation(scope.tenantId, bookingId, tx);
    }
    const booking = await this.bookings.findById(bookingId, scope.tenantId, tx);
    if (
      !booking ||
      booking.workspaceId !== scope.workspaceId ||
      booking.status !== "CONFIRMED" ||
      booking.startAt <= this.clock.now() ||
      !booking.bookedByEmail
    ) {
      return null;
    }
    return { booking, recipient: booking.bookedByEmail.trim() };
  }

  /** Called by the owning review workflow inside its apply transaction. */
  async applyReviewed(
    approved: OpenBukReplacement,
    idempotencyKey: string,
    ctx: UseCaseContext,
    tx: TransactionContext,
    expiresAt?: string
  ) {
    const expected = OpenBukReplacementSchema.parse(approved);
    const cover =
      expected.current.resourceId !== expected.replacement.resourceId
        ? { from: expected.current.resourceId, to: expected.replacement.resourceId }
        : undefined;
    const actual = await this.check(
      {
        bookingId: expected.bookingId,
        startAt: expected.replacement.startAt,
        absenceVersion: expected.absenceVersion,
      },
      ctx,
      tx,
      cover?.to
    );
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new ConflictException("Booking:ReviewStale");
    }
    if (expiresAt && Date.parse(expiresAt) <= this.clock.now().getTime()) {
      throw new ConflictException("Booking:ReviewExpired");
    }
    const changed = await this.reschedule.executeInTransaction(
      {
        bookingId: actual.bookingId,
        startAt: new Date(actual.replacement.startAt),
        endAt: new Date(actual.replacement.endAt),
        idempotencyKey,
      },
      ctx,
      tx,
      cover
    );
    if (cover) {
      await this.studioRepository.updateAppointmentStaff(
        { tenantId: changed.tenantId, workspaceId: changed.workspaceId! },
        changed.id,
        actual.replacement.resourceName,
        tx
      );
    }
    return {
      bookingId: changed.id,
      version: changed.updatedAt.toISOString(),
      appointment: actual.replacement,
    };
  }

  private async managedBooking(bookingId: string, ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new BadRequestException("An authenticated studio workspace is required");
    }
    const scope = { tenantId, workspaceId };
    await this.authorize.execute({ ...scope, userId, manage: true }, tx);
    if (tx) {
      await this.studioRepository.lock(scope, `openbuk:${workspaceId}`, tx);
      await this.bookings.lockMutation(tenantId, bookingId, tx);
    }
    const booking = await this.bookings.findById(bookingId, tenantId, tx);
    if (!booking || booking.workspaceId !== workspaceId) {
      throw new NotFoundException("Booking not found");
    }
    return { scope, booking, userId };
  }

  private async replacementSource(
    bookingId: string,
    ctx: UseCaseContext,
    tx?: TransactionContext,
    targetId?: string
  ) {
    const current = await this.managedBooking(bookingId, ctx, tx);
    if (current.booking.startAt <= this.clock.now()) {
      throw new ConflictException("Booking:ReplacementUnsupported");
    }
    return this.confirmedSource(current, tx, targetId);
  }

  private async confirmedSource(
    { scope, booking, userId }: ManagedBooking,
    tx?: TransactionContext,
    targetId?: string
  ): Promise<AppointmentSource> {
    const allocation = booking.allocations[0];
    if (
      !allocation ||
      booking.allocations.length !== 1 ||
      !booking.serviceOfferingId ||
      booking.status !== "CONFIRMED"
    ) {
      throw new ConflictException("Booking:ReplacementUnsupported");
    }
    if (tx) {
      const resources = new Set([allocation.resourceId, targetId ?? allocation.resourceId]);
      for (const id of [...resources].sort()) {
        await this.studioRepository.lock(scope, id, tx);
      }
      await this.authorize.execute({ ...scope, userId, manage: true }, tx);
    }
    return { scope, booking, allocation, serviceId: booking.serviceOfferingId };
  }

  private async verifyConflict(
    source: AppointmentSource,
    version: string,
    tx?: TransactionContext
  ) {
    const { scope, booking, allocation } = source;
    await this.studioApp.assertAbsence(
      scope,
      {
        id: booking.id,
        resourceId: allocation.resourceId,
        startAt: booking.startAt.toISOString(),
        endAt: booking.endAt.toISOString(),
      },
      version,
      tx
    );
  }

  async assertCancellation(
    input: OpenBukCoverageQuery,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const current = await this.managedBooking(input.bookingId, ctx, tx);
    // CancelBooking returns the committed result before checking the pre-cancel version.
    if (current.booking.status === "CANCELLED") {
      return;
    }
    const source = await this.confirmedSource(current, tx);
    if (source.booking.updatedAt.toISOString() !== input.version) {
      throw new ConflictException("Booking:ReviewStale");
    }
    await this.verifyConflict(source, input.absenceVersion, tx);
  }

  private async roster(source: AppointmentSource, tx?: TransactionContext) {
    const roster = await this.studioRepository.appointmentRoster(
      source.scope,
      { serviceId: source.serviceId, staffId: source.allocation.resourceId },
      tx
    );
    if (!roster) {
      throw new ConflictException("Booking:ReviewStale");
    }
    return roster;
  }

  async coverage(input: OpenBukCoverageQuery, ctx: UseCaseContext) {
    const source = await this.replacementSource(input.bookingId, ctx);
    if (source.booking.updatedAt.toISOString() !== input.version) {
      throw new ConflictException("Booking:ReviewStale");
    }
    await this.verifyConflict(source, input.absenceVersion);
    const { original, eligible } = await this.roster(source);
    const options: OpenBukReplacement[] = [];
    for (const member of eligible) {
      if (member.staffId === source.allocation.resourceId) {
        continue;
      }
      try {
        options.push(
          await this.replacement(
            source,
            {
              bookingId: input.bookingId,
              startAt: source.booking.startAt.toISOString(),
              absenceVersion: input.absenceVersion,
            },
            original,
            member
          )
        );
      } catch (error) {
        if (
          error instanceof NotFoundException ||
          (error instanceof ConflictException && error.message === "Booking:SlotUnavailable")
        ) {
          continue;
        }
        throw error;
      }
    }
    return options;
  }

  private async check(
    input: OpenBukReplacementInput,
    ctx: UseCaseContext,
    tx?: TransactionContext,
    targetId?: string
  ) {
    const source = await this.replacementSource(input.bookingId, ctx, tx, targetId);
    if (input.absenceVersion) {
      await this.verifyConflict(source, input.absenceVersion, tx);
    }
    if (targetId && (!input.absenceVersion || targetId === source.allocation.resourceId)) {
      throw new ConflictException("Booking:ReviewStale");
    }
    const { original, eligible } = await this.roster(source, tx);
    const replacement = eligible.find((pair) => pair.staffId === (targetId ?? original.staffId));
    if (!replacement) {
      throw new ConflictException("Booking:ReviewStale");
    }
    return this.replacement(source, input, original, replacement, tx);
  }

  private async replacement(
    source: AppointmentSource,
    input: OpenBukReplacementInput,
    original: OpenBukStudio,
    studio: OpenBukStudio,
    tx?: TransactionContext
  ): Promise<OpenBukReplacement> {
    const { scope, booking, allocation } = source;
    const covering = original.staffId !== studio.staffId;
    const now = this.clock.now();
    // Existing appointments with changed studio rules require the full booking
    // management path. A replacement here retains the service and its buffers.
    const duration = booking.endAt.getTime() - booking.startAt.getTime();
    const bufferBefore = booking.startAt.getTime() - allocation.startAt.getTime();
    const bufferAfter = allocation.endAt.getTime() - booking.endAt.getTime();
    if (
      duration !== studio.durationMinutes * 60_000 ||
      bufferBefore !== studio.bufferBeforeMinutes * 60_000 ||
      bufferAfter !== studio.bufferAfterMinutes * 60_000
    ) {
      throw new ConflictException("Booking:ReplacementUnsupported");
    }

    const start = new Date(input.startAt);
    const sameTime = start.getTime() === booking.startAt.getTime();
    if (covering && !sameTime) {
      throw new ConflictException("Booking:ReviewStale");
    }
    if (!covering && sameTime) {
      throw new BadRequestException("Select a different appointment time");
    }
    // Cover keeps the guest's confirmed time, so only a time change needs advance notice.
    const slot = await this.studioApp.replacementSlot(
      scope,
      covering ? { ...studio, minimumNoticeMinutes: 0 } : studio,
      booking.id,
      start,
      tx
    );
    enforceBookingPolicy(this.policies, scope, start, new Date(slot.endAt), now);
    return OpenBukReplacementSchema.parse({
      bookingId: booking.id,
      reference: booking.referenceNumber ?? booking.id,
      version: booking.updatedAt.toISOString(),
      timezone: original.timezone,
      ...(input.absenceVersion && { absenceVersion: input.absenceVersion }),
      current: {
        startAt: booking.startAt.toISOString(),
        endAt: booking.endAt.toISOString(),
        resourceId: original.staffId,
        resourceName: original.staffName,
      },
      replacement: { ...slot, resourceId: studio.staffId, resourceName: studio.staffName },
    });
  }
}
