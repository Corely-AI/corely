import { Inject, Injectable } from "@nestjs/common";
import {
  CreateMilestoneSchema,
  InitiativeVersionCommandSchema,
  OrderMilestonesSchema,
  UpdateMilestoneSchema,
  type InitiativeView,
} from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import {
  addMilestone,
  changeMilestone,
  orderMilestones,
  removeMilestone,
  setMilestoneReached,
  type MilestoneFields,
} from "../domain/milestones";
import { InitiativesUseCase } from "./initiatives.usecase";
import {
  INITIATIVES_REPOSITORY,
  type InitiativesRepositoryPort,
} from "./ports/initiatives-repository.port";

/** Ordered milestones inside an initiative; each change is a new initiative version. */
@Injectable()
export class MilestonesUseCase {
  constructor(
    private readonly initiatives: InitiativesUseCase,
    @Inject(INITIATIVES_REPOSITORY) private readonly repo: InitiativesRepositoryPort
  ) {}

  add(
    id: string,
    body: unknown,
    idempotencyKey: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version, ...input } = CreateMilestoneSchema.parse(body);
    return this.initiatives.change({
      ctx,
      idempotencyKey,
      id,
      version,
      action: "initiatives.milestone.added",
      input: ["milestone.add", input],
      apply: (current, context) => addMilestone(current, input as MilestoneFields, context),
    });
  }

  update(
    id: string,
    milestoneId: string,
    body: unknown,
    idempotencyKey: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version, ...input } = UpdateMilestoneSchema.parse(body);
    return this.initiatives.change({
      ctx,
      idempotencyKey,
      id,
      version,
      action: "initiatives.milestone.changed",
      input: ["milestone.update", milestoneId, input],
      apply: (current, context) =>
        changeMilestone(current, milestoneId, input as MilestoneFields, context),
    });
  }

  setReached(
    id: string,
    milestoneId: string,
    reached: boolean,
    body: unknown,
    idempotencyKey: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version } = InitiativeVersionCommandSchema.parse(body);
    return this.initiatives.change({
      ctx,
      idempotencyKey,
      id,
      version,
      action: reached ? "initiatives.milestone.reached" : "initiatives.milestone.reopened",
      input: ["milestone.reached", milestoneId, reached],
      apply: (current, context) => setMilestoneReached(current, milestoneId, reached, context),
    });
  }

  order(
    id: string,
    body: unknown,
    idempotencyKey: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version, milestoneIds } = OrderMilestonesSchema.parse(body);
    return this.initiatives.change({
      ctx,
      idempotencyKey,
      id,
      version,
      action: "initiatives.milestone.reordered",
      input: ["milestone.order", milestoneIds],
      apply: (current, context) => orderMilestones(current, milestoneIds, context),
    });
  }

  /** Removes the milestone and its links. The tasks themselves belong to Tasks and stay. */
  remove(
    id: string,
    milestoneId: string,
    body: unknown,
    idempotencyKey: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version } = InitiativeVersionCommandSchema.parse(body);
    return this.initiatives.change({
      ctx,
      idempotencyKey,
      id,
      version,
      action: "initiatives.milestone.removed",
      input: ["milestone.remove", milestoneId],
      apply: (current, context) => removeMilestone(current, milestoneId, context),
      also: async ({ scope }, tx) => {
        const links = await this.repo.listTaskLinks(scope, id, tx);
        await this.repo.removeTaskLinks(
          scope,
          links.filter((link) => link.milestoneId === milestoneId),
          tx
        );
      },
    });
  }
}
