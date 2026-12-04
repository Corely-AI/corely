import type { Prisma } from "@prisma/client";
import type { PrismaService } from "@corely/data";
import type { PartyKind } from "@corely/contracts";
import {
  prioritySearchIds,
  literalSearchPattern,
  type SearchMatch,
} from "../../../../shared/utils/priority-search";
function matchText(q: string, match: SearchMatch): Prisma.StringFilter {
  q = literalSearchPattern(q);
  return {
    mode: "insensitive",
    ...(match === "EXACT"
      ? { equals: q }
      : match === "PREFIX"
        ? { startsWith: q }
        : { contains: q }),
  };
}
export function searchSalesIdentityIds(
  prisma: PrismaService,
  tenantId: string,
  kind: PartyKind,
  q: string,
  limit: number
) {
  return prioritySearchIds(limit, (match, excluded, take) =>
    prisma.party.findMany({
      where: {
        tenantId,
        kind,
        archivedAt: null,
        mergedIntoPartyId: null,
        roles: { some: { role: { in: ["CUSTOMER", "CONTACT"] } } },
        id: { notIn: [...excluded] },
        OR: [
          { displayName: matchText(q, match) },
          {
            contactPoints: {
              some: {
                tenantId,
                isPrimary: true,
                type: { in: ["EMAIL", "PHONE"] },
                value: matchText(q, match),
              },
            },
          },
        ],
      },
      select: { id: true },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take,
    })
  );
}
