import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { AccountingModule } from "../accounting";
import { ApprovalPoliciesModule } from "../approvals/approval-policies.module";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform/platform.module";
import { ShiftsModule } from "../shifts/shifts.module";
import { ShiftChangeRequestsService } from "../shifts/public";
import { OperationalRequestsController } from "./adapters/http/operational-requests.controller";
import { CashBookkeepingAgent } from "./application/cash-bookkeeping-agent";
import { OperationalRequestsUseCase } from "./application/operational-requests.usecase";
import { OperationalRequestRepository } from "./application/ports/request-repository.port";
import { REQUEST_SHIFT_CHANGES } from "./application/ports/request-shift-changes.port";
import { ExtOperationalRequestRepository } from "./infrastructure/ext-operational-request-repository";

@Module({
  imports: [
    KernelModule,
    AccountingModule,
    DataModule,
    IdentityModule,
    KnowledgeModule,
    PeopleModule,
    PlatformModule,
    ApprovalPoliciesModule,
    DocumentsModule,
    ShiftsModule,
  ],
  controllers: [OperationalRequestsController],
  exports: [OperationalRequestsUseCase],
  providers: [
    CashBookkeepingAgent,
    OperationalRequestsUseCase,
    { provide: OperationalRequestRepository, useClass: ExtOperationalRequestRepository },
    // SHIFT-04: claims and swaps are validated and applied only through the Shifts public port.
    { provide: REQUEST_SHIFT_CHANGES, useExisting: ShiftChangeRequestsService },
  ],
})
export class OperationalRequestsModule {}
