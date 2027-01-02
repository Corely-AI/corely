import { ValidationFailedError } from "@corely/domain";
import { RequireTenant, type UseCaseContext, type UnitOfWorkPort } from "@corely/kernel";
import type { CreateClassGroupInput } from "@corely/contracts";
import type { ClassesRepositoryPort } from "../ports/classes-repository.port";
import type { AuditPort } from "../ports/audit.port";
import type { IdempotencyStoragePort } from "../ports/idempotency.port";
import type { IdGeneratorPort } from "../ports/id-generator.port";
import type { ClockPort } from "../ports/clock.port";
import { resolveTenantScope } from "../helpers/resolve-scope";
import { runKeyedWrite } from "../helpers/keyed-write";
import { assertCanCohortManage, assertCanClasses } from "../../policies/assert-can-classes";
import type { ClassGroupEntity } from "../../domain/entities/classes.entities";

@RequireTenant()
export class CreateClassGroupUseCase {
  private readonly actionKey = "classes.class-group.create";

  constructor(
    private readonly repo: ClassesRepositoryPort,
    private readonly audit: AuditPort,
    private readonly idempotency: IdempotencyStoragePort,
    private readonly idGenerator: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly uow: UnitOfWorkPort
  ) {}

  async execute(input: CreateClassGroupInput, ctx: UseCaseContext): Promise<ClassGroupEntity> {
    assertCanClasses(ctx, "classes.write");
    assertCanCohortManage(ctx);
    const { tenantId, workspaceId } = resolveTenantScope(ctx);

    if (!input.name?.trim()) {
      throw new ValidationFailedError("name is required", [
        { message: "name is required", members: ["name"] },
      ]);
    }

    return runKeyedWrite(
      { uow: this.uow, idempotency: this.idempotency },
      {
        actionKey: this.actionKey,
        tenantId,
        workspaceId,
        key: input.idempotencyKey,
        toJson: (result) => this.toJson(result),
        fromJson: (body) => this.fromJson(body),
        isOwn: (result) => result.workspaceId === workspaceId,
        write: async (tx) => {
          const now = this.clock.now();
          const group: ClassGroupEntity = {
            id: this.idGenerator.newId(),
            tenantId,
            workspaceId,
            name: input.name.trim(),
            subject: input.subject.trim(),
            level: input.level.trim(),
            defaultPricePerSession: input.defaultPricePerSession,
            currency: input.currency ?? "EUR",
            schedulePattern: (input.schedulePattern as Record<string, unknown>) ?? null,
            status: "ACTIVE",
            kind: input.kind ?? "COHORT",
            lifecycle: input.lifecycle ?? "DRAFT",
            startAt: input.startAt ? new Date(input.startAt) : null,
            endAt: input.endAt ? new Date(input.endAt) : null,
            timezone: input.timezone ?? "Europe/Berlin",
            capacity: input.capacity ?? null,
            waitlistEnabled: input.waitlistEnabled ?? false,
            deliveryMode: input.deliveryMode ?? "ONLINE",
            communityUrl: input.communityUrl ?? null,
            programId: input.programId ?? null,
            createdAt: now,
            updatedAt: now,
          };

          const created = await this.repo.createClassGroup(group, tx);

          await this.audit.log(
            {
              tenantId,
              userId: ctx.userId ?? "system",
              action: "classes.class-group.created",
              entityType: "ClassGroup",
              entityId: created.id,
              metadata: { name: created.name },
            },
            tx
          );

          return created;
        },
      }
    );
  }

  private toJson(group: ClassGroupEntity) {
    return {
      ...group,
      createdAt: group.createdAt.toISOString(),
      updatedAt: group.updatedAt.toISOString(),
    };
  }

  private fromJson(body: any): ClassGroupEntity {
    return {
      ...body,
      startAt: body.startAt ? new Date(body.startAt) : null,
      endAt: body.endAt ? new Date(body.endAt) : null,
      createdAt: new Date(body.createdAt),
      updatedAt: new Date(body.updatedAt),
    } as ClassGroupEntity;
  }
}
