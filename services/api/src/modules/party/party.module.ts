import { PERSON_TAG_PORT } from "./application/ports/person-tag.port";
import { PartyImportService } from "./application/services/party-import.service";
import { IdentityMergeService } from "./application/services/identity-merge.service";
import { IDENTITY_MERGE_REPO } from "./application/ports/identity-merge-repository.port";
import { PrismaIdentityMergeAdapter } from "./infrastructure/prisma/prisma-identity-merge.adapter";
import { PartyCompanyService } from "./application/services/party-company.service";
import { PARTY_COMPANY_PORT } from "./application/ports/party-company.port";
import { PrismaPartyCompanyAdapter } from "./infrastructure/prisma/prisma-party-company.adapter";
import { customerCreationPolicies } from "./customer-extensions";
import { Module, forwardRef } from "@nestjs/common";
import {
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  type ClockPort,
  type IdGeneratorPort,
  type TransactionalIdempotencyPort,
} from "@corely/kernel";
import { DataModule, EXT_ENTITY_LINK_PORT, type ExtEntityLinkPort } from "@corely/data";
import { IdentityModule } from "../identity/identity.module";
import { PlatformModule } from "../platform/platform.module";
import { CustomersHttpController } from "./adapters/http/customers.controller";
import { StudentsHttpController } from "./adapters/http/students.controller";
import { PartyInternalController } from "./adapters/http/party-internal.controller";
import { PrismaPartyRepoAdapter } from "./infrastructure/prisma/prisma-party-repo.adapter";
import { PrismaCustomerQueryAdapter } from "./infrastructure/prisma/prisma-customer-query.adapter";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { ID_GENERATOR_TOKEN } from "../../shared/ports/id-generator.port";
import { AUDIT_PORT, type AuditPort } from "../../shared/ports/audit.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../shared/ports/idempotency-storage.port";
import { PartyApplication } from "./application/party.application";
import { VerifiedCustomerLookup } from "./infrastructure/prisma/verified-customer-lookup";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { CUSTOMER_QUERY_PORT } from "./application/ports/customer-query.port";
import { ArchiveCustomerUseCase } from "./application/use-cases/archive-customer/archive-customer.usecase";
import { CreateCustomerUseCase } from "./application/use-cases/create-customer/create-customer.usecase";
import { GetCustomerByIdUseCase } from "./application/use-cases/get-customer-by-id/get-customer-by-id.usecase";
import { ListCustomersUseCase } from "./application/use-cases/list-customers/list-customers.usecase";
import { SearchCustomersUseCase } from "./application/use-cases/search-customers/search-customers.usecase";
import { UnarchiveCustomerUseCase } from "./application/use-cases/unarchive-customer/unarchive-customer.usecase";
import { UpdateCustomerUseCase } from "./application/use-cases/update-customer/update-customer.usecase";
import { GetStudentGuardiansUseCase } from "./application/use-cases/student-guardians/get-student-guardians.usecase";
import { LinkGuardianToStudentUseCase } from "./application/use-cases/student-guardians/link-guardian-to-student.usecase";
import { SetPrimaryPayerUseCase } from "./application/use-cases/student-guardians/set-primary-payer.usecase";
import { UnlinkGuardianUseCase } from "./application/use-cases/student-guardians/unlink-guardian.usecase";
import { CreateTutoringLeadUseCase } from "./application/use-cases/create-tutoring-lead.usecase";
import { UpdatePartyLifecycleStatusUseCase } from "./application/use-cases/update-party-lifecycle-status.usecase";
import { PARTY_QUERY_PORT } from "./application/ports/party-query.port";
import { PrismaPartyQueryAdapter } from "./infrastructure/prisma/prisma-party-query.adapter";
import {
  CUSTOM_FIELDS_WRITE_PORT,
  DIMENSIONS_WRITE_PORT,
  type CustomFieldsWritePort,
  type DimensionsWritePort,
} from "../platform-custom-attributes";
import { PlatformCustomAttributesModule } from "../platform-custom-attributes/platform-custom-attributes.module";

@Module({
  imports: [
    DataModule,
    KernelModule,
    forwardRef(() => IdentityModule),
    forwardRef(() => PlatformModule),
    forwardRef(() => PlatformCustomAttributesModule),
  ],
  // Students first: `customers/students` must not be read as `customers/:id`.
  controllers: [StudentsHttpController, CustomersHttpController, PartyInternalController],
  providers: [
    VerifiedCustomerLookup,
    PartyImportService,
    IdentityMergeService,
    { provide: IDENTITY_MERGE_REPO, useClass: PrismaIdentityMergeAdapter },
    PartyCompanyService,
    { provide: PARTY_COMPANY_PORT, useClass: PrismaPartyCompanyAdapter },
    PrismaPartyRepoAdapter,
    { provide: PERSON_TAG_PORT, useExisting: PrismaPartyRepoAdapter },
    PrismaCustomerQueryAdapter,
    PrismaPartyQueryAdapter,
    { provide: CUSTOMER_QUERY_PORT, useExisting: PrismaCustomerQueryAdapter },
    { provide: PARTY_QUERY_PORT, useExisting: PrismaPartyQueryAdapter },
    {
      provide: CreateCustomerUseCase,
      useFactory: (
        repo: PrismaPartyRepoAdapter,
        idGen: IdGeneratorPort,
        clock: ClockPort,
        dimensionsWritePort: DimensionsWritePort,
        customFieldsWritePort: CustomFieldsWritePort,
        commands: TransactionalIdempotencyPort
      ) =>
        new CreateCustomerUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          idGenerator: idGen,
          clock,
          dimensionsWritePort,
          customFieldsWritePort,
          policies: customerCreationPolicies,
          commands,
        }),
      inject: [
        PrismaPartyRepoAdapter,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        DIMENSIONS_WRITE_PORT,
        CUSTOM_FIELDS_WRITE_PORT,
        TRANSACTIONAL_IDEMPOTENCY_PORT,
      ],
    },
    {
      provide: UpdateCustomerUseCase,
      useFactory: (
        repo: PrismaPartyRepoAdapter,
        idGen: any,
        clock: any,
        dimensionsWritePort: DimensionsWritePort,
        customFieldsWritePort: CustomFieldsWritePort
      ) =>
        new UpdateCustomerUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          idGenerator: idGen,
          clock,
          dimensionsWritePort,
          customFieldsWritePort,
        }),
      inject: [
        PrismaPartyRepoAdapter,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        DIMENSIONS_WRITE_PORT,
        CUSTOM_FIELDS_WRITE_PORT,
      ],
    },
    {
      provide: ArchiveCustomerUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter, clock: any) =>
        new ArchiveCustomerUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          clock,
        }),
      inject: [PrismaPartyRepoAdapter, CLOCK_PORT_TOKEN],
    },
    {
      provide: UnarchiveCustomerUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter, clock: any) =>
        new UnarchiveCustomerUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          clock,
        }),
      inject: [PrismaPartyRepoAdapter, CLOCK_PORT_TOKEN],
    },
    {
      provide: GetCustomerByIdUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter) =>
        new GetCustomerByIdUseCase({ logger: new NestLoggerAdapter(), partyRepo: repo }),
      inject: [PrismaPartyRepoAdapter],
    },
    {
      provide: ListCustomersUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter) =>
        new ListCustomersUseCase({ logger: new NestLoggerAdapter(), partyRepo: repo }),
      inject: [PrismaPartyRepoAdapter],
    },
    {
      provide: SearchCustomersUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter) =>
        new SearchCustomersUseCase({ logger: new NestLoggerAdapter(), partyRepo: repo }),
      inject: [PrismaPartyRepoAdapter],
    },
    {
      provide: GetStudentGuardiansUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter, entityLink: ExtEntityLinkPort) =>
        new GetStudentGuardiansUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          entityLink,
        }),
      inject: [PrismaPartyRepoAdapter, EXT_ENTITY_LINK_PORT],
    },
    {
      provide: LinkGuardianToStudentUseCase,
      useFactory: (
        repo: PrismaPartyRepoAdapter,
        entityLink: ExtEntityLinkPort,
        idempotency: IdempotencyStoragePort,
        audit: AuditPort
      ) =>
        new LinkGuardianToStudentUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          entityLink,
          idempotency,
          audit,
        }),
      inject: [
        PrismaPartyRepoAdapter,
        EXT_ENTITY_LINK_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        AUDIT_PORT,
      ],
    },
    {
      provide: UnlinkGuardianUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter, entityLink: ExtEntityLinkPort, audit: AuditPort) =>
        new UnlinkGuardianUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          entityLink,
          audit,
        }),
      inject: [PrismaPartyRepoAdapter, EXT_ENTITY_LINK_PORT, AUDIT_PORT],
    },
    {
      provide: SetPrimaryPayerUseCase,
      useFactory: (
        repo: PrismaPartyRepoAdapter,
        entityLink: ExtEntityLinkPort,
        idempotency: IdempotencyStoragePort,
        audit: AuditPort
      ) =>
        new SetPrimaryPayerUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          entityLink,
          idempotency,
          audit,
        }),
      inject: [
        PrismaPartyRepoAdapter,
        EXT_ENTITY_LINK_PORT,
        IDEMPOTENCY_STORAGE_PORT_TOKEN,
        AUDIT_PORT,
      ],
    },
    {
      provide: PartyApplication,
      useFactory: (
        createCustomer: CreateCustomerUseCase,
        updateCustomer: UpdateCustomerUseCase,
        archiveCustomer: ArchiveCustomerUseCase,
        unarchiveCustomer: UnarchiveCustomerUseCase,
        getCustomerById: GetCustomerByIdUseCase,
        listCustomers: ListCustomersUseCase,
        searchCustomers: SearchCustomersUseCase,
        getStudentGuardians: GetStudentGuardiansUseCase,
        linkGuardianToStudent: LinkGuardianToStudentUseCase,
        unlinkGuardian: UnlinkGuardianUseCase,
        setPrimaryPayer: SetPrimaryPayerUseCase,
        updateLifecycleStatus: UpdatePartyLifecycleStatusUseCase
      ) =>
        new PartyApplication(
          createCustomer,
          updateCustomer,
          archiveCustomer,
          unarchiveCustomer,
          getCustomerById,
          listCustomers,
          searchCustomers,
          getStudentGuardians,
          linkGuardianToStudent,
          unlinkGuardian,
          setPrimaryPayer,
          updateLifecycleStatus
        ),
      inject: [
        CreateCustomerUseCase,
        UpdateCustomerUseCase,
        ArchiveCustomerUseCase,
        UnarchiveCustomerUseCase,
        GetCustomerByIdUseCase,
        ListCustomersUseCase,
        SearchCustomersUseCase,
        GetStudentGuardiansUseCase,
        LinkGuardianToStudentUseCase,
        UnlinkGuardianUseCase,
        SetPrimaryPayerUseCase,
        UpdatePartyLifecycleStatusUseCase,
      ],
    },
    {
      provide: UpdatePartyLifecycleStatusUseCase,
      useFactory: (repo: PrismaPartyRepoAdapter, audit: AuditPort) =>
        new UpdatePartyLifecycleStatusUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          audit,
          lifecycle: repo,
        }),
      inject: [PrismaPartyRepoAdapter, AUDIT_PORT],
    },
    {
      provide: CreateTutoringLeadUseCase,
      useFactory: (
        repo: PrismaPartyRepoAdapter,
        idGen: any,
        clock: any,
        audit: AuditPort,
        linkGuardianToStudent: LinkGuardianToStudentUseCase
      ) =>
        new CreateTutoringLeadUseCase({
          logger: new NestLoggerAdapter(),
          partyRepo: repo,
          idGenerator: idGen,
          clock,
          audit,
          linkGuardianToStudent,
        }),
      inject: [
        PrismaPartyRepoAdapter,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        AUDIT_PORT,
        LinkGuardianToStudentUseCase,
      ],
    },
  ],
  exports: [
    PERSON_TAG_PORT,
    VerifiedCustomerLookup,
    PartyImportService,
    IdentityMergeService,
    PartyCompanyService,
    PartyApplication,
    CUSTOMER_QUERY_PORT,
    PARTY_QUERY_PORT,
    PrismaPartyRepoAdapter,
  ],
})
export class PartyModule {}
