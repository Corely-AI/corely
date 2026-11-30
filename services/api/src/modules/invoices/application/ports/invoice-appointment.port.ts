import type { InvoiceAppointmentSource } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";

export type InvoiceAppointmentScope = { tenantId: string; workspaceId: string };
export type InvoiceAppointmentClaim = { invoiceId: string; version: string };
export type InvoiceAppointmentReplay = { invoiceId: string; fingerprint: string };

export interface InvoiceAppointmentRepositoryPort {
  claim(
    scope: InvoiceAppointmentScope,
    id: string,
    tx?: TransactionContext
  ): Promise<InvoiceAppointmentClaim | null>;
  claimDraft(
    scope: InvoiceAppointmentScope,
    id: string,
    claim: InvoiceAppointmentClaim,
    tx: TransactionContext
  ): Promise<void>;
  replay(
    scope: InvoiceAppointmentScope,
    appointmentId: string,
    userId: string,
    key: string,
    tx: TransactionContext
  ): Promise<InvoiceAppointmentReplay | null>;
  saveReplay(
    scope: InvoiceAppointmentScope,
    appointmentId: string,
    userId: string,
    key: string,
    replay: InvoiceAppointmentReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export interface InvoiceAppointmentSourcePort {
  canRead(ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean>;
  list(
    scope: InvoiceAppointmentScope,
    day: string,
    ctx: UseCaseContext
  ): Promise<Array<Omit<InvoiceAppointmentSource, "alreadyBilled">>>;
  read(
    id: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<{
    id: string;
    version: string;
    customerPartyId: string | null;
    reference: string;
    serviceName: string;
    startAt: Date;
    timezone: string;
    currency: string;
  } | null>;
  matchesReviewedVersion(
    scope: InvoiceAppointmentScope,
    id: string,
    version: string,
    tx: TransactionContext
  ): Promise<boolean>;
}
