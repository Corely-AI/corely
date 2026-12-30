import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { DocumentsModule } from "../documents/documents.module";
import { IdentityModule } from "../identity/identity.module";
import { PlatformModule } from "../platform/platform.module";
import { ProceduresController } from "./adapters/http/procedures.controller";
import { PROCEDURE_REPOSITORY } from "./application/ports/procedure-repository.port";
import { PUBLISHED_PROCEDURES } from "./application/ports/published-procedure-reader.port";
import { SUPPORT_KNOWLEDGE_WORKFLOW } from "./application/ports/support-knowledge-workflow.port";
import { ProceduresUseCase } from "./application/procedures.usecase";
import { ExtProcedureRepository } from "./infrastructure/ext-procedure-repository.adapter";

@Module({
  imports: [KernelModule, DataModule, DocumentsModule, IdentityModule, PlatformModule],
  controllers: [ProceduresController],
  providers: [
    ProceduresUseCase,
    { provide: PUBLISHED_PROCEDURES, useExisting: ProceduresUseCase },
    { provide: SUPPORT_KNOWLEDGE_WORKFLOW, useExisting: ProceduresUseCase },
    { provide: PROCEDURE_REPOSITORY, useClass: ExtProcedureRepository },
  ],
  exports: [PUBLISHED_PROCEDURES, SUPPORT_KNOWLEDGE_WORKFLOW],
})
export class KnowledgeModule {}
