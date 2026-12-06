import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import {
  ConfigureOperationalRequestRouteSchema,
  OperationalRequestKindSchema,
  type OperationalRequestKind,
} from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import type { RequestCore } from "./request-core";
import { digest, idKeySchema } from "./request-support";

/** Reviewer routing per request kind (one approval policy per kind and workspace). */
export class RequestRoutingFlow {
  constructor(private readonly core: RequestCore) {}

  async routes(ctx: UseCaseContext) {
    const auth = await this.core.authorize(ctx);
    if (!auth.can("requests.routing.manage")) {
      throw new ForbiddenException("Request routing management required");
    }
    return Promise.all(
      OperationalRequestKindSchema.options.map(async (kind) => {
        const policyId = await this.core.repo.route(auth.scope, kind);
        return {
          kind,
          reviewerUserId: policyId ? await this.core.reviewerForPolicy(auth.scope, policyId) : null,
        };
      })
    );
  }

  configureRoute(kind: unknown, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    return this.writeRoute(
      OperationalRequestKindSchema.parse(kind),
      ConfigureOperationalRequestRouteSchema.parse(raw).reviewerUserId,
      idKeySchema.parse(key),
      ctx
    );
  }

  private async writeRoute(
    kind: OperationalRequestKind,
    reviewerUserId: string,
    key: string,
    ctx: UseCaseContext
  ) {
    const { repo, deps } = this.core;
    const initial = await this.core.authorize(ctx);
    return repo.transaction(initial.scope, async (tx) => {
      const auth = await this.core.authorize(ctx, tx);
      if (!auth.can("requests.routing.manage")) {
        throw new ForbiddenException("Request routing management required");
      }
      const commandKey = digest([auth.userId, key]);
      const fingerprint = digest([kind, reviewerUserId]);
      const replay = await repo.routeReplay(auth.scope, commandKey, tx);
      if (replay) {
        if (fingerprint !== replay.fingerprint) {
          throw new ConflictException(
            "The idempotency key is already used for another routing change"
          );
        }
        return replay.route;
      }
      const route = { kind, reviewerUserId };
      if (!(await this.core.canReview(auth.scope, reviewerUserId, tx))) {
        throw new BadRequestException(
          "The reviewer must have request review permission in the workspace"
        );
      }
      const current = await repo.route(auth.scope, kind, tx);
      if (
        current &&
        (await this.core.reviewerForPolicy(auth.scope, current, tx)) === reviewerUserId
      ) {
        await repo.saveRouteReplay(auth.scope, commandKey, { fingerprint, route }, tx);
        return route;
      }
      const policy = await deps.approvals.createOperationalReviewPolicy(
        auth.scope.tenantId,
        kind,
        reviewerUserId,
        auth.userId,
        tx
      );
      await repo.saveRoute(auth.scope, kind, policy.id, tx);
      await deps.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: "requests.routing.changed",
          entityType: "OperationalRequestRoute",
          entityId: policy.id,
          metadata: { workspaceId: auth.scope.workspaceId, kind, reviewerUserId },
        },
        tx
      );
      await repo.saveRouteReplay(auth.scope, commandKey, { fingerprint, route }, tx);
      return route;
    });
  }
}
