import type { Provider } from "@nestjs/common";
import { CRM_EXPORT_REPOSITORY } from "./application/ports/crm-export-repository.port";
import { ExtKvCrmExportRepository } from "./infrastructure/prisma/ext-kv-crm-export.repository";
import { CrmExportService } from "./application/services/crm-export.service";
import { CrmExportRunnerService } from "./application/services/crm-export-runner.service";
import { CrmExportDownloadService } from "./application/services/crm-export-download.service";
import { CrmExportAccessService } from "./application/services/crm-export-access.service";
import { CrmExportQueryService } from "./application/services/crm-export-query.service";
export const CRM_EXPORT_PROVIDERS: Provider[] = [
  { provide: CRM_EXPORT_REPOSITORY, useClass: ExtKvCrmExportRepository },
  CrmExportService,
  CrmExportRunnerService,
  CrmExportDownloadService,
  CrmExportAccessService,
  CrmExportQueryService,
];
