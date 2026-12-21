import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import { CLOCK_PORT_TOKEN, type ClockPort, type TransactionContext } from "@corely/kernel";
import {
  BOOKING_REPOSITORY,
  type BookingRepositoryPort,
} from "../../application/ports/booking-repo.ports";
import { paidCoachingServiceLock } from "../../application/ports/paid-coaching-policy.port";
import { BookingHold } from "../../domain/booking.entities";
import { PrismaHoldRepoAdapter } from "./prisma-hold-repo.adapter";

interface CoachingHoldScope {
  tenantId: string;
  workspaceId: string;
  holdId: string;
}

interface ReserveCoachingSlot extends CoachingHoldScope {
  startAt: Date;
  endAt: Date;
  expiresAt: Date;
  serviceOfferingId: string;
  resourceId: string;
  clientPartyId: string;
  clientName: string;
  clientEmail: string;
}

@Injectable()
export class CoachingBookingHolds {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    private readonly holds: PrismaHoldRepoAdapter,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(BOOKING_REPOSITORY) private readonly bookings: BookingRepositoryPort
  ) {}

  async create(input: ReserveCoachingSlot, transaction: TransactionContext) {
    const now = this.clock.now();
    if (
      !(now < input.expiresAt && input.expiresAt < input.startAt && input.startAt < input.endAt)
    ) {
      throw new Error("Invalid paid booking hold interval");
    }
    const hold = new BookingHold(
      input.holdId,
      input.tenantId,
      input.workspaceId,
      "ACTIVE",
      input.startAt,
      input.endAt,
      input.serviceOfferingId,
      [input.resourceId],
      input.expiresAt,
      input.clientPartyId,
      input.clientName,
      input.clientEmail,
      null,
      null,
      null,
      now
    );
    const saved = await this.holds.create(hold, transaction, "private-coaching");
    await this.storage.set({ ...this.key(input), value: true }, transaction);
    return saved;
  }

  async get(scope: CoachingHoldScope, transaction?: TransactionContext) {
    if (!(await this.storage.get(this.key(scope), transaction))) {
      return null;
    }
    return getPrismaClient(this.prisma, transaction).bookingHold.findFirst({
      where: this.where(scope),
      select: {
        id: true,
        status: true,
        serviceOfferingId: true,
        startAt: true,
        endAt: true,
        expiresAt: true,
        bookedByPartyId: true,
        bookedByName: true,
        bookedByEmail: true,
        confirmedBookingId: true,
      },
    });
  }

  async getConfirmedBooking(scope: CoachingHoldScope, transaction?: TransactionContext) {
    const hold = await this.get(scope, transaction);
    if (hold?.status !== "CONFIRMED" || !hold.confirmedBookingId) {
      return null;
    }
    return getPrismaClient(this.prisma, transaction).booking.findFirst({
      where: {
        id: hold.confirmedBookingId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        holdId: scope.holdId,
        status: "CONFIRMED",
      },
      select: { id: true, startAt: true, endAt: true },
    });
  }

  async getConfirmedHoldForBooking(scope: {
    tenantId: string;
    workspaceId: string;
    bookingId: string;
  }) {
    const booking = await this.bookings.findById(scope.bookingId, scope.tenantId);
    if (
      booking?.workspaceId !== scope.workspaceId ||
      !booking.holdId ||
      booking.status !== "CONFIRMED"
    ) {
      return null;
    }
    const hold = await this.get({ ...scope, holdId: booking.holdId });
    return hold?.status === "CONFIRMED" && hold.confirmedBookingId === booking.id ? hold : null;
  }

  async lockConfirmedAppointment(scope: CoachingHoldScope, tx: TransactionContext) {
    const hold = await this.get(scope, tx);
    if (hold?.status !== "CONFIRMED" || !hold.confirmedBookingId) {
      return null;
    }
    await this.bookings.lockMutation(scope.tenantId, hold.confirmedBookingId, tx);
    const booking = await this.getConfirmedBooking(scope, tx);
    return booking ? { hold, booking } : null;
  }

  async listAppointments(
    scope: {
      tenantId: string;
      workspaceId: string;
      clientPartyId?: string;
      holdIds: string[];
    },
    tx?: TransactionContext
  ) {
    if (!scope.holdIds.length) {
      return [];
    }
    const { tenantId, moduleId, scope: namespace } = this.key({ ...scope, holdId: "" });
    const markers = await this.storage.list({
      tenantId,
      moduleId,
      scope: namespace,
      keys: scope.holdIds,
    });
    if (!markers.length) {
      return [];
    }
    const holds = await getPrismaClient(this.prisma, tx).bookingHold.findMany({
      where: {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        ...(scope.clientPartyId === undefined ? {} : { bookedByPartyId: scope.clientPartyId }),
        id: { in: markers.map(({ key }) => key) },
      },
      select: {
        id: true,
        status: true,
        startAt: true,
        endAt: true,
        expiresAt: true,
        confirmedBookingId: true,
        confirmedBookings: {
          where: {
            tenantId: scope.tenantId,
            workspaceId: scope.workspaceId,
            ...(scope.clientPartyId === undefined ? {} : { bookedByPartyId: scope.clientPartyId }),
          },
          select: { id: true, status: true, startAt: true, endAt: true },
        },
      },
    });
    return holds.map(({ confirmedBookings, ...hold }) => ({
      ...hold,
      booking: confirmedBookings.find(({ id }) => id === hold.confirmedBookingId) ?? null,
    }));
  }

  async extend(scope: CoachingHoldScope, expiresAt: Date, transaction: TransactionContext) {
    const hold = await this.get(scope, transaction);
    if (!hold?.serviceOfferingId) {
      return false;
    }
    await this.bookings.lockMutation(
      scope.tenantId,
      paidCoachingServiceLock(hold.serviceOfferingId),
      transaction
    );
    const now = this.clock.now();
    const result = await getPrismaClient(this.prisma, transaction).bookingHold.updateMany({
      where: {
        ...this.where(scope),
        status: "ACTIVE",
        expiresAt: { gt: now, lt: expiresAt },
        startAt: { gt: expiresAt },
      },
      data: { expiresAt },
    });
    return result.count === 1;
  }

  async cancel(scope: CoachingHoldScope, transaction: TransactionContext) {
    if (!(await this.storage.get(this.key(scope), transaction))) {
      return false;
    }
    const result = await getPrismaClient(this.prisma, transaction).bookingHold.updateMany({
      where: { ...this.where(scope), status: "ACTIVE" },
      data: { status: "CANCELLED" },
    });
    return result.count === 1;
  }

  private where({ tenantId, workspaceId, holdId }: CoachingHoldScope) {
    return { tenantId, workspaceId, id: holdId };
  }

  private key({ tenantId, workspaceId, holdId }: CoachingHoldScope) {
    return {
      tenantId,
      moduleId: "booking",
      scope: "workspace:" + workspaceId + ":coaching-holds",
      key: holdId,
    };
  }
}
