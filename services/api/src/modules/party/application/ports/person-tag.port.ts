import type { TransactionContext } from "@corely/kernel";
export const PERSON_TAG_PORT = Symbol("PERSON_TAG_PORT");
export interface PersonTagPort {
  appendPersonTag(
    tenantId: string,
    personId: string,
    tag: string,
    tx: TransactionContext
  ): Promise<boolean>;
}
