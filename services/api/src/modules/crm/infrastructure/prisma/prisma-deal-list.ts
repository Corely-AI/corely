import { createHash } from "node:crypto";
import type { PrismaService } from "@corely/data";
import { Prisma, type Deal } from "@prisma/client";
import { ValidationError } from "@corely/kernel";
import type { ListDealsFilters } from "../../application/ports/deal-repository.port";

export const escapeDealSearch = (q?: string) => q?.replace(/[\\%_]/g, "\\$&");

export async function readDealRows(
  prisma: PrismaService,
  tenantId: string,
  filters: ListDealsFilters,
  pageSize: number,
  cursor?: string
) {
  const search = escapeDealSearch(filters.q);
  const where: Prisma.DealWhereInput = {
    tenantId,
    ...(filters.partyIds
      ? { partyId: { in: filters.partyIds } }
      : filters.partyId
        ? { partyId: filters.partyId }
        : {}),
    ...(filters.pipelineId ? { pipelineId: filters.pipelineId } : {}),
    ...(filters.stageId ? { stageId: filters.stageId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.ownerUserId ? { ownerUserId: filters.ownerUserId } : {}),
    ...(search ? { title: { contains: search, mode: "insensitive" } } : {}),
  };
  const sortBy = filters.boardOrder ? "boardPosition" : (filters.sortBy ?? "createdAt");
  const direction = filters.boardOrder ? "asc" : (filters.sortDirection ?? "desc");
  const orderBy: Prisma.DealOrderByWithRelationInput[] = [{ [sortBy]: direction }, { id: "asc" }];
  const encodeCursor = (row: Deal) => {
    if (filters.boardOrder) {
      return row.id;
    }
    // Keep tokens bounded even when the sort key is a long title.
    const boundary = createHash("sha256")
      .update(JSON.stringify([sortBy, direction, row[sortBy]]))
      .digest("base64url");
    return Buffer.from(JSON.stringify([row.id, boundary])).toString("base64url");
  };

  let rows: Deal[];
  if (cursor) {
    if (cursor.length > 512) {
      throw new ValidationError("Invalid deal cursor. Restart from the first page.");
    }
    let id: unknown = cursor;
    let legacyCursor = false;
    if (!filters.boardOrder) {
      try {
        const decoded: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
        id = Array.isArray(decoded) ? decoded[0] : undefined;
      } catch {
        if (sortBy !== "createdAt" || direction !== "desc") {
          throw new ValidationError("Invalid deal cursor. Restart from the first page.");
        }
        // The original list returned a deal ID for its createdAt-descending order.
        legacyCursor = true;
      }
    }
    if (typeof id !== "string" || !id) {
      throw new ValidationError("Invalid deal cursor. Restart from the first page.");
    }
    const cursorId = id;
    rows = await prisma.$transaction(
      async (tx) => {
        const boundary = await tx.deal.findFirst({ where: { ...where, id: cursorId } });
        if (!boundary || (!legacyCursor && encodeCursor(boundary) !== cursor)) {
          throw new ValidationError("Stale deal cursor. Restart from the first page.");
        }

        // Prisma reads the cursor row again to order the page, including NULL handling.
        // Use the same snapshot so that it cannot see a different boundary.
        return tx.deal.findMany({
          where,
          orderBy,
          take: pageSize + 1,
          cursor: { id: cursorId },
          skip: 1,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
  } else {
    rows = await prisma.deal.findMany({ where, orderBy, take: pageSize + 1 });
  }

  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  return {
    rows: page,
    nextCursor: rows.length > pageSize && last ? encodeCursor(last) : null,
  };
}
