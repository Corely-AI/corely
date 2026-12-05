import type {
  InvoiceTimeCommand,
  InvoiceTimeCommandResult,
  InvoiceTimeEntry,
  InvoiceTimeState,
} from "@corely/contracts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  isErr,
  type AuditPort,
  type IdGeneratorPort,
  type TimeService,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { previewInvoiceTime, quantityFromSeconds } from "../../domain/invoice-time";
import { validateInvoiceCurrency } from "../../domain/invoice-money";
import type { CustomerQueryPort } from "../ports/customer-query.port";
import type { InvoiceRepoPort } from "../ports/invoice-repository.port";
import type {
  InvoiceTimeRepositoryPort,
  InvoiceTimeScope,
} from "../ports/invoice-time-repository.port";
import type { CreateInvoiceUseCase } from "./create-invoice/create-invoice.usecase";

type Deps = {
  repository: InvoiceTimeRepositoryPort;
  invoices: Pick<InvoiceRepoPort, "findById">;
  createInvoice: Pick<CreateInvoiceUseCase, "execute">;
  customers: CustomerQueryPort;
  ids: IdGeneratorPort;
  time: TimeService;
  audit: AuditPort;
};

export class InvoiceTimeUseCase {
  constructor(private readonly deps: Deps) {}

  async get(month: string | undefined, ctx: UseCaseContext): Promise<InvoiceTimeState> {
    const scope = this.scope(ctx);
    const today = await this.deps.time.todayInTenant(scope.tenantId);
    const selectedMonth = month ?? today.slice(0, 7);
    const [projects, { entries }, session] = await Promise.all([
      this.deps.repository.projects(scope),
      this.monthEntries(scope, selectedMonth),
      this.deps.repository.session(scope),
    ]);
    return {
      today,
      month: selectedMonth,
      projects: projects.sort((left, right) => left.name.localeCompare(right.name)),
      entries: entries.sort(
        (left, right) =>
          right.workDate.localeCompare(left.workDate) || right.id.localeCompare(left.id)
      ),
      ...session,
      previews: previewInvoiceTime(projects, entries),
    };
  }

  async command(command: InvoiceTimeCommand, key: string, ctx: UseCaseContext) {
    const scope = this.scope(ctx);
    const fingerprint = JSON.stringify(command);
    return this.deps.repository.transaction(scope, async (tx) => {
      const replay = await this.deps.repository.replay(scope, key, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictError("This request key already belongs to a different action.");
        }
        return replay.result;
      }
      const result = await this.apply(command, scope, ctx, tx);
      await this.deps.repository.saveReplay(scope, key, { fingerprint, result }, tx);
      return result;
    });
  }

  private async apply(
    command: InvoiceTimeCommand,
    scope: InvoiceTimeScope,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<InvoiceTimeCommandResult> {
    const { repository, ids, time } = this.deps;
    if (command.kind === "create-project") {
      const { name, customerPartyId, currency, hourlyRateCents } = command;
      validateInvoiceCurrency(currency);
      if (currency === "VND") {
        throw new ValidationError("Time billing requires a supported two-decimal currency.");
      }
      const customer = await this.deps.customers.getCustomerBillingSnapshot(
        scope.tenantId,
        customerPartyId
      );
      if (!customer) {
        throw new NotFoundError("Customer not found.");
      }
      const id = ids.newId();
      await repository.saveProject(
        scope,
        {
          id,
          name,
          customerPartyId,
          customerName: customer.displayName,
          currency,
          hourlyRateCents,
        },
        tx
      );
      return { projectId: id };
    }

    if (command.kind === "create-draft") {
      return this.createDraft(command, scope, ctx, tx);
    }

    const projects = await repository.projects(scope, tx);
    if (command.kind !== "stop" && !projects.some(({ id }) => id === command.projectId)) {
      throw new NotFoundError("Project not found.");
    }

    switch (command.kind) {
      case "start": {
        const session = await repository.session(scope, tx);
        if (session.timer) {
          throw new ConflictError("Stop the running timer before starting another one.");
        }
        const startedAt = time.nowUtc();
        const workDate = await time.instantToTenantLocalDate(scope.tenantId, startedAt);
        await repository.saveSession(
          scope,
          {
            timer: {
              id: ids.newId(),
              projectId: command.projectId,
              startedAt: startedAt.toISOString(),
              workDate,
            },
            lastProjectId: command.projectId,
          },
          tx
        );
        return {};
      }
      case "stop": {
        const session = await repository.session(scope, tx);
        if (!session.timer || session.timer.id !== command.timerId) {
          throw new ConflictError("This timer is no longer running.");
        }
        const { id, projectId, workDate, startedAt } = session.timer;
        const durationSeconds = Math.max(
          1,
          Math.round((time.nowUtc().getTime() - Date.parse(startedAt)) / 1000)
        );
        await repository.saveEntry(
          scope,
          {
            id,
            projectId,
            workDate,
            description: "",
            durationSeconds,
            revision: 0,
            invoiceId: null,
          },
          tx
        );
        await repository.saveSession(scope, { ...session, timer: null }, tx);
        return {};
      }
      case "add-entry": {
        const { projectId, workDate, description, durationSeconds } = command;
        if (workDate > (await time.todayInTenant(scope.tenantId))) {
          throw new ValidationError("The work date cannot be in the future.");
        }
        await repository.saveEntry(
          scope,
          {
            id: ids.newId(),
            projectId,
            workDate,
            description,
            durationSeconds,
            revision: 0,
            invoiceId: null,
          },
          tx
        );
        return {};
      }
      case "edit-entry": {
        const { entryId, month, revision, projectId, description, durationSeconds } = command;
        const { entries } = await this.monthEntries(scope, month, tx);
        const entry = entries.find(({ id }) => id === entryId);
        if (!entry) {
          throw new NotFoundError("Time entry not found.");
        }
        if (entry.revision !== revision || entry.invoiceId) {
          throw new ConflictError(
            "This entry changed or is on an invoice. Refresh before editing."
          );
        }
        await repository.saveEntry(
          scope,
          { ...entry, projectId, description, durationSeconds, revision: revision + 1 },
          tx
        );
        return {};
      }
    }
  }

  private async createDraft(
    command: Extract<InvoiceTimeCommand, { kind: "create-draft" }>,
    scope: InvoiceTimeScope,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const { repository, createInvoice, audit } = this.deps;
    const { month, customerPartyId, currency, version } = command;
    const [projects, { entries }, { timer }] = await Promise.all([
      repository.projects(scope, tx),
      this.monthEntries(scope, month, tx),
      repository.session(scope, tx),
    ]);
    const runningProject = projects.find(({ id }) => id === timer?.projectId);
    if (
      timer?.workDate.startsWith(month) &&
      runningProject?.customerPartyId === customerPartyId &&
      runningProject.currency === currency
    ) {
      throw new ConflictError("Stop this client's timer before drafting the invoice.");
    }
    const preview = previewInvoiceTime(projects, entries).find(
      (item) => item.customerPartyId === customerPartyId && item.currency === currency
    );
    if (!preview || preview.version !== version) {
      throw new ConflictError("The unbilled time changed. Review the updated invoice preview.");
    }
    const result = await createInvoice.execute(
      {
        customerPartyId,
        currency,
        timeBillingMonth: month,
        transaction: tx,
        lineItems: preview.lines.map((line) => ({
          description: `${line.name} · ${month} (h)`,
          qty: quantityFromSeconds(line.durationSeconds),
          unitPriceCents: line.hourlyRateCents,
        })),
      },
      ctx
    );
    if (isErr(result)) {
      throw result.error;
    }
    const invoiceId = result.value.invoice.id;
    const toClaim = new Set(preview.entryIds);
    for (const entry of entries) {
      if (toClaim.has(entry.id)) {
        await repository.saveEntry(
          scope,
          { ...entry, invoiceId, revision: entry.revision + 1 },
          tx
        );
      }
    }
    await audit.log(
      {
        tenantId: scope.tenantId,
        userId: scope.userId,
        action: "invoice.created_from_time",
        entityType: "Invoice",
        entityId: invoiceId,
        metadata: { workspaceId: scope.workspaceId, month, entryCount: toClaim.size },
      },
      tx
    );
    return { invoiceId };
  }

  private async monthEntries(scope: InvoiceTimeScope, month: string, tx?: TransactionContext) {
    const entries = await this.deps.repository.entries(scope, month, tx);
    const invoiceIds = new Set(entries.flatMap(({ invoiceId }) => (invoiceId ? [invoiceId] : [])));
    const released = new Set<string>();
    for (const id of invoiceIds) {
      const invoice = await this.deps.invoices.findById(scope.workspaceId, id, tx);
      if (invoice?.status === "CANCELED" && !invoice.issuedAt) {
        released.add(id);
      }
    }
    return {
      entries: entries.map(
        (entry): InvoiceTimeEntry =>
          entry.invoiceId && released.has(entry.invoiceId) ? { ...entry, invoiceId: null } : entry
      ),
    };
  }

  private scope({ tenantId, workspaceId, userId }: UseCaseContext): InvoiceTimeScope {
    if (!tenantId || !workspaceId || !userId) {
      throw new ValidationError("Tenant, workspace and user context are required.");
    }
    return { tenantId, workspaceId, userId };
  }
}
