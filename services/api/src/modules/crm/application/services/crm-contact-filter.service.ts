import { Inject, Injectable } from "@nestjs/common";
import {
  CrmEmailPermissionBasisSchema,
  type CrmAudienceSummary,
  type CrmContactFilter,
  type ListCrmIdentities,
} from "@corely/contracts";
import { ValidationError } from "@corely/kernel";
import { CustomizationService } from "../../../customization/public";
import {
  CUSTOM_FIELDS_READ_PORT,
  type CustomFieldsReadPort,
} from "../../../platform-custom-attributes/application/ports/custom-attributes.ports";
import {
  PARTY_QUERY_PORT,
  type PartyQueryPort,
  type SalesAudienceMember,
  type SalesIdentityScope,
} from "../../../party/public";
import {
  CRM_EMAIL_PERMISSION_REPOSITORY,
  CRM_SUPPRESSION_REPOSITORY,
  type CrmEmailPermissionRepositoryPort,
  type CrmSuppressionRepositoryPort,
  type CrmWorkspaceScope,
} from "../ports/crm-audience.port";
import { classifyAudienceMember, coerceCustomFieldValue } from "../../domain/crm-audience";

/** Most contacts a filter, segment or batch may resolve to. */
export const CRM_AUDIENCE_LIMIT = 5000;

type FilterInput = Omit<ListCrmIdentities, "cursor" | "pageSize" | "includeCount">;

export type ClassifiedAudienceMember = SalesAudienceMember & {
  outcome: ReturnType<typeof classifyAudienceMember>;
};

/**
 * Turns the contact filter into a party query. Tags and search run in the party query; custom
 * fields and email permission are resolved here into ID constraints, because the party module
 * does not own them.
 */
@Injectable()
export class CrmContactFilterService {
  constructor(
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    private readonly metadata: CustomizationService,
    @Inject(CUSTOM_FIELDS_READ_PORT) private readonly fields: CustomFieldsReadPort,
    @Inject(CRM_EMAIL_PERMISSION_REPOSITORY)
    private readonly permissions: CrmEmailPermissionRepositoryPort,
    @Inject(CRM_SUPPRESSION_REPOSITORY) private readonly suppressions: CrmSuppressionRepositoryPort
  ) {}

  async scope(tenantId: string, input: FilterInput): Promise<SalesIdentityScope> {
    let restrictIds: string[] | undefined;
    const restrict = (ids: string[]) => {
      restrictIds = restrictIds ? restrictIds.filter((id) => ids.includes(id)) : ids;
    };
    let excludeIds: string[] | undefined;

    if (input.fields?.length) {
      const definitions = await this.metadata.listCustomFields(tenantId, "party");
      const filters = input.fields.map((filter) => {
        const definition = definitions.find((field) => field.key === filter.key);
        if (!definition) {
          throw new ValidationError(`Unknown contact field: ${filter.key}`);
        }
        try {
          return {
            fieldId: definition.id,
            value: coerceCustomFieldValue(definition.type, filter.value),
          };
        } catch (error) {
          throw new ValidationError(
            `${filter.key}: ${error instanceof Error ? error.message : "invalid value"}`
          );
        }
      });
      restrict(
        await this.fields.resolveEntityIdsByStoredValues(
          tenantId,
          "party",
          filters,
          CRM_AUDIENCE_LIMIT
        )
      );
    }

    const wanted = new Set(input.permission ?? []);
    if (wanted.size && wanted.size < CrmEmailPermissionBasisSchema.options.length) {
      // Contacts without a record count as NONE, so NONE is expressed as an exclusion.
      const recorded = CrmEmailPermissionBasisSchema.options.filter((basis) => basis !== "NONE");
      if (wanted.has("NONE")) {
        excludeIds = await this.permissions.partyIdsWithBasis(
          tenantId,
          recorded.filter((basis) => !wanted.has(basis)),
          CRM_AUDIENCE_LIMIT
        );
      } else {
        restrict(
          await this.permissions.partyIdsWithBasis(
            tenantId,
            recorded.filter((basis) => wanted.has(basis)),
            CRM_AUDIENCE_LIMIT
          )
        );
      }
    }
    return {
      ...(restrictIds ? { restrictIds } : {}),
      ...(excludeIds?.length ? { excludeIds } : {}),
    };
  }

  async list(tenantId: string, input: ListCrmIdentities) {
    return this.parties.listSalesIdentities(tenantId, input, await this.scope(tenantId, input));
  }

  async count(tenantId: string, filter: CrmContactFilter) {
    const page = await this.parties.listSalesIdentities(
      tenantId,
      { ...filter, pageSize: 1, includeCount: true },
      await this.scope(tenantId, filter)
    );
    return page.total ?? 0;
  }

  /** Every contact in the filter with whether it may be emailed. */
  async audience(
    scope: CrmWorkspaceScope,
    filter: CrmContactFilter
  ): Promise<{ members: ClassifiedAudienceMember[]; summary: CrmAudienceSummary }> {
    const members = await this.parties.listSalesAudience(
      scope.tenantId,
      filter,
      await this.scope(scope.tenantId, filter),
      CRM_AUDIENCE_LIMIT
    );
    if (members.length > CRM_AUDIENCE_LIMIT) {
      throw new ValidationError(
        `A segment can hold at most ${CRM_AUDIENCE_LIMIT} contacts; narrow the filter`
      );
    }
    const bases = await this.permissions.basesFor(
      scope.tenantId,
      members.map((member) => member.id)
    );
    const suppressed = await this.suppressions.suppressedAmong(
      scope,
      members.flatMap((member) => (member.email ? [member.email] : []))
    );
    const classified = members.map((member) => ({
      ...member,
      outcome: classifyAudienceMember({
        email: member.email,
        basis: bases.get(member.id) ?? "NONE",
        suppressed: member.email ? suppressed.has(member.email.toLowerCase()) : false,
      }),
    }));
    const tally = (outcome: ClassifiedAudienceMember["outcome"]) =>
      classified.filter((member) => member.outcome === outcome).length;
    return {
      members: classified,
      summary: {
        total: classified.length,
        emailable: tally("EMAILABLE"),
        noEmail: tally("NO_EMAIL"),
        notPermitted: tally("NOT_PERMITTED"),
        suppressed: tally("SUPPRESSED"),
      },
    };
  }
}
