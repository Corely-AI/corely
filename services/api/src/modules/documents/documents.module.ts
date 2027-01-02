import {
  FINANCE_OBJECT_STORAGE,
  FINANCE_PRIVATE_ORIGINALS,
  documentObjectStorage,
} from "../../shared/infrastructure/document-object-storage";
import { CandidateDocuments } from "./application/ports/candidate-documents.port";
import { CandidateDocumentsAdapter } from "./infrastructure/candidate-documents.adapter";
import { SupportTicketDocuments } from "./application/ports/support-ticket-documents.port";
import { SupportTicketDocumentsAdapter } from "./infrastructure/prisma/support-ticket-documents.adapter";
import { CRM_TABULAR_DOCUMENTS } from "./application/ports/crm-tabular-documents.port";
import { CrmTabularDocumentsAdapter } from "./infrastructure/prisma/crm-tabular-documents.adapter";
import { CRM_NOTE_DOCUMENTS } from "./application/ports/crm-note-documents.port";
import { CrmNoteDocumentsAdapter } from "./infrastructure/prisma/crm-note-documents.adapter";
import { TaskAttachmentsAdapter } from "./infrastructure/prisma/task-attachments.adapter";
import { TASK_ATTACHMENTS } from "./application/ports/task-attachments.port";
import { EQUIPMENT_DOCUMENTS } from "./application/ports/equipment-documents.port";
import { EquipmentDocumentsAdapter } from "./infrastructure/prisma/equipment-documents.adapter";
import { OperationalRequestDocumentsAdapter } from "./infrastructure/prisma/operational-request-documents.adapter";
import { OperationalRequestDocuments } from "./public";
import { PersonnelDocumentsAdapter } from "./infrastructure/prisma/personnel-documents.adapter";
import {
  FINANCE_ORIGINALS,
  EXPENSE_RECEIPT_DOCUMENTS,
  INVOICE_PDF_PUBLICATION,
  PERSONNEL_DOCUMENTS,
  PROCEDURE_DOCUMENTS,
  VENDOR_BILL_DOCUMENTS,
  VietnameseEInvoiceXmlPort,
} from "./public";
import { ProcedureDocumentsAdapter } from "./infrastructure/prisma/procedure-documents.adapter";
import { ExpenseReceiptDocumentsAdapter } from "./infrastructure/prisma/expense-receipt-documents.adapter";
import { FinanceEvidenceDocumentsAdapter } from "./infrastructure/prisma/finance-evidence-documents.adapter";
import { FINANCE_EVIDENCE_DOCUMENTS } from "./application/ports/finance-evidence-documents.port";
import {
  financePrivateOriginalsProvider,
  PrivateEmailOriginalsAdapter,
} from "./infrastructure/prisma/private-email-originals.adapter";
import { VietnameseEInvoiceXmlAdapter } from "./infrastructure/prisma/vietnamese-einvoice-xml.adapter";
import { VendorBillDocumentsAdapter } from "./infrastructure/prisma/vendor-bill-documents.adapter";
import { DataModule } from "@corely/data";
import { PrismaTemplateDocuments } from "./infrastructure/prisma/prisma-template-documents";
import { TemplateDocuments } from "./public";
import { Module, forwardRef } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { DocumentsController } from "./adapters/http/documents.controller";
import { InvoicePdfController } from "./adapters/http/invoice-pdf.controller";
import { PublicDocumentsController } from "./adapters/http/public-documents.controller";
import { DocumentsApplication } from "./application/documents.application";
import { PrismaDocumentRepoAdapter } from "./infrastructure/prisma/prisma-document-repo.adapter";
import { PrismaFileRepoAdapter } from "./infrastructure/prisma/prisma-file-repo.adapter";
import { PrismaDocumentLinkAdapter } from "./infrastructure/prisma/prisma-document-link.adapter";
import { GcsObjectStorageAdapter, createGcsClient } from "@corely/storage";
import { ID_GENERATOR_TOKEN, type IdGeneratorPort } from "../../shared/ports/id-generator.port";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../shared/ports/clock.port";
import { OUTBOX_PORT } from "@corely/kernel";
import type { OutboxPort } from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { PlatformModule } from "../platform/platform.module";
import { IdentityModule } from "../identity/identity.module";
import { KernelModule } from "../../shared/kernel/kernel.module";
import {
  InvoicePdfStorage,
  InvoicePdfStorageModule,
} from "@/shared/infrastructure/invoice-pdf-storage.module";

import { CompleteUploadUseCase } from "./application/use-cases/complete-upload/complete-upload.usecase";
import { CreateUploadIntentUseCase } from "./application/use-cases/create-upload-intent/create-upload-intent.usecase";
import { GetDownloadUrlUseCase } from "./application/use-cases/get-download-url/get-download-url.usecase";
import { GetDocumentUseCase } from "./application/use-cases/get-document/get-document.usecase";
import { GetInvoicePdfUseCase } from "./application/use-cases/get-invoice-pdf/get-invoice-pdf.usecase";
import { GetPublicFileUrlUseCase } from "./application/use-cases/get-public-file-url/get-public-file-url.usecase";
import { LinkDocumentUseCase } from "./application/use-cases/link-document/link-document.usecase";
import { ListLinkedDocumentsUseCase } from "./application/use-cases/list-linked-documents/list-linked-documents.usecase";
import { RequestInvoicePdfUseCase } from "./application/use-cases/request-invoice-pdf/request-invoice-pdf.usecase";
import { UnlinkDocumentUseCase } from "./application/use-cases/unlink-document/unlink-document.usecase";
import { UploadFileUseCase } from "./application/use-cases/upload-file/upload-file.usecase";
import { ProxyDownloadUseCase } from "./application/use-cases/proxy-download/proxy-download.usecase";

import { ReadStoredInvoicePdfUseCase } from "./application/use-cases/read-stored-invoice-pdf.usecase";
import { PrismaInvoicePdfPublicationAdapter } from "./infrastructure/prisma/prisma-invoice-pdf-publication.adapter";

@Module({
  imports: [
    forwardRef(() => IdentityModule),
    forwardRef(() => PlatformModule),
    KernelModule,
    InvoicePdfStorageModule,
    DataModule,
  ],
  controllers: [DocumentsController, InvoicePdfController, PublicDocumentsController],
  providers: [
    { provide: INVOICE_PDF_PUBLICATION, useClass: PrismaInvoicePdfPublicationAdapter },
    {
      provide: ReadStoredInvoicePdfUseCase,
      useFactory: (
        documents: PrismaDocumentRepoAdapter,
        files: PrismaFileRepoAdapter,
        storage: InvoicePdfStorage
      ) => new ReadStoredInvoicePdfUseCase(documents, files, storage.forFile),
      inject: [PrismaDocumentRepoAdapter, PrismaFileRepoAdapter, InvoicePdfStorage],
    },
    PersonnelDocumentsAdapter,
    VendorBillDocumentsAdapter,
    PrivateEmailOriginalsAdapter,
    { provide: FINANCE_ORIGINALS, useExisting: FINANCE_PRIVATE_ORIGINALS },
    { provide: VietnameseEInvoiceXmlPort, useClass: VietnameseEInvoiceXmlAdapter },
    TaskAttachmentsAdapter,
    { provide: CRM_NOTE_DOCUMENTS, useClass: CrmNoteDocumentsAdapter },
    { provide: CRM_TABULAR_DOCUMENTS, useClass: CrmTabularDocumentsAdapter },
    { provide: TASK_ATTACHMENTS, useExisting: TaskAttachmentsAdapter },
    EquipmentDocumentsAdapter,
    { provide: EQUIPMENT_DOCUMENTS, useExisting: EquipmentDocumentsAdapter },
    { provide: EXPENSE_RECEIPT_DOCUMENTS, useClass: ExpenseReceiptDocumentsAdapter },
    { provide: FINANCE_EVIDENCE_DOCUMENTS, useClass: FinanceEvidenceDocumentsAdapter },
    { provide: VENDOR_BILL_DOCUMENTS, useExisting: VendorBillDocumentsAdapter },
    { provide: PERSONNEL_DOCUMENTS, useExisting: PersonnelDocumentsAdapter },
    { provide: OperationalRequestDocuments, useClass: OperationalRequestDocumentsAdapter },
    { provide: SupportTicketDocuments, useClass: SupportTicketDocumentsAdapter },
    { provide: CandidateDocuments, useClass: CandidateDocumentsAdapter },
    { provide: PROCEDURE_DOCUMENTS, useClass: ProcedureDocumentsAdapter },
    { provide: TemplateDocuments, useClass: PrismaTemplateDocuments },
    PrismaDocumentRepoAdapter,
    PrismaFileRepoAdapter,
    PrismaDocumentLinkAdapter,
    {
      provide: GcsObjectStorageAdapter,
      useFactory: (env: EnvService) => {
        const client = createGcsClient({
          projectId: env.GOOGLE_CLOUD_PROJECT,
          keyFilename: env.GOOGLE_APPLICATION_CREDENTIALS,
        });
        return new GcsObjectStorageAdapter(client, env.STORAGE_BUCKET);
      },
      inject: [EnvService],
    },
    {
      provide: FINANCE_OBJECT_STORAGE,
      useFactory: (env: EnvService, gcs: GcsObjectStorageAdapter) =>
        documentObjectStorage(env, gcs),
      inject: [EnvService, GcsObjectStorageAdapter],
    },
    financePrivateOriginalsProvider,
    {
      provide: CreateUploadIntentUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        storage: GcsObjectStorageAdapter,
        idGen: IdGeneratorPort,
        clock: ClockPort,
        env: EnvService
      ) =>
        new CreateUploadIntentUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          fileRepo,
          objectStorage: storage,
          idGenerator: idGen,
          clock,
          uploadTtlSeconds: env.SIGNED_URL_UPLOAD_TTL_SECONDS,
          keyPrefix: env.STORAGE_KEY_PREFIX,
          maxUploadBytes: env.MAX_UPLOAD_BYTES,
        }),
      inject: [
        PrismaDocumentRepoAdapter,
        PrismaFileRepoAdapter,
        GcsObjectStorageAdapter,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        EnvService,
      ],
    },
    {
      provide: CompleteUploadUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        storage: GcsObjectStorageAdapter,
        clock: ClockPort
      ) =>
        new CompleteUploadUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          fileRepo,
          objectStorage: storage,
          clock,
        }),
      inject: [
        PrismaDocumentRepoAdapter,
        PrismaFileRepoAdapter,
        GcsObjectStorageAdapter,
        CLOCK_PORT_TOKEN,
      ],
    },
    {
      provide: GetDownloadUrlUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        storage: InvoicePdfStorage,
        env: EnvService
      ) =>
        new GetDownloadUrlUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          fileRepo,
          objectStorage: storage.writer,
          storageForFile: storage.forFile,
          downloadTtlSeconds: env.SIGNED_URL_DOWNLOAD_TTL_SECONDS,
        }),
      inject: [PrismaDocumentRepoAdapter, PrismaFileRepoAdapter, InvoicePdfStorage, EnvService],
    },
    {
      provide: GetDocumentUseCase,
      useFactory: (documentRepo: PrismaDocumentRepoAdapter, fileRepo: PrismaFileRepoAdapter) =>
        new GetDocumentUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          fileRepo,
        }),
      inject: [PrismaDocumentRepoAdapter, PrismaFileRepoAdapter],
    },
    {
      provide: GetPublicFileUrlUseCase,
      useFactory: (
        fileRepo: PrismaFileRepoAdapter,
        storage: GcsObjectStorageAdapter,
        env: EnvService
      ) =>
        new GetPublicFileUrlUseCase({
          logger: new NestLoggerAdapter(),
          fileRepo,
          objectStorage: storage,
          downloadTtlSeconds: env.SIGNED_URL_DOWNLOAD_TTL_SECONDS,
        }),
      inject: [PrismaFileRepoAdapter, GcsObjectStorageAdapter, EnvService],
    },
    {
      provide: LinkDocumentUseCase,
      useFactory: (documentRepo: PrismaDocumentRepoAdapter, linkRepo: PrismaDocumentLinkAdapter) =>
        new LinkDocumentUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          linkRepo,
        }),
      inject: [PrismaDocumentRepoAdapter, PrismaDocumentLinkAdapter],
    },
    {
      provide: ListLinkedDocumentsUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        linkRepo: PrismaDocumentLinkAdapter,
        fileRepo: PrismaFileRepoAdapter
      ) =>
        new ListLinkedDocumentsUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          linkRepo,
          fileRepo,
        }),
      inject: [PrismaDocumentRepoAdapter, PrismaDocumentLinkAdapter, PrismaFileRepoAdapter],
    },
    {
      provide: RequestInvoicePdfUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        linkRepo: PrismaDocumentLinkAdapter,
        storage: InvoicePdfStorage,
        outbox: OutboxPort,
        idGen: IdGeneratorPort,
        clock: ClockPort,
        env: EnvService
      ) =>
        new RequestInvoicePdfUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          fileRepo,
          linkRepo,
          objectStorage: storage.writer,
          storageForFile: storage.forFile,
          outbox,
          idGenerator: idGen,
          clock,
          downloadTtlSeconds: env.SIGNED_URL_DOWNLOAD_TTL_SECONDS,
          keyPrefix: env.STORAGE_KEY_PREFIX,
        }),
      inject: [
        PrismaDocumentRepoAdapter,
        PrismaFileRepoAdapter,
        PrismaDocumentLinkAdapter,
        InvoicePdfStorage,
        OUTBOX_PORT,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        EnvService,
      ],
    },
    {
      provide: GetInvoicePdfUseCase,
      useFactory: (
        requestInvoicePdf: RequestInvoicePdfUseCase,
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        storage: InvoicePdfStorage,
        env: EnvService
      ) =>
        new GetInvoicePdfUseCase({
          logger: new NestLoggerAdapter(),
          requestInvoicePdf,
          documentRepo,
          fileRepo,
          objectStorage: storage.writer,
          storageForFile: storage.forFile,
          downloadTtlSeconds: env.SIGNED_URL_DOWNLOAD_TTL_SECONDS,
          defaultWaitMs: 15000,
          maxWaitMs: 30000,
          pollInitialMs: 250,
          pollMaxMs: 1500,
          pollJitterMs: 100,
          pendingRetryAfterMs: 1000,
        }),
      inject: [
        RequestInvoicePdfUseCase,
        PrismaDocumentRepoAdapter,
        PrismaFileRepoAdapter,
        InvoicePdfStorage,
        EnvService,
      ],
    },
    {
      provide: UnlinkDocumentUseCase,
      useFactory: (linkRepo: PrismaDocumentLinkAdapter) =>
        new UnlinkDocumentUseCase({
          logger: new NestLoggerAdapter(),
          linkRepo,
        }),
      inject: [PrismaDocumentLinkAdapter],
    },
    {
      provide: UploadFileUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        storage: GcsObjectStorageAdapter,
        idGen: IdGeneratorPort,
        clock: ClockPort,
        env: EnvService
      ) =>
        new UploadFileUseCase({
          logger: new NestLoggerAdapter(),
          documentRepo,
          fileRepo,
          objectStorage: storage,
          idGenerator: idGen,
          clock,
          keyPrefix: env.STORAGE_KEY_PREFIX,
          maxUploadBytes: env.MAX_UPLOAD_BYTES,
        }),
      inject: [
        PrismaDocumentRepoAdapter,
        PrismaFileRepoAdapter,
        GcsObjectStorageAdapter,
        ID_GENERATOR_TOKEN,
        CLOCK_PORT_TOKEN,
        EnvService,
      ],
    },
    {
      provide: ProxyDownloadUseCase,
      useFactory: (
        documentRepo: PrismaDocumentRepoAdapter,
        fileRepo: PrismaFileRepoAdapter,
        storage: InvoicePdfStorage
      ) =>
        new ProxyDownloadUseCase({
          documentRepo,
          fileRepo,
          objectStorage: storage.writer,
          storageForFile: storage.forFile,
        }),
      inject: [PrismaDocumentRepoAdapter, PrismaFileRepoAdapter, InvoicePdfStorage],
    },
    {
      provide: DocumentsApplication,
      useFactory: (
        createUploadIntent: CreateUploadIntentUseCase,
        completeUpload: CompleteUploadUseCase,
        getDownloadUrl: GetDownloadUrlUseCase,
        getDocument: GetDocumentUseCase,
        getPublicFileUrl: GetPublicFileUrlUseCase,
        getInvoicePdf: GetInvoicePdfUseCase,
        linkDocument: LinkDocumentUseCase,
        listLinkedDocuments: ListLinkedDocumentsUseCase,
        requestInvoicePdf: RequestInvoicePdfUseCase,
        unlinkDocument: UnlinkDocumentUseCase,
        uploadFile: UploadFileUseCase,
        proxyDownload: ProxyDownloadUseCase
      ) =>
        new DocumentsApplication(
          createUploadIntent,
          completeUpload,
          getDownloadUrl,
          getDocument,
          getPublicFileUrl,
          getInvoicePdf,
          linkDocument,
          listLinkedDocuments,
          requestInvoicePdf,
          unlinkDocument,
          uploadFile,
          proxyDownload
        ),
      inject: [
        CreateUploadIntentUseCase,
        CompleteUploadUseCase,
        GetDownloadUrlUseCase,
        GetDocumentUseCase,
        GetPublicFileUrlUseCase,
        GetInvoicePdfUseCase,
        LinkDocumentUseCase,
        ListLinkedDocumentsUseCase,
        RequestInvoicePdfUseCase,
        UnlinkDocumentUseCase,
        UploadFileUseCase,
        ProxyDownloadUseCase,
      ],
    },
  ],
  exports: [
    VietnameseEInvoiceXmlPort,
    CRM_TABULAR_DOCUMENTS,
    CRM_NOTE_DOCUMENTS,
    INVOICE_PDF_PUBLICATION,
    ReadStoredInvoicePdfUseCase,
    TASK_ATTACHMENTS,
    EQUIPMENT_DOCUMENTS,
    FINANCE_ORIGINALS,
    EXPENSE_RECEIPT_DOCUMENTS,
    FINANCE_EVIDENCE_DOCUMENTS,
    VENDOR_BILL_DOCUMENTS,
    PERSONNEL_DOCUMENTS,
    PROCEDURE_DOCUMENTS,
    TemplateDocuments,
    OperationalRequestDocuments,
    SupportTicketDocuments,
    CandidateDocuments,
    DocumentsApplication,
    GcsObjectStorageAdapter,
    ListLinkedDocumentsUseCase,
    GetDownloadUrlUseCase,
  ],
})
export class DocumentsModule {}
