import { Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import { PrismaService, getPrismaClient } from "@corely/data";

@Injectable()
export class ActiveWorkspaceQuery {
  constructor(private readonly prisma: PrismaService) {}

  async findTenantIdsByName(name: string): Promise<string[]> {
    const matches = await this.prisma.workspace.findMany({
      where: { deletedAt: null, name: { contains: name, mode: "insensitive" } },
      select: { tenantId: true },
      distinct: ["tenantId"],
    });
    return matches.map(({ tenantId }) => tenantId);
  }

  listNamesForTenants(tenantIds: string[]) {
    return this.prisma.workspace.findMany({
      where: { deletedAt: null, tenantId: { in: tenantIds } },
      select: { tenantId: true, name: true },
      orderBy: { name: "asc" },
    });
  }

  async memberNames(tenantId: string, workspaceId: string, tx: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).workspaceMembership.findMany({
      where: {
        workspaceId,
        status: "ACTIVE",
        workspace: { tenantId, deletedAt: null },
        user: { status: "ACTIVE", memberships: { some: { tenantId } } },
      },
      select: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { user: { name: "asc" } },
    });
    return rows.map(({ user }) => ({ id: user.id, name: user.name?.trim() || user.email }));
  }

  list() {
    return this.prisma.workspace.findMany({
      where: { deletedAt: null },
      select: { id: true, tenantId: true },
    });
  }
}
