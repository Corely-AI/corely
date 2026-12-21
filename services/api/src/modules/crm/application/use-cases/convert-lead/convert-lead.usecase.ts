import { createHash } from "node:crypto";
import {
  BaseUseCase,
  type UseCaseContext,
  type Result,
  type UseCaseError,
  ValidationError,
  ForbiddenError,
  NotFoundError,
  ok,
  isErr,
  err,
  type ClockPort,
  type LoggerPort,
  RequireTenant,
  type TransactionalIdempotencyPort,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
} from "@corely/kernel";
import type { ConvertLeadInput, ConvertLeadOutput } from "@corely/contracts";
import type { LeadRepoPort } from "../../ports/lead-repository.port";
import type { PartyApplication, PartyQueryPort } from "../../../../party/public";
import type { CreateDealUseCase } from "../create-deal/create-deal.usecase";

import type { CrmNoReplyReminderService } from "../../services/crm-no-reply-reminder.service";

type Conversion = ConvertLeadInput & { canCreateContact?: boolean };

type Deps = {
  logger: LoggerPort;
  leadRepo: LeadRepoPort;
  partyApp: PartyApplication;
  parties: PartyQueryPort;
  createDeal: CreateDealUseCase;
  clock: ClockPort;
  commands: TransactionalIdempotencyPort;
  audit: AuditPort;
  outbox: OutboxPort;
  reminders: CrmNoReplyReminderService;
};

@RequireTenant()
export class ConvertLeadUseCase extends BaseUseCase<Conversion, ConvertLeadOutput> {
  constructor(private readonly deps: Deps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: Conversion,
    ctx: UseCaseContext
  ): Promise<Result<ConvertLeadOutput, UseCaseError>> {
    const tenantId = ctx.tenantId;
    if (!tenantId) {
      return err(new ValidationError("Tenant ID required"));
    }
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify([
          input.existingPartyId ?? null,
          input.existingCompanyId ?? null,
          input.createNewContact ?? false,
          input.dealTitle || null,
          input.assignToUserId ?? null,
          ...(input.linkVersion ? [{ linkVersion: input.linkVersion }] : []),
          ...(input.createDeal === false ? [false] : []),
        ])
      )
      .digest("hex");

    const result = await this.deps.commands.runTransactional(
      JSON.stringify(["crm.lead.convert", tenantId, input.leadId]),
      async (transaction) => {
        const lead = await this.deps.leadRepo.findById(tenantId, input.leadId, transaction);
        if (!lead) {
          throw new NotFoundError("Lead not found");
        }
        if (lead.status === "CONVERTED") {
          throw new ValidationError("Lead already converted");
        }

        if (input.linkVersion !== undefined && input.linkVersion !== lead.linkVersion) {
          throw new ValidationError("Lead changed. Reload before converting.");
        }
        if (
          (lead.personId &&
            (input.createNewContact ||
              (input.existingPartyId && input.existingPartyId !== lead.personId))) ||
          (lead.companyId && input.existingCompanyId && input.existingCompanyId !== lead.companyId)
        ) {
          throw new ValidationError("Update the lead links before converting.");
        }
        const companyId = lead.companyId ?? input.existingCompanyId;
        if (input.existingPartyId && input.createNewContact) {
          throw new ValidationError("Choose an existing Party or create a new contact");
        }
        if (
          companyId &&
          input.createNewContact &&
          !lead.firstName?.trim() &&
          !lead.lastName?.trim()
        ) {
          throw new ValidationError("Use the selected company or provide a person name");
        }
        const linkedId =
          lead.convertedPartyId ??
          lead.personId ??
          input.existingPartyId ??
          (input.createNewContact ? undefined : companyId);
        let contact;
        let company = null;
        if (companyId) {
          company = await this.getParty(tenantId, companyId, transaction);
          if (company.kind !== "ORGANIZATION") {
            throw new ValidationError("Select an organization for the company");
          }
        }
        if (linkedId) {
          contact =
            linkedId === company?.id
              ? company
              : await this.getParty(tenantId, linkedId, transaction);
        } else {
          if (!input.canCreateContact) {
            throw new ForbiddenError("Creating a contact requires party.customers.manage");
          }
          if (
            !input.createNewContact &&
            lead.email &&
            (await this.deps.parties.hasMatchingEmail(tenantId, lead.email, transaction))
          ) {
            throw new ValidationError(
              "Choose the existing customer or explicitly create a new contact"
            );
          }
          const personName = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
          const created = await this.deps.partyApp.createCustomer.execute(
            {
              role: "CONTACT",
              kind: personName || !lead.companyName ? "INDIVIDUAL" : "ORGANIZATION",
              displayName: personName || lead.companyName || lead.email || "Unknown Contact",
              firstName: lead.firstName ?? undefined,
              lastName: lead.lastName ?? undefined,
              organizationName: lead.companyName ?? undefined,
              email: lead.email ?? undefined,
              phone: lead.phone ?? undefined,
              notes: lead.notes ?? undefined,
            },
            { ...ctx, transaction }
          );
          if (isErr(created)) {
            throw created.error;
          }
          contact = await this.getParty(tenantId, created.value.customer.id, transaction);
        }

        let deal: ConvertLeadOutput["deal"] = null;
        if (input.createDeal !== false) {
          const createdDeal = await this.deps.createDeal.execute(
            {
              title:
                input.dealTitle || lead.title || `${lead.companyName || contact.displayName} Deal`,
              partyId: contact.id,
              companyId: company?.id,
              currency: "EUR",
              ownerUserId: input.assignToUserId ?? lead.ownerUserId ?? undefined,
            },
            { ...ctx, transaction }
          );
          if (isErr(createdDeal)) {
            throw createdDeal.error;
          }
          deal = createdDeal.value.deal;
        }
        lead.convert(deal?.id ?? null, contact.id, this.deps.clock.now(), company?.id ?? null);
        await this.deps.leadRepo.update(tenantId, lead, transaction);
        await this.deps.reminders.cancel(
          tenantId,
          { reason: "LEAD_CLOSED", leadId: lead.id },
          transaction
        );

        const links = {
          dealId: deal?.id ?? null,
          contactId: contact.id,
          companyId: company?.id ?? null,
        };
        await this.deps.audit.log(
          {
            tenantId,
            userId: ctx.userId ?? "system",
            action: "crm.lead.convert",
            entityType: "lead",
            entityId: lead.id,
            metadata: links,
          },
          transaction
        );
        await this.deps.outbox.enqueue(
          {
            eventType: deal ? "crm.lead.converted" : "crm.lead.identity.converted",
            tenantId,
            correlationId: ctx.correlationId,
            payload: { leadId: lead.id, ...links },
          },
          transaction
        );
        return { deal, contact, company };
      },
      requestHash
    );
    return ok(result);
  }

  private async getParty(tenantId: string, id: string, tx: TransactionContext) {
    const party = await this.deps.parties.getSalesIdentity(tenantId, id, tx);
    if (!party) {
      throw new NotFoundError("Customer or contact not found");
    }
    if (party.archivedAt) {
      throw new ValidationError("Restore the selected record before conversion");
    }
    return party;
  }
}
