import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class PortalIdentityQuery {
  constructor(private readonly prisma: PrismaService) {}

  findLinkedUser(tenantId: string, email: string) {
    return this.prisma.user.findFirst({
      where: { email, partyId: { not: null }, memberships: { some: { tenantId } } },
      select: { id: true, partyId: true },
    });
  }

  findUserEmail(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  }

  findMembership(tenantId: string, userId: string) {
    return this.prisma.membership.findFirst({
      where: { tenantId, userId },
      select: { roleId: true },
    });
  }
}
