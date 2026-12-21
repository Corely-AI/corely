import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import type { Prisma } from "@prisma/client";
import type {
  CrmOwnedSearchKind,
  CrmSearchRecordsPort,
} from "../../application/ports/crm-search-records.port";
import {
  prioritySearchIds,
  literalSearchPattern,
  type SearchMatch,
} from "../../../../shared/utils/priority-search";
function textFilter(q: string, match: SearchMatch): Prisma.StringFilter {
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
@Injectable()
export class PrismaCrmSearchRecordsAdapter implements CrmSearchRecordsPort {
  constructor(private readonly prisma: PrismaService) {}
  candidates(
    tenantId: string,
    kind: CrmOwnedSearchKind,
    query: string,
    limit: number,
    access: { deals: boolean; parties: boolean }
  ) {
    return prioritySearchIds(limit, (match, excluded, take) => {
      const field = textFilter(query, match);
      if (kind === "DEALS") {
        return this.prisma.deal.findMany({
          where: { tenantId, id: { notIn: [...excluded] }, title: field },
          select: { id: true },
          orderBy: [{ title: "asc" }, { id: "asc" }],
          take,
        });
      }
      if (kind === "LEADS") {
        const words = query.split(/\s+/);
        const fullName =
          words.length > 1
            ? [
                {
                  firstName: textFilter(words[0], match),
                  lastName: textFilter(words.slice(1).join(" "), match),
                },
              ]
            : [];
        return this.prisma.lead.findMany({
          where: {
            tenantId,
            id: { notIn: [...excluded] },
            OR: [
              { title: field },
              { firstName: field },
              { lastName: field },
              { companyName: field },
              { email: field },
              { phone: field },
              ...fullName,
            ],
          },
          select: { id: true },
          orderBy: [{ companyName: "asc" }, { id: "asc" }],
          take,
        });
      }
      return this.prisma.activity.findMany({
        where: {
          tenantId,
          type: "NOTE",
          id: { notIn: [...excluded] },
          ...(!access.deals ? { dealId: null, leadId: null } : {}),
          ...(!access.parties ? { partyId: null } : {}),
          subject: field,
        },
        select: { id: true },
        orderBy: [{ subject: "asc" }, { id: "asc" }],
        take,
      });
    });
  }
}
