import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { EnrollmentStatus, SequenceEnrollment } from "@prisma/client";
import type { EnrollmentRepoPort } from "../../application/ports/enrollment-repository.port";

export type EnrollmentWithRelations = SequenceEnrollment & {
  sequence: {
    steps: {
      id: string;
      stepOrder: number;
      type: "EMAIL_AUTO" | "EMAIL_MANUAL" | "CALL" | "TASK";
      dayDelay: number;
      templateSubject: string | null;
      templateBody: string | null;
    }[];
  };
};

@Injectable()
export class PrismaEnrollmentRepoAdapter implements EnrollmentRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: {
    id: string;
    tenantId: string;
    sequenceId: string;
    leadId?: string;
    partyId?: string;
    dealId?: string;
    status: EnrollmentStatus;
    nextExecutionAt: Date;
  }): Promise<void> {
    await this.prisma.sequenceEnrollment.create({
      data: {
        id: data.id,
        tenantId: data.tenantId,
        sequenceId: data.sequenceId,
        leadId: data.leadId,
        partyId: data.partyId,
        dealId: data.dealId,
        status: data.status,
        nextExecutionAt: data.nextExecutionAt,
      },
    });
  }

  async findDueEnrollments(limit = 10): Promise<EnrollmentWithRelations[]> {
    return this.prisma.sequenceEnrollment.findMany({
      where: {
        status: "ACTIVE",
        nextExecutionAt: { lte: new Date() },
      },
      include: {
        sequence: {
          include: {
            steps: {
              orderBy: { stepOrder: "asc" },
            },
          },
        },
      },
      orderBy: { nextExecutionAt: "asc" },
      take: limit,
    });
  }

  async findById(id: string): Promise<EnrollmentWithRelations | null> {
    const row = await this.prisma.sequenceEnrollment.findUnique({
      where: { id },
      include: {
        sequence: {
          include: {
            steps: {
              orderBy: { stepOrder: "asc" },
            },
          },
        },
      },
    });

    return row as EnrollmentWithRelations | null;
  }

  async findBySequenceLeadDealContext(
    tenantId: string,
    sequenceId: string,
    leadId: string,
    dealId: string
  ): Promise<EnrollmentWithRelations | null> {
    const row = await this.prisma.sequenceEnrollment.findFirst({
      where: {
        tenantId,
        sequenceId,
        leadId,
        dealId,
      },
      include: {
        sequence: {
          include: {
            steps: {
              orderBy: { stepOrder: "asc" },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return row as EnrollmentWithRelations | null;
  }

  async cancelById(
    tenantId: string,
    dealId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<boolean> {
    const result = await getPrismaClient(this.prisma, tx).sequenceEnrollment.updateMany({
      where: {
        id,
        tenantId,
        dealId,
        status: { in: ["ACTIVE", "PAUSED"] },
      },
      data: {
        status: "CANCELED",
        nextExecutionAt: null,
      },
    });
    return result.count > 0;
  }

  async cancelPendingByDealContext(
    tenantId: string,
    dealId: string,
    tx?: TransactionContext
  ): Promise<number> {
    const result = await getPrismaClient(this.prisma, tx).sequenceEnrollment.updateMany({
      where: {
        tenantId,
        dealId,
        status: { in: ["ACTIVE", "PAUSED"] },
      },
      data: {
        status: "CANCELED",
        nextExecutionAt: null,
      },
    });
    return result.count;
  }

  async tryClaimForStepExecution(input: {
    id: string;
    currentStepOrder: number;
    expectedUpdatedAt: Date;
  }): Promise<boolean> {
    const result = await this.prisma.sequenceEnrollment.updateMany({
      where: {
        id: input.id,
        status: "ACTIVE",
        currentStepOrder: input.currentStepOrder,
        updatedAt: input.expectedUpdatedAt,
      },
      data: {
        updatedAt: new Date(),
      },
    });
    return result.count === 1;
  }

  async updateStatus(
    id: string,
    status: EnrollmentStatus,
    nextExecutionAt: Date | null,
    currentStepOrder: number
  ): Promise<void> {
    await this.prisma.sequenceEnrollment.update({
      where: { id },
      data: {
        status,
        nextExecutionAt,
        currentStepOrder,
      },
    });
  }
}
