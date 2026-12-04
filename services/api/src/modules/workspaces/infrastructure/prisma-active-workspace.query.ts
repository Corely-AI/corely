import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class ActiveWorkspaceQuery {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.workspace.findMany({
      where: { deletedAt: null },
      select: { id: true, tenantId: true },
    });
  }
}
