import type { TransactionContext } from "@corely/kernel";
import type {
  CashAssistantWorkspaceEntity,
  CashAssistantWorkspaceType,
} from "../../domain/entities";

export type CreateWorkspaceRecord = {
  tenantId: string;
  workspaceId: string;
  registerId: string | null;
  locationId: string | null;
  type: CashAssistantWorkspaceType;
  businessDate: Date | null;
  businessMonth: Date | null;
  conversationId: string;
  cashDayId: string | null;
  createdByUserId: string;
};

export interface CashWorkspaceRepoPort {
  bindRegister(
    tenantId: string,
    workspaceId: string,
    id: string,
    registerId: string
  ): Promise<{ registerId: string | null; updatedAt: Date }>;
  createWorkspace(
    data: CreateWorkspaceRecord,
    tx?: TransactionContext
  ): Promise<CashAssistantWorkspaceEntity>;

  findCanonicalWorkspace(
    tenantId: string,
    workspaceId: string,
    registerId: string | null,
    type: CashAssistantWorkspaceType,
    businessDate: Date | null,
    businessMonth: Date | null,
    tx?: TransactionContext
  ): Promise<CashAssistantWorkspaceEntity | null>;

  findWorkspaceByConversationId(
    tenantId: string,
    workspaceId: string,
    conversationId: string,
    tx?: TransactionContext
  ): Promise<CashAssistantWorkspaceEntity | null>;

  listWorkspaces(
    tenantId: string,
    workspaceId: string,
    tx?: TransactionContext
  ): Promise<CashAssistantWorkspaceEntity[]>;
}
