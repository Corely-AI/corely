import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CrmNavigationTargetSchema } from "@corely/contracts";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type {
  CrmFavoritesRepository,
  CrmFavoritesOwner,
  StoredCrmFavorites,
} from "../../application/ports/crm-favorites-repository.port";
const schema = z
  .object({
    version: z.number().int().nonnegative(),
    items: z
      .array(
        z
          .object({ key: z.string().regex(/^[a-f0-9]{64}$/), target: CrmNavigationTargetSchema })
          .strict()
      )
      .max(50),
  })
  .strict();
const scope = (owner: CrmFavoritesOwner) =>
  JSON.stringify(["favorites:v1", owner.workspaceId, owner.userId]);
@Injectable()
export class ExtKvCrmFavoritesRepository implements CrmFavoritesRepository {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  async lock(owner: CrmFavoritesOwner, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.favorites", owner.tenantId, scope(owner)])},0))::text`;
  }
  async get(owner: CrmFavoritesOwner, tx?: TransactionContext): Promise<StoredCrmFavorites> {
    const entry = await this.kv.get(
      { tenantId: owner.tenantId, moduleId: "crm", scope: scope(owner), key: "collection" },
      tx
    );
    if (!entry) {
      return { version: 0, items: [] };
    }
    const parsed = schema.parse(entry.value);
    return {
      version: parsed.version,
      items: parsed.items.map((row) => ({ key: row.key, target: row.target })),
    };
  }
  async save(owner: CrmFavoritesOwner, collection: StoredCrmFavorites, tx: TransactionContext) {
    schema.parse(collection);
    await this.kv.set(
      {
        tenantId: owner.tenantId,
        moduleId: "crm",
        scope: scope(owner),
        key: "collection",
        value: collection,
      },
      tx
    );
  }
}
