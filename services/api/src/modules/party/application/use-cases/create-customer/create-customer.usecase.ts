import {
  BaseUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  err,
  ok,
  isErr,
} from "@corely/kernel";
import {
  CustomerBillingAddressSchema,
  PartySocialLinksSchema,
  type CreateCustomerInput,
  type CreateCustomerOutput,
} from "@corely/contracts";
import {
  CUSTOMER_CREATION_POLICY_REJECTED,
  customerCreationRejection,
  type CustomerCreationRegistration,
} from "@corely/customers/extensions";
import { type PartyRepoPort } from "../../ports/party-repository.port";
import { PartyAggregate } from "../../../domain/party.aggregate";
import type { Address } from "../../../domain/address";
import { toCustomerDto } from "../../mappers/customer-dto.mapper";
import type {
  CustomFieldsWritePort,
  DimensionsWritePort,
} from "../../../../platform-custom-attributes/application/ports/custom-attributes.ports";

type Deps = {
  logger: LoggerPort;
  partyRepo: PartyRepoPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  dimensionsWritePort: DimensionsWritePort;
  customFieldsWritePort: CustomFieldsWritePort;
  policies?: readonly CustomerCreationRegistration[];
  commands?: TransactionalIdempotencyPort;
};

export class CreateCustomerUseCase extends BaseUseCase<CreateCustomerInput, CreateCustomerOutput> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  protected validate(input: CreateCustomerInput): CreateCustomerInput {
    if (!input.displayName.trim()) {
      throw new ValidationError("displayName is required");
    }
    return input;
  }

  protected async handle(
    input: CreateCustomerInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateCustomerOutput, UseCaseError>> {
    if (!ctx.tenantId) {
      return err(new ValidationError("tenantId is required"));
    }
    if (input.idempotencyKey && this.useCaseDeps.commands && !ctx.transaction) {
      const key = JSON.stringify(["party.create", ctx.tenantId, ctx.userId, input.idempotencyKey]);
      return this.useCaseDeps.commands.runTransactional(key, async (transaction) => {
        const result = await this.handle(input, { ...ctx, transaction });
        if (isErr(result)) {
          throw result.error;
        }
        return result;
      });
    }

    const { policies = [] } = this.useCaseDeps;
    // Suppliers and student/guardian creation share this use case but have separate workflows.
    if (!input.role || input.role === "CUSTOMER") {
      const rejection = customerCreationRejection(
        policies,
        { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
        { kind: input.kind ?? "INDIVIDUAL", organizationName: input.organizationName ?? null }
      );
      if (rejection) {
        return err(new ValidationError(rejection, undefined, CUSTOMER_CREATION_POLICY_REJECTED));
      }
    }

    const now = this.useCaseDeps.clock.now();
    const birthday = input.birthday ? new Date(`${input.birthday}T00:00:00.000Z`) : null;
    const billingAddress = input.billingAddress
      ? (CustomerBillingAddressSchema.parse(input.billingAddress) as Address)
      : null;
    const socialLinks = input.socialLinks
      ? PartySocialLinksSchema.parse(input.socialLinks).map((link) => ({
          platform: link.platform,
          url: link.url,
          label: link.label ?? null,
          isPrimary: link.isPrimary ?? false,
        }))
      : undefined;

    const roles: PartyAggregate["roles"] = input.role === "CONTACT" ? [] : ["CUSTOMER"];
    if (input.role && !roles.includes(input.role)) {
      roles.push(input.role);
    }

    const party = PartyAggregate.createParty({
      id: this.useCaseDeps.idGenerator.newId(),
      tenantId: ctx.tenantId,
      displayName: input.displayName,
      roles,
      email: input.email ?? null,
      phone: input.phone ?? null,
      billingAddress,
      vatId: input.vatId ?? null,
      notes: input.notes ?? null,
      tags: input.tags ?? [],
      socialLinks,
      lifecycleStatus: input.lifecycleStatus,
      kind: input.kind,
      firstName: input.firstName,
      lastName: input.lastName,
      organizationName: input.organizationName,
      jobTitle: input.jobTitle,
      department: input.department,
      industry: input.industry,
      website: input.website,
      birthday,
      createdAt: now,
      generateId: () => this.useCaseDeps.idGenerator.newId(),
    });

    const txArgs = ctx.transaction ? ([ctx.transaction] as const) : ([] as const);
    await this.useCaseDeps.partyRepo.createCustomer(ctx.tenantId, party, ...txArgs);
    await this.useCaseDeps.dimensionsWritePort.setEntityAssignments(
      ctx.tenantId,
      "party",
      party.id,
      input.dimensionAssignments ?? [],
      ...txArgs
    );
    await this.useCaseDeps.customFieldsWritePort.setEntityValues(
      ctx.tenantId,
      "party",
      party.id,
      input.customFieldValues ?? {},
      ...txArgs
    );
    return ok({ customer: toCustomerDto(party) });
  }
}
