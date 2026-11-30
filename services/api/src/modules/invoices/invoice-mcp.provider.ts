import type { ClockPort } from "@corely/kernel";
import { CLOCK_PORT_TOKEN } from "../../shared/ports/clock.port";
import { GetWorkspacePermissionsUseCase } from "../identity/public";
import { TenantEntitlementService } from "../platform/public";
import { InvoicesApplication } from "./application/invoices.application";
import { PrismaInvoiceRepoAdapter } from "./infrastructure/adapters/prisma-invoice-repository.adapter";
import { InvoiceMcpUseCase } from "./public";

export const invoiceMcpProvider = {
  provide: InvoiceMcpUseCase,
  useFactory: (
    invoices: InvoicesApplication,
    repo: PrismaInvoiceRepoAdapter,
    permissions: GetWorkspacePermissionsUseCase,
    entitlements: TenantEntitlementService,
    clock: ClockPort
  ) => new InvoiceMcpUseCase({ invoices, repo, permissions, entitlements, clock }),
  inject: [
    InvoicesApplication,
    PrismaInvoiceRepoAdapter,
    GetWorkspacePermissionsUseCase,
    TenantEntitlementService,
    CLOCK_PORT_TOKEN,
  ],
};
