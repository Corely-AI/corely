import type { PrismaTransactionClient } from "@corely/data";
import { ConflictError, NotFoundError } from "@corely/kernel";
export async function lockPartyWrite(
  client: PrismaTransactionClient,
  tenantId: string,
  id: string,
  expectedUpdatedAt?: Date
) {
  await client.$queryRaw`SELECT id FROM crm."Party" WHERE "tenantId"=${tenantId} AND id=${id} FOR UPDATE`;
  const current = await client.party.findFirst({ where: { tenantId, id } });
  if (!current) {
    throw new NotFoundError("Identity not found");
  }
  if (current.mergedIntoPartyId) {
    throw new ConflictError("This identity was merged; open the current identity");
  }
  if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new ConflictError("Identity changed; reload before saving");
  }
}
