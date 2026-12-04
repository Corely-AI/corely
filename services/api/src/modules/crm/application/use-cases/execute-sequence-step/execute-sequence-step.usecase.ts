import { Inject, Injectable } from "@nestjs/common";
import {
  AUDIT_PORT,
  BaseUseCase,
  err,
  ExternalServiceError,
  ok,
  OUTBOX_PORT,
  RequireTenant,
  Result,
  type AuditPort,
  type OutboxPort,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import { ACTIVITY_REPO_PORT, type ActivityRepoPort } from "../../ports/activity-repository.port";
import {
  ENROLLMENT_REPO_PORT,
  type EnrollmentRepoPort,
} from "../../ports/enrollment-repository.port";
import { ActivityEntity } from "../../../domain/activity.entity";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../../shared/ports/clock.port";
import {
  ID_GENERATOR_TOKEN,
  type IdGeneratorPort,
} from "../../../../../shared/ports/id-generator.port";
import { scheduleCrmSequenceStep } from "@/shared/infrastructure/worker/schedule-crm-sequence-step";
import { TenantEntitlementService } from "../../../../platform/public";

export type ExecuteSequenceStepInput = {
  enrollmentId: string;
  stepId: string;
  expectedRunAt?: string;
  checkpoint?: boolean;
  originalRunAt?: string;
  checkpointSequence?: number;
};

export type ExecuteSequenceStepOutput = {
  status: "executed" | "noop";
};

@Injectable()
@RequireTenant()
export class ExecuteSequenceStepUseCase extends BaseUseCase<
  ExecuteSequenceStepInput,
  ExecuteSequenceStepOutput
> {
  constructor(
    @Inject(ENROLLMENT_REPO_PORT) private readonly enrollmentRepo: EnrollmentRepoPort,
    @Inject(ACTIVITY_REPO_PORT) private readonly activityRepo: ActivityRepoPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "isAppEnabled">
  ) {
    super({});
  }

  protected async handle(
    input: ExecuteSequenceStepInput,
    ctx: UseCaseContext
  ): Promise<Result<ExecuteSequenceStepOutput, UseCaseError>> {
    const tenantId = ctx.tenantId;
    const enabled = await this.entitlements.isAppEnabled(tenantId, "crm");
    if (!enabled && !input.checkpoint) {
      return ok({ status: "noop" });
    }
    const enrollment = await this.enrollmentRepo.findById(tenantId, input.enrollmentId);
    if (!enrollment || enrollment.status !== "ACTIVE") {
      return ok({ status: "noop" });
    }

    const currentStep = enrollment.sequence.steps.find(
      (step) => step.stepOrder === enrollment.currentStepOrder
    );
    if (!currentStep) {
      if (!enabled) {
        return ok({ status: "noop" });
      }
      await this.enrollmentRepo.updateStatus(
        tenantId,
        enrollment.id,
        "COMPLETED",
        null,
        enrollment.currentStepOrder
      );
      return ok({ status: "noop" });
    }

    if (currentStep.id !== input.stepId) {
      return ok({ status: "noop" });
    }

    if (!enrollment.nextExecutionAt) {
      return ok({ status: "noop" });
    }

    const dueAt = enrollment.nextExecutionAt;
    if (input.expectedRunAt && Date.parse(input.expectedRunAt) !== dueAt.getTime()) {
      return ok({ status: "noop" });
    }
    if (
      input.checkpoint &&
      (!input.originalRunAt || Date.parse(input.originalRunAt) !== dueAt.getTime())
    ) {
      return ok({ status: "noop" });
    }

    const now = this.clock.now();
    if (dueAt.getTime() > now.getTime()) {
      if (input.checkpoint) {
        const scheduled = await scheduleCrmSequenceStep({
          tenantId,
          enrollmentId: enrollment.id,
          stepId: currentStep.id,
          runAt: dueAt,
          checkpointSequence: (input.checkpointSequence ?? 0) + 1,
          traceId: ctx.correlationId,
        });
        if (!scheduled) {
          return err(new ExternalServiceError("Could not reschedule the CRM sequence checkpoint"));
        }
      }
      return ok({ status: "noop" });
    }

    if (!enabled) {
      return ok({ status: "noop" });
    }

    const claimed = await this.enrollmentRepo.tryClaimForStepExecution({
      tenantId,
      id: enrollment.id,
      currentStepOrder: enrollment.currentStepOrder,
      expectedUpdatedAt: enrollment.updatedAt,
    });
    if (!claimed) {
      return ok({ status: "noop" });
    }

    const activityId = this.idGenerator.newId();
    const activityBase = {
      id: activityId,
      tenantId: enrollment.tenantId,
      subject: currentStep.templateSubject || "Sequence Step",
      body: currentStep.templateBody,
      partyId: enrollment.partyId || null,
      dealId: null,
      createdAt: now,
      createdByUserId: null,
    };

    if (currentStep.type === "EMAIL_AUTO") {
      const activity = ActivityEntity.create({
        ...activityBase,
        type: "COMMUNICATION",
        channelKey: "email",
        direction: "OUTBOUND",
        communicationStatus: "DRAFT",
        subject: activityBase.subject,
        metadata: { requiresMailboxApproval: true, scheduledBySequence: true },
      });
      await this.activityRepo.create(enrollment.tenantId, activity);
    } else if (currentStep.type === "EMAIL_MANUAL") {
      const activity = ActivityEntity.create({
        ...activityBase,
        type: "COMMUNICATION",
        channelKey: "email",
        direction: "OUTBOUND",
        communicationStatus: "DRAFT",
      });
      await this.activityRepo.create(enrollment.tenantId, activity);
    } else if (currentStep.type === "CALL") {
      const activity = ActivityEntity.create({
        ...activityBase,
        type: "TASK",
        subject: `Call: ${activityBase.subject}`,
        dueAt: now,
      });
      await this.activityRepo.create(enrollment.tenantId, activity);
    } else if (currentStep.type === "TASK") {
      const activity = ActivityEntity.create({
        ...activityBase,
        type: "TASK",
        dueAt: now,
      });
      await this.activityRepo.create(enrollment.tenantId, activity);
    }

    const nextStep = enrollment.sequence.steps.find(
      (step) => step.stepOrder === enrollment.currentStepOrder + 1
    );

    if (nextStep) {
      const nextRun = new Date(now);
      nextRun.setDate(nextRun.getDate() + nextStep.dayDelay);
      const advanced = await this.enrollmentRepo.updateStatus(
        tenantId,
        enrollment.id,
        "ACTIVE",
        nextRun,
        nextStep.stepOrder
      );
      if (advanced) {
        await scheduleCrmSequenceStep({
          tenantId: enrollment.tenantId,
          enrollmentId: enrollment.id,
          stepId: nextStep.id,
          runAt: nextRun,
          expectedRunAt: nextRun,
          traceId: ctx.correlationId,
        });
      }
    } else {
      await this.enrollmentRepo.updateStatus(
        tenantId,
        enrollment.id,
        "COMPLETED",
        null,
        enrollment.currentStepOrder
      );
    }

    await this.audit.log({
      tenantId: enrollment.tenantId,
      userId: "system",
      action: "crm.sequence.step.run",
      entityType: "sequenceEnrollment",
      entityId: enrollment.id,
      metadata: {
        stepOrder: currentStep.stepOrder,
        stepId: currentStep.id,
        stepType: currentStep.type,
      },
    });

    await this.outbox.enqueue({
      eventType: "crm.sequence.step.executed",
      tenantId: enrollment.tenantId,
      correlationId: ctx.correlationId,
      payload: {
        enrollmentId: enrollment.id,
        stepOrder: currentStep.stepOrder,
        stepType: currentStep.type,
      },
    });

    return ok({ status: "executed" });
  }
}
