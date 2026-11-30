import { Inject, Injectable } from "@nestjs/common";
import type { ClockPort, TransactionContext, UseCaseContext } from "@corely/kernel";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import type { OpenBukAppointment } from "@corely/contracts";
import { BOOKING_REPOSITORY, type BookingRepositoryPort } from "../ports/booking-repo.ports";
import {
  OPENBUK_REPOSITORY,
  type OpenBukRepositoryPort,
  type StudioScope,
} from "../ports/openbuk-repository.port";
import { BookingSourceAccess } from "./booking-source-access.usecase";

@Injectable()
export class AppointmentBillingSource {
  constructor(
    @Inject(BOOKING_REPOSITORY) private readonly bookings: BookingRepositoryPort,
    @Inject(OPENBUK_REPOSITORY) private readonly openBuk: OpenBukRepositoryPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(BookingSourceAccess)
    private readonly access: Pick<BookingSourceAccess, "canReadWorkspace">
  ) {}

  canRead(ctx: UseCaseContext, tx?: TransactionContext) {
    return this.access.canReadWorkspace(ctx, tx);
  }

  async list(scope: StudioScope, day: string, ctx: UseCaseContext) {
    if (
      scope.tenantId !== ctx.tenantId ||
      scope.workspaceId !== ctx.workspaceId ||
      !(await this.canRead(ctx))
    ) {
      return [];
    }
    const elapsed = this.clock.now().getTime();
    return (await this.openBuk.appointments(scope, day, { snapshottedOnly: true })).flatMap(
      (appointment) => {
        const {
          id,
          version,
          reference,
          serviceName,
          customerName,
          startAt,
          endAt,
          timezone,
          currency,
          priceCents,
        } = appointment;
        if (
          !version ||
          !serviceName ||
          priceCents <= 0 ||
          !this.eligible(appointment.status, Date.parse(endAt), elapsed)
        ) {
          return [];
        }
        return [
          {
            id,
            version,
            reference,
            serviceName,
            customerName,
            startAt,
            timezone,
            currency,
            bookedPriceCents: priceCents,
          },
        ];
      }
    );
  }

  async read(id: string, ctx: UseCaseContext, tx?: TransactionContext) {
    if (!(await this.canRead(ctx, tx)) || !ctx.tenantId || !ctx.workspaceId) {
      return null;
    }
    return this.load({ tenantId: ctx.tenantId, workspaceId: ctx.workspaceId }, id, tx);
  }

  // Invoice issuance checks the already reviewed source without disclosing Booking data.
  async matchesReviewedVersion(
    scope: StudioScope,
    id: string,
    version: string,
    tx: TransactionContext
  ) {
    const source = await this.load(scope, id, tx);
    return source?.version === version;
  }

  private async load(scope: StudioScope, id: string, tx?: TransactionContext) {
    if (tx) {
      await this.bookings.lockMutation(scope.tenantId, id, tx);
    }
    const booking = await this.bookings.findById(id, scope.tenantId, tx);
    if (
      booking?.workspaceId !== scope.workspaceId ||
      !this.eligible(booking.status, booking.endAt.getTime(), this.clock.now().getTime())
    ) {
      return null;
    }
    const receipt = await this.openBuk.snapshot(scope, id, tx);
    if (!receipt || receipt.priceCents <= 0) {
      return null;
    }
    return {
      id,
      version: booking.updatedAt.toISOString(),
      customerPartyId: booking.bookedByPartyId,
      reference: receipt.reference,
      serviceName: receipt.serviceName,
      startAt: booking.startAt,
      timezone: receipt.timezone,
      currency: receipt.currency,
    };
  }

  private eligible(status: OpenBukAppointment["status"], end: number, now: number) {
    return (status === "COMPLETED" || status === "CONFIRMED") && end <= now;
  }
}
