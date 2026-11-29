import { createHash } from "node:crypto";
import {
  InvoiceMcpDraftCommandSchema,
  InvoiceMcpLookupInputSchema,
  type InvoiceDto,
  type InvoiceMcpDraftCommand,
  type InvoiceMcpDraftPreview,
  type InvoiceMcpLookupOutput,
  type InvoiceMcpSavedDraft,
} from "@corely/contracts";
import {
  ConflictError,
  NotFoundError,
  UseCaseError,
  ValidationError,
  isErr,
  parseLocalDate,
  type ClockPort,
  type Result,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import type { TenantEntitlementService } from "../../../platform/public";
import type { InvoicesApplication } from "../invoices.application";
import type { InvoiceRepoPort } from "../ports/invoice-repository.port";
import { toInvoiceDto } from "./shared/invoice-dto.mapper";
import type { InvoiceMcpDraftOptions } from "./shared/invoice-mcp-draft-options";

type InvoiceMcpDependencies = {
  invoices: Pick<InvoicesApplication, "listInvoices" | "createInvoice" | "updateInvoice">;
  repo: Pick<InvoiceRepoPort, "findById">;
  permissions: Pick<GetWorkspacePermissionsUseCase, "execute">;
  entitlements: Pick<TenantEntitlementService, "isAppEnabled">;
  clock: ClockPort;
};

type DraftSnapshot = InvoiceMcpDraftPreview["after"];

export class InvoiceMcpUseCase {
  constructor(private readonly deps: InvoiceMcpDependencies) {}

  async authorize(permission: "read" | "write", ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId || ctx.tenantAdminRoleId) {
      throw new ForbiddenException("Invoice workspace access required.");
    }
    const { permissions } = await this.deps.permissions.execute(
      { ...ctx, tenantId, workspaceId, userId },
      tx
    );
    const required = permission === "read" ? "sales.invoices.read" : "sales.invoices.manage";
    if (
      permissions.denied.includes(required) ||
      !(permissions.allowAll || permissions.allowed.includes(required)) ||
      !(await this.deps.entitlements.isAppEnabled(tenantId, "invoices", tx))
    ) {
      throw new ForbiddenException("Invoice access denied.");
    }
    return { tenantId, workspaceId, userId };
  }

  async lookup(input: unknown, ctx: UseCaseContext): Promise<InvoiceMcpLookupOutput> {
    const scope = await this.authorize("read", ctx);
    const parsed = InvoiceMcpLookupInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException("Invalid invoice lookup filters.");
    }
    const { status, dueFrom, dueTo } = parsed.data;
    const { items } = unwrap(
      await this.deps.invoices.listInvoices.listForMcp(
        {
          status,
          dueFrom: dueFrom ? parseLocalDate(dueFrom) : undefined,
          dueTo: dueTo ? parseLocalDate(dueTo) : undefined,
        },
        { ...ctx, ...scope }
      )
    );
    return {
      invoices: items.slice(0, 10).map((invoice) => ({
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
        dueDate: invoice.dueDate,
        currency: invoice.currency,
        amountDueCents: invoice.totals.dueCents,
        sourceUrl: sourceUrl(invoice.id, scope.workspaceId),
      })),
      retrievedAt: this.deps.clock.now().toISOString(),
      truncated: items.length > 10,
    };
  }

  async previewDraft(
    input: InvoiceMcpDraftCommand,
    ctx: UseCaseContext
  ): Promise<{ precondition: string; preview: InvoiceMcpDraftPreview }> {
    const scope = await this.authorize("write", ctx);
    const command = parseCommand(input);
    let revision: number | null = null;
    let before: DraftSnapshot | null = null;
    if (command.operation === "invoice.updateDraft") {
      const original = await this.deps.repo.findById(scope.workspaceId, command.input.invoiceId);
      if (!original) {
        throw new NotFoundException("Invoice not found.");
      }
      if (original.status !== "DRAFT") {
        throw new ConflictException("Only drafts can be updated.");
      }
      revision = original.revision;
      before = snapshot(toInvoiceDto(original));
    }
    const after = snapshot(
      await this.runDraft(command, { ...ctx, ...scope }, revision, { previewOnly: true })
    );
    return { precondition: proof(command, revision, after), preview: { before, after } };
  }

  async applyDraft(
    input: InvoiceMcpDraftCommand,
    ctx: UseCaseContext,
    tx: TransactionContext,
    precondition?: string
  ): Promise<InvoiceMcpSavedDraft> {
    const scope = await this.authorize("write", ctx, tx);
    const command = parseCommand(input);
    const match = /^(new|0|[1-9][0-9]{0,9})\.[a-f0-9]{64}$/.exec(precondition ?? "");
    if (!match) {
      throw changed();
    }
    const revision = match[1] === "new" ? null : Number(match[1]);
    const invoice = await this.runDraft(command, { ...ctx, ...scope }, revision, {
      transaction: tx,
      verify: (after) => {
        if (proof(command, revision, snapshot(after)) !== precondition) {
          throw changed();
        }
      },
    });
    return { id: invoice.id, sourceUrl: sourceUrl(invoice.id, scope.workspaceId) };
  }

  private async runDraft(
    command: InvoiceMcpDraftCommand,
    ctx: UseCaseContext,
    revision: number | null,
    options: InvoiceMcpDraftOptions
  ) {
    try {
      if (command.operation === "invoice.createDraft" && revision === null) {
        return unwrap(
          await this.deps.invoices.createInvoice.executeMcpDraft(command.input, ctx, options)
        ).invoice;
      }
      if (command.operation === "invoice.updateDraft" && revision !== null) {
        return unwrap(
          await this.deps.invoices.updateInvoice.executeMcpDraft(command.input, ctx, {
            ...options,
            revision,
          })
        ).invoice;
      }
      throw changed();
    } catch (error) {
      if (error instanceof UseCaseError) {
        throw toHttpError(error);
      }
      throw error;
    }
  }
}

function parseCommand(input: unknown) {
  const parsed = InvoiceMcpDraftCommandSchema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestException("Invalid invoice draft request.");
  }
  return parsed.data;
}

function snapshot(invoice: InvoiceDto): DraftSnapshot {
  return {
    customerPartyId: invoice.customerPartyId,
    customerName: invoice.billToName ?? null,
    currency: invoice.currency,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    lineItems: invoice.lineItems.map(({ description, qty, unitPriceCents }) => ({
      description,
      qty,
      unitPriceCents,
    })),
    totals: invoice.totals,
  };
}

function proof(command: InvoiceMcpDraftCommand, revision: number | null, invoice: DraftSnapshot) {
  const hash = createHash("sha256").update(JSON.stringify({ command, invoice })).digest("hex");
  return `${revision ?? "new"}.${hash}`;
}

function sourceUrl(invoiceId: string, workspaceId: string) {
  return `/invoices/${encodeURIComponent(invoiceId)}?workspaceId=${encodeURIComponent(workspaceId)}`;
}

function changed() {
  return new ConflictException("Invoice draft changed. Review a new proposal.");
}

function unwrap<T>(result: Result<T, UseCaseError>) {
  if (isErr(result)) {
    throw toHttpError(result.error);
  }
  return result.value;
}

function toHttpError(error: UseCaseError) {
  if (error instanceof NotFoundError) {
    return new NotFoundException("Invoice or customer not found.");
  }
  if (error instanceof ConflictError) {
    return changed();
  }
  if (error instanceof ValidationError) {
    return new BadRequestException("Invalid invoice draft request.");
  }
  return error;
}
