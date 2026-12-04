import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import type { ChannelRegistryQuery } from "../../application/ports/channel-registry-query.port";

@Injectable()
export class PrismaChannelRegistryQuery implements ChannelRegistryQuery {
  constructor(private readonly prisma: PrismaService) {}

  listEnabled() {
    return this.prisma.channelRegistry.findMany({
      where: { enabled: true },
      orderBy: { key: "asc" },
    });
  }
}
