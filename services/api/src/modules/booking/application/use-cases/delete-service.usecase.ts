import { ConflictException } from "@nestjs/common";
import type { UnitOfWorkPort, UseCaseContext } from "@corely/kernel";
import type { BookingRepositoryPort, ServiceRepositoryPort } from "../ports/booking-repo.ports";
import type { AuditPort } from "../../../../shared/ports/audit.port";
import {
  paidCoachingServiceLock,
  type PaidCoachingPolicyPort,
} from "../ports/paid-coaching-policy.port";

export class DeleteServiceOfferingUseCase {
  constructor(
    private readonly serviceRepo: ServiceRepositoryPort,
    private readonly audit: AuditPort,
    private readonly bookings: BookingRepositoryPort,
    private readonly paidCoaching: PaidCoachingPolicyPort,
    private readonly uow: UnitOfWorkPort
  ) {}

  async execute(serviceId: string, ctx: UseCaseContext): Promise<void> {
    const tenantId = ctx.tenantId!;
    await this.uow.withinTransaction(async (tx) => {
      await this.bookings.lockMutation(tenantId, paidCoachingServiceLock(serviceId), tx);
      const service = await this.serviceRepo.findById(serviceId, tenantId, tx);
      if (
        service?.workspaceId &&
        (await this.paidCoaching.get(tenantId, service.workspaceId, serviceId, tx))
      ) {
        throw new ConflictException(
          "Disable paid coaching to stop new bookings. Its service must be retained for existing bookings and payments."
        );
      }
      await this.serviceRepo.delete(serviceId, tenantId, tx);
      await this.audit.log(
        {
          tenantId,
          userId: ctx.userId ?? "system",
          action: "booking.service.deleted",
          entityType: "BookingServiceOffering",
          entityId: serviceId,
        },
        tx
      );
    });
  }
}
