import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { DealSavedView, SaveDealView, DeleteDealView } from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import { DEAL_VIEW_REPO, type DealViewRepository } from "../ports/deal-view-repository.port";

@Injectable()
export class DealViewsService {
  constructor(
    @Inject(DEAL_VIEW_REPO) private readonly views: DealViewRepository,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  private scope(visibility: "PERSONAL" | "SHARED", ctx: UseCaseContext) {
    if (!ctx.tenantId || !ctx.userId) {
      throw new ForbiddenError("Authenticated tenant scope required");
    }
    return visibility === "SHARED" ? "deal-views:shared" : `deal-views:user:${ctx.userId}`;
  }
  async list(ctx: UseCaseContext) {
    const [personal, shared] = await Promise.all([
      this.views.read(ctx.tenantId, this.scope("PERSONAL", ctx)),
      this.views.read(ctx.tenantId, this.scope("SHARED", ctx)),
    ]);
    return {
      items: [...personal, ...shared].sort(
        (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
      ),
    };
  }
  async save(input: SaveDealView, canShare: boolean, ctx: UseCaseContext) {
    return this.mutate(input.id, input, canShare, ctx);
  }
  async remove(id: string, input: DeleteDealView, canShare: boolean, ctx: UseCaseContext) {
    return this.mutate(id, input, canShare, ctx);
  }
  private async mutate(
    id: string,
    input: SaveDealView | DeleteDealView,
    canShare: boolean,
    ctx: UseCaseContext
  ) {
    const scope = this.scope(input.visibility, ctx);
    if (input.visibility === "SHARED" && !canShare) {
      throw new ForbiddenError("Shared views require crm.views.manage");
    }
    const { idempotencyKey, ...fields } = input;
    return this.commands.runTransactional(
      JSON.stringify(["crm.deal-view", ctx.tenantId, ctx.userId, idempotencyKey]),
      async (tx) => {
        await this.views.lock(ctx.tenantId, scope, tx);
        const collection = await this.views.read(ctx.tenantId, scope, tx);
        const current = collection.find((view) => view.id === id);
        if (!current && input.expectedVersion !== 0) {
          throw new NotFoundError("View not found");
        }
        if ((current?.version ?? 0) !== input.expectedVersion) {
          throw new ConflictError("The view changed. Reload and retry.");
        }
        const removing = !("state" in input);
        if (removing && !current) {
          throw new NotFoundError("View not found");
        }
        if (!removing && !current && collection.length >= 100) {
          throw new ValidationError("The view limit is 100 per scope");
        }
        if (removing) {
          await this.views.retire(ctx.tenantId, scope, id, tx);
        } else if (!current && (await this.views.isRetired(ctx.tenantId, scope, id, tx))) {
          throw new ConflictError("This view ID has been retired. Create a view with a new ID.");
        }
        const saved: DealSavedView | null =
          "state" in input
            ? {
                id,
                name: input.name,
                visibility: input.visibility,
                ownerUserId: current?.ownerUserId ?? ctx.userId!,
                version: (current?.version ?? 0) + 1,
                state: input.state,
                updatedAt: new Date().toISOString(),
              }
            : null;
        const remaining = collection.filter((view) => view.id !== id);
        await this.views.write(ctx.tenantId, scope, saved ? [...remaining, saved] : remaining, tx);
        const action = removing ? "crm.deal-view.deleted" : "crm.deal-view.saved";
        const metadata = {
          visibility: input.visibility,
          version: saved?.version ?? current?.version,
        };
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId!,
            action,
            entityType: "crm.deal-view",
            entityId: id,
            metadata,
          },
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId: ctx.tenantId,
            eventType: action,
            payload: { viewId: id, ...metadata },
          },
          tx
        );
        return saved;
      },
      createHash("sha256")
        .update(JSON.stringify({ id, ...fields }))
        .digest("hex")
    );
  }
}
