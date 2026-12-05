import type { PrismaClient } from "@prisma/client";

export function findEffectiveTaxProfile(
  client: Pick<PrismaClient, "taxProfile">,
  scopeId: string,
  at: Date
) {
  return client.taxProfile.findFirst({
    where: {
      tenantId: scopeId,
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }],
    },
    orderBy: { effectiveFrom: "desc" },
  });
}
