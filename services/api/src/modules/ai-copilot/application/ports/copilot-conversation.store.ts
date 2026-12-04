import type { TransactionContext } from "@corely/kernel";

export abstract class CopilotConversationStore {
  abstract isOwned(id: string, workspaceId: string, userId: string): Promise<boolean>;
  abstract create(
    conversation: { id: string; workspaceId: string; userId: string; title: string },
    tx: TransactionContext
  ): Promise<void>;
}
