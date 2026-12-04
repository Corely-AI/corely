import type { TransactionContext } from "@corely/kernel";
import type { EnrollmentStatus, SequenceStepType } from "@corely/contracts";

export const ENROLLMENT_REPO_PORT = Symbol("ENROLLMENT_REPO_PORT");

// Need to match EnrollmentWithRelations from adapter or define here
export type EnrollmentWithRelations = {
  id: string;
  tenantId: string;
  sequenceId: string;
  leadId: string | null;
  partyId: string | null;
  dealId: string | null;
  currentStepOrder: number;
  status: EnrollmentStatus;
  nextExecutionAt: Date | null;
  updatedAt: Date;
  sequence: {
    steps: {
      id: string;
      stepOrder: number;
      type: SequenceStepType;
      dayDelay: number;
      templateSubject: string | null;
      templateBody: string | null;
    }[];
  };
};

export interface EnrollmentRepoPort {
  create(data: {
    id: string;
    tenantId: string;
    sequenceId: string;
    leadId?: string;
    partyId?: string;
    dealId?: string;
    status: EnrollmentStatus;
    nextExecutionAt: Date;
  }): Promise<void>;

  findDueEnrollments(tenantId: string, limit: number): Promise<EnrollmentWithRelations[]>;

  findById(tenantId: string, id: string): Promise<EnrollmentWithRelations | null>;

  findBySequenceLeadDealContext(
    tenantId: string,
    sequenceId: string,
    leadId: string,
    dealId: string
  ): Promise<EnrollmentWithRelations | null>;

  cancelById(
    tenantId: string,
    dealId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<boolean>;

  cancelPendingByDealContext(
    tenantId: string,
    dealId: string,
    tx?: TransactionContext
  ): Promise<number>;

  tryClaimForStepExecution(input: {
    tenantId: string;
    id: string;
    currentStepOrder: number;
    expectedUpdatedAt: Date;
  }): Promise<boolean>;

  /** Returns false if the enrollment is missing or no longer active in this tenant. */
  updateStatus(
    tenantId: string,
    id: string,
    status: EnrollmentStatus,
    nextExecutionAt: Date | null,
    currentStepOrder: number
  ): Promise<boolean>;
}
