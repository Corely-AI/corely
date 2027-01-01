import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  PaidCoachingServiceSnapshotSchema,
  type ApprovedPaidCoachingPolicy,
  type PaidCoachingPolicy,
  type PaidCoachingServiceSnapshot,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type ClockPort,
  UNIT_OF_WORK,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { GetPublishedSingleSignerTemplateUseCase } from "../../../sign/public";
import type { BookingResource, ServiceOffering } from "../../domain/booking.entities";
import {
  PAID_COACHING_POLICY_STORE,
  paidCoachingServiceLock,
  type PaidCoachingPolicyPort,
} from "../ports/paid-coaching-policy.port";
import {
  BOOKING_REPOSITORY,
  HOLD_REPOSITORY,
  type HoldRepositoryPort,
  RESOURCE_REPOSITORY,
  SERVICE_REPOSITORY,
  type BookingRepositoryPort,
  type ResourceRepositoryPort,
  type ServiceRepositoryPort,
} from "../ports/booking-repo.ports";
import { BookingSourceAccess } from "./booking-source-access.usecase";

const eligibleResource = (
  service: ServiceOffering,
  resource: BookingResource | null
): resource is BookingResource =>
  Boolean(
    resource?.isActive &&
    resource.workspaceId === service.workspaceId &&
    resource.type === "STAFF" &&
    service.requiredResourceTypes.every((type) => type === "STAFF") &&
    service.requiredTags.every((tag) => resource.tags.includes(tag))
  );

const snapshot = (service: ServiceOffering, policy: ApprovedPaidCoachingPolicy) =>
  PaidCoachingServiceSnapshotSchema.safeParse({
    ...policy,
    serviceId: service.id,
    serviceName: service.name,
    priceCents: service.priceCents,
    currency: service.currency?.toUpperCase(),
    durationMinutes: service.durationMinutes,
    bufferBeforeMinutes: service.bufferBeforeMinutes,
    bufferAfterMinutes: service.bufferAfterMinutes,
  });

@Injectable()
export class GetPaidCoachingServiceUseCase {
  constructor(
    @Inject(SERVICE_REPOSITORY) private readonly services: ServiceRepositoryPort,
    @Inject(RESOURCE_REPOSITORY) private readonly resources: ResourceRepositoryPort,
    @Inject(PAID_COACHING_POLICY_STORE) private readonly policies: PaidCoachingPolicyPort,
    @Inject(BOOKING_REPOSITORY) private readonly bookings: BookingRepositoryPort
  ) {}

  async lockForCheckout(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx: TransactionContext
  ) {
    await this.bookings.lockMutation(tenantId, paidCoachingServiceLock(serviceId), tx);
    return this.execute(tenantId, workspaceId, serviceId, tx);
  }

  /** Read live, so switching the assistant off also applies to existing clients. */
  async offersClientAssistant(tenantId: string, workspaceId: string, serviceId: string) {
    const policy = await this.policies.get(tenantId, workspaceId, serviceId);
    return policy?.clientAssistant === true;
  }

  async execute(
    tenantId: string,
    workspaceId: string,
    serviceId: string,
    tx?: TransactionContext
  ): Promise<PaidCoachingServiceSnapshot | null> {
    const [service, policy] = await Promise.all([
      this.services.findById(serviceId, tenantId, tx),
      this.policies.get(tenantId, workspaceId, serviceId, tx),
    ]);
    if (
      !service ||
      service.workspaceId !== workspaceId ||
      service.isActive ||
      !policy?.autoSendAfterPayment
    ) {
      return null;
    }
    const resource = await this.resources.findById(policy.resourceId, tenantId, tx);
    const result = snapshot(service, policy);
    return result.success && eligibleResource(service, resource) ? result.data : null;
  }
}

@Injectable()
export class ManagePaidCoachingServiceUseCase {
  constructor(
    @Inject(SERVICE_REPOSITORY) private readonly services: ServiceRepositoryPort,
    @Inject(RESOURCE_REPOSITORY) private readonly resources: ResourceRepositoryPort,
    @Inject(BOOKING_REPOSITORY) private readonly bookings: BookingRepositoryPort,
    @Inject(PAID_COACHING_POLICY_STORE) private readonly policies: PaidCoachingPolicyPort,
    private readonly access: BookingSourceAccess,
    private readonly signTemplates: GetPublishedSingleSignerTemplateUseCase,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(HOLD_REPOSITORY) private readonly holds: HoldRepositoryPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly env: EnvService
  ) {}

  get appointmentPreparationEnabled() {
    return this.env.COACHING_APPOINTMENT_PREP_ENABLED;
  }

  async get(context: UseCaseContext, serviceId: string) {
    const service = await this.requireService(context, serviceId);
    return this.policies.get(service.tenantId, service.workspaceId, serviceId);
  }

  async put(context: UseCaseContext, serviceId: string, policy: PaidCoachingPolicy) {
    return this.uow.withinTransaction(async (tx) => {
      const current = await this.requireService(context, serviceId, tx);
      await this.bookings.lockMutation(current.tenantId, paidCoachingServiceLock(serviceId), tx);
      const service = await this.requireService(context, serviceId, tx);
      const { tenantId, workspaceId } = service;
      if (service.isActive) {
        throw new ConflictException("Make the service private before configuring paid coaching.");
      }
      if (!this.appointmentPreparationEnabled && policy.prep && !policy.prep.meetingUrl) {
        throw new ConflictException("Enter an HTTPS meeting URL for the preparation form.");
      }
      const resource = await this.resources.findById(policy.resourceId, tenantId, tx);
      if (!eligibleResource(service, resource)) {
        throw new ConflictException("Select eligible active staff from this workspace.");
      }
      const prior = await this.policies.get(tenantId, workspaceId, serviceId, tx);
      const actorId = context.userId;
      if (!actorId) {
        throw new ForbiddenException();
      }
      const { roleId } = await this.signTemplates.execute(
        context,
        policy.signTemplateId,
        policy.signTemplateRevision,
        tx
      );
      const approved = {
        ...policy,
        signTemplateId: policy.signTemplateId.toLowerCase(),
        signRoleId: roleId,
        approvedByUserId: actorId,
        coachUserId: prior?.coachUserId ?? actorId,
      };
      if (!snapshot(service, approved).success) {
        throw new ConflictException(
          "Set a positive price and a three-letter currency on the service."
        );
      }

      if (JSON.stringify(prior) === JSON.stringify(approved)) {
        return approved;
      }
      await this.policies.set(tenantId, workspaceId, serviceId, approved, tx);
      await this.audit.log(
        {
          tenantId,
          userId: actorId,
          action: "booking.service.paid_coaching_configured",
          entityType: "BookingServiceOffering",
          entityId: serviceId,
          metadata: {
            workspaceId,
            resourceId: policy.resourceId,
            signTemplateId: approved.signTemplateId,
            signTemplateRevision: approved.signTemplateRevision,
            autoSendAfterPayment: approved.autoSendAfterPayment,
          },
        },
        tx
      );
      return approved;
    });
  }

  async restoreStandard(context: UseCaseContext, serviceId: string): Promise<null> {
    return this.uow.withinTransaction(async (tx) => {
      const current = await this.requireService(context, serviceId, tx);
      await this.bookings.lockMutation(current.tenantId, paidCoachingServiceLock(serviceId), tx);
      const { tenantId, workspaceId } = await this.requireService(context, serviceId, tx);
      const actorId = context.userId;
      if (!actorId) {
        throw new ForbiddenException();
      }
      if (!(await this.policies.get(tenantId, workspaceId, serviceId, tx))) {
        return null;
      }
      if (
        await this.holds.hasActiveForService(tenantId, workspaceId, serviceId, this.clock.now(), tx)
      ) {
        throw new ConflictException(
          "PaidCoaching:ActiveReservations",
          "Wait until pending reservations are confirmed, cancelled or expire before restoring standard booking."
        );
      }
      await this.policies.restoreStandard(tenantId, workspaceId, serviceId, tx);
      await this.audit.log(
        {
          tenantId,
          userId: actorId,
          action: "booking.service.paid_coaching_restored",
          entityType: "BookingServiceOffering",
          entityId: serviceId,
          metadata: { workspaceId },
        },
        tx
      );
      return null;
    });
  }

  private async requireService(
    context: UseCaseContext,
    serviceId: string,
    tx?: TransactionContext
  ): Promise<ServiceOffering & { workspaceId: string }> {
    const { tenantId, workspaceId } = context;
    if (!tenantId || !workspaceId || !(await this.access.canReadWorkspace(context, tx))) {
      throw new ForbiddenException("Workspace Booking manager access required.");
    }
    const service = await this.services.findById(serviceId, tenantId, tx);
    if (!service || service.workspaceId !== workspaceId) {
      throw new NotFoundException("Booking service not found in this workspace.");
    }
    return Object.assign(service, { workspaceId });
  }
}
