import { Inject, Injectable } from "@nestjs/common";
import {
  MutateCrmFavoriteSchema,
  ReorderCrmFavoritesSchema,
  type CrmFavorites,
  type MutateCrmFavorite,
  type ReorderCrmFavorites,
} from "@corely/contracts";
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
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  CRM_FAVORITES_REPOSITORY,
  type CrmFavoritesRepository,
  type CrmFavoritesOwner,
  type StoredCrmFavorites,
} from "../ports/crm-favorites-repository.port";
import { CrmSearchAccessService } from "./crm-search-access.service";
import { CrmNavigationService } from "./crm-navigation.service";
import { stableDigest } from "../../../../shared/utils/stable-digest";
@Injectable()
export class CrmFavoritesService {
  constructor(
    private readonly access: CrmSearchAccessService,
    private readonly navigation: CrmNavigationService,
    @Inject(CRM_FAVORITES_REPOSITORY) private readonly repo: CrmFavoritesRepository,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  async list(ctx: UseCaseContext): Promise<CrmFavorites> {
    const initial = await this.access.current(ctx);
    const collection = await this.repo.get(initial.actor);
    const items: CrmFavorites["items"] = [];
    for (const entry of collection.items) {
      try {
        items.push({
          ...entry,
          record: (await this.navigation.resolve(entry.target, ctx, undefined, initial)).hit,
        });
      } catch (error) {
        if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) {
          throw error;
        }
        items.push({ ...entry, record: null });
      }
    }
    const current = await this.access.current(ctx);
    for (const entry of items) {
      if (
        !this.access.permits(entry.target.type, current) ||
        (entry.target.type === "NOTES" && initial.parties !== current.parties)
      ) {
        entry.record = null;
      }
    }
    return { version: collection.version, items };
  }
  private commandKey(action: string, owner: CrmFavoritesOwner, key: string) {
    return JSON.stringify([
      "crm.favorites",
      action,
      owner.tenantId,
      owner.workspaceId,
      owner.userId,
      key,
    ]);
  }
  private async fact(
    action: "added" | "removed" | "reordered",
    owner: CrmFavoritesOwner,
    collection: StoredCrmFavorites,
    key: string | null,
    tx: TransactionContext
  ) {
    const payload = {
      workspaceId: owner.workspaceId,
      userId: owner.userId,
      version: collection.version,
      key,
    };
    await this.audit.log(
      {
        tenantId: owner.tenantId,
        userId: owner.userId,
        action: "crm.favorite." + action,
        entityType: "crm.favorites",
        entityId: owner.workspaceId,
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue(
      { tenantId: owner.tenantId, eventType: "crm.favorite." + action, payload },
      tx
    );
  }
  async mutate(action: "add" | "remove", raw: MutateCrmFavorite, ctx: UseCaseContext) {
    const input = MutateCrmFavoriteSchema.parse(raw);
    const { actor } = await this.access.current(ctx);
    await this.commands.runTransactional(
      this.commandKey(action, actor, input.idempotencyKey),
      async (tx) => {
        await this.access.current(ctx, tx);
        await this.repo.lock(actor, tx);
        const collection = await this.repo.get(actor, tx);
        const key = stableDigest(input.target);
        const found = collection.items.findIndex((entry) => entry.key === key);
        if (action === "add") {
          await this.navigation.resolve(input.target, ctx, tx);
          if (found >= 0) {
            return collection.version;
          }
          if (collection.items.length >= 50) {
            throw new ValidationError("Remove a favorite before adding another");
          }
          collection.items.push({ key, target: input.target });
        } else {
          if (found < 0) {
            return collection.version;
          }
          collection.items.splice(found, 1);
        }
        collection.version++;
        await this.repo.save(actor, collection, tx);
        await this.fact(action === "add" ? "added" : "removed", actor, collection, key, tx);
        return collection.version;
      },
      stableDigest(input.target)
    );
    return this.list(ctx);
  }
  async reorder(raw: ReorderCrmFavorites, ctx: UseCaseContext) {
    const input = ReorderCrmFavoritesSchema.parse(raw);
    const { actor } = await this.access.current(ctx);
    await this.commands.runTransactional(
      this.commandKey("reorder", actor, input.idempotencyKey),
      async (tx) => {
        await this.access.current(ctx, tx);
        await this.repo.lock(actor, tx);
        const collection = await this.repo.get(actor, tx);
        if (collection.version !== input.expectedVersion) {
          throw new ConflictError("Favorites changed; reload and retry");
        }
        if (
          input.keys.length !== collection.items.length ||
          input.keys.some((key) => !collection.items.some((entry) => entry.key === key))
        ) {
          throw new ValidationError("Reorder the complete current set of favorites");
        }
        if (collection.items.every((entry, index) => entry.key === input.keys[index])) {
          return collection.version;
        }
        collection.items = input.keys.map(
          (key) => collection.items.find((entry) => entry.key === key)!
        );
        collection.version++;
        await this.repo.save(actor, collection, tx);
        await this.fact("reordered", actor, collection, null, tx);
        return collection.version;
      },
      stableDigest({ keys: input.keys, expectedVersion: input.expectedVersion })
    );
    return this.list(ctx);
  }
}
