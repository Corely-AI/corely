import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import {
  type PublicWorkspaceLookup,
  PUBLIC_WORKSPACE_LOOKUP,
} from "../../application/ports/public-workspace-lookup.port";

@Injectable()
export class PrismaPublicWorkspaceQuery implements PublicWorkspaceLookup {
  constructor(private readonly prisma: PrismaService) {}

  async findByDomain(host: string) {
    const domainMatch = await this.prisma.workspaceDomain.findUnique({
      where: { domain: host },
      include: { workspace: true },
    });
    return domainMatch?.workspace ?? null;
  }

  findBySlug(normalizedSlug: string) {
    return this.prisma.workspace.findFirst({
      where: { slug: normalizedSlug },
      select: {
        id: true,
        tenantId: true,
        slug: true,
        publicEnabled: true,
        publicModules: true,
      },
    });
  }
}

export const publicWorkspaceLookupProvider = {
  provide: PUBLIC_WORKSPACE_LOOKUP,
  useClass: PrismaPublicWorkspaceQuery,
};
