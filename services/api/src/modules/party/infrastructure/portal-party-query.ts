import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class PortalPartyQuery {
  constructor(private readonly prisma: PrismaService) {}

  findDisplayName(tenantId: string, partyId: string) {
    return this.prisma.party.findFirst({
      where: { id: partyId, tenantId },
      select: { displayName: true },
    });
  }

  listPortalRoles(tenantId: string, partyId: string) {
    return this.prisma.partyRole.findMany({
      where: { tenantId, partyId, role: { in: ["GUARDIAN", "STUDENT"] } },
      select: { role: true },
    });
  }
}
