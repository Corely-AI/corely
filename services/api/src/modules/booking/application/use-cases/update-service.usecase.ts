import type { UnitOfWorkPort, UseCaseContext } from "@corely/kernel";
import type { BookingRepositoryPort, ServiceRepositoryPort } from "../ports/booking-repo.ports";
import type { AuditPort } from "../../../../shared/ports/audit.port";
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { ResourceType } from "../../domain/booking.entities";
import {
  paidCoachingServiceLock,
  type PaidCoachingPolicyPort,
} from "../ports/paid-coaching-policy.port";
import type { BookingSourceAccess } from "./booking-source-access.usecase";

export interface UpdateServiceOfferingInput {
  serviceId: string;
  name?: string;
  description?: string | null;
  durationMinutes?: number;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  priceCents?: number | null;
  currency?: string | null;
  depositCents?: number | null;
  requiredResourceTypes?: ResourceType[];
  requiredTags?: string[];
  isActive?: boolean;
}

export class UpdateServiceOfferingUseCase {
  constructor(
    private readonly serviceRepo: ServiceRepositoryPort,
    private readonly audit: AuditPort,
    private readonly bookings: BookingRepositoryPort,
    private readonly paidCoaching: PaidCoachingPolicyPort,
    private readonly uow: UnitOfWorkPort,
    private readonly access: BookingSourceAccess
  ) {}

  async execute(input: UpdateServiceOfferingInput, ctx: UseCaseContext) {
    const tenantId = ctx.tenantId!;
    return this.uow.withinTransaction(async (tx) => {
      await this.bookings.lockMutation(tenantId, paidCoachingServiceLock(input.serviceId), tx);
      const service = await this.serviceRepo.findById(input.serviceId, tenantId, tx);
      if (!service) {
        throw new NotFoundException(`Service ${input.serviceId} not found`);
      }

      const policy =
        service.workspaceId &&
        (await this.paidCoaching.get(tenantId, service.workspaceId, service.id, tx));
      if (policy) {
        if (
          service.workspaceId !== ctx.workspaceId ||
          !(await this.access.canReadWorkspace(ctx, tx))
        ) {
          throw new ForbiddenException("Workspace Booking manager access required.");
        }
        if (input.isActive === true) {
          throw new ConflictException("Paid coaching services stay private in standard Booking.");
        }
      }

      service.update({
        name: input.name,
        description: input.description,
        durationMinutes: input.durationMinutes,
        bufferBeforeMinutes: input.bufferBeforeMinutes,
        bufferAfterMinutes: input.bufferAfterMinutes,
        priceCents: input.priceCents,
        currency: input.currency,
        depositCents: input.depositCents,
        requiredResourceTypes: input.requiredResourceTypes,
        requiredTags: input.requiredTags,
        isActive: input.isActive,
      });

      const updated = await this.serviceRepo.update(service, tx);
      await this.audit.log(
        {
          tenantId,
          userId: ctx.userId ?? "system",
          action: "booking.service.updated",
          entityType: "BookingServiceOffering",
          entityId: service.id,
          metadata: {},
        },
        tx
      );
      return updated;
    });
  }
}
