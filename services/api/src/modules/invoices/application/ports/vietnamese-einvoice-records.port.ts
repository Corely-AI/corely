import type {
  VietnameseEInvoicePrepareReplacementInput,
  VietnameseEInvoiceSettingsInput,
  VietnameseEInvoiceStatus,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { VietnameseEInvoiceProviderInput } from "./vietnamese-einvoice-provider.port";

export type VietnameseEInvoiceScope = { tenantId: string; workspaceId: string };
export type VietnameseEInvoiceOwner = VietnameseEInvoiceScope & { invoiceId: string };

type VietnameseEInvoiceReplacementDecision = Pick<
  VietnameseEInvoicePrepareReplacementInput,
  "reason" | "reversalDate"
> & {
  preparedBy: string;
  preparedAt: string;
};

export type VietnameseEInvoiceRecord = {
  status: VietnameseEInvoiceStatus;
  fingerprint: string;
  legalEntityId: string;
  reviewedBy: string;
  agreementReference?: string;
  payload: VietnameseEInvoiceProviderInput;
  attemptCount: number;
  pendingAttempt?: string;
  pendingDispatch?: true;
  lastAttemptAt?: string;
  lastAttemptToken?: string;
  transactionId?: string;
  providerNumber?: string;
  replacementPreparation?: VietnameseEInvoiceReplacementDecision;
  rejectedReplacementRecovery?: VietnameseEInvoiceReplacementDecision;
};

export abstract class VietnameseEInvoiceRecordsPort {
  abstract lock(scope: VietnameseEInvoiceScope, tx: TransactionContext): Promise<void>;
  abstract getSettings(
    scope: VietnameseEInvoiceScope,
    tx?: TransactionContext
  ): Promise<VietnameseEInvoiceSettingsInput | null>;
  abstract saveSettings(
    scope: VietnameseEInvoiceScope,
    settings: VietnameseEInvoiceSettingsInput,
    tx: TransactionContext
  ): Promise<void>;
  abstract get(
    owner: VietnameseEInvoiceOwner,
    tx?: TransactionContext
  ): Promise<VietnameseEInvoiceRecord | null>;
  abstract save(
    owner: VietnameseEInvoiceOwner,
    record: VietnameseEInvoiceRecord,
    tx: TransactionContext
  ): Promise<void>;
}
