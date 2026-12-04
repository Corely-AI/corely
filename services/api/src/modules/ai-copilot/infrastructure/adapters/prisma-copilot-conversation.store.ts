import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { CopilotConversationStore } from "../../application/ports/copilot-conversation.store";

@Injectable()
export class PrismaCopilotConversationStore implements CopilotConversationStore {
  constructor(private readonly prisma: PrismaService) {}

  async isOwned(id: string, workspaceId: string, userId: string): Promise<boolean> {
    const conversation = await this.prisma.agentRun.findFirst({
      where: { id, tenantId: workspaceId, createdByUserId: userId },
      select: { id: true },
    });
    return conversation !== null;
  }

  async create(
    conversation: Parameters<CopilotConversationStore["create"]>[0],
    tx: TransactionContext
  ): Promise<void> {
    await getPrismaClient(this.prisma, tx).agentRun.create({
      data: {
        id: conversation.id,
        tenantId: conversation.workspaceId,
        createdByUserId: conversation.userId,
        title: conversation.title,
        status: "running",
      },
    });
  }
}
