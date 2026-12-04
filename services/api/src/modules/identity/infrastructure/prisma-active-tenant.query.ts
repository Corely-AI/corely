import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";

@Injectable()
export class ActiveTenantQuery {
  constructor(private readonly prisma: PrismaService) {}

  list(limit: number) {
    return this.prisma.tenant.findMany({
      where: { status: "ACTIVE" },
      select: { id: true },
      take: limit,
    });
  }
}
