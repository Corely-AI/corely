import type { VietnameseVatProfile } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type StoredVietnameseVatProfile = {
  id: string;
  profile: VietnameseVatProfile;
};

export const VIETNAMESE_VAT_PROFILE_READ_PORT = Symbol("VIETNAMESE_VAT_PROFILE_READ_PORT");

export interface VietnameseVatProfileReadPort {
  getProfile(
    tenantId: string,
    workspaceId: string,
    at: Date
  ): Promise<StoredVietnameseVatProfile | null>;
}

export abstract class VietnameseVatProfilePort {
  abstract getActive(workspaceId: string, at: Date): Promise<StoredVietnameseVatProfile | null>;

  abstract create(
    workspaceId: string,
    profile: VietnameseVatProfile,
    tx: TransactionContext
  ): Promise<StoredVietnameseVatProfile>;
}
