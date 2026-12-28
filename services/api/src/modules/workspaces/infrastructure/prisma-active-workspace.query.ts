import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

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

  list() {
    return this.prisma.workspace.findMany({
      where: { deletedAt: null },
      select: { id: true, tenantId: true },
    });
  }
}
