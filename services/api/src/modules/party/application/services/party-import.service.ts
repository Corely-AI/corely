import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CUSTOM_FIELDS_READ_PORT,
  type CustomFieldsReadPort,
} from "../../../platform-custom-attributes";
import { Inject, Injectable } from "@nestjs/common";
import type {
  CreateCustomerInput,
  UpdateCustomerInput,
  IdentityMergeRecord,
  PartyKind,
} from "@corely/contracts";
import {
  ConflictError,
  ValidationError,
  isErr,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  IDENTITY_MERGE_REPO,
  type IdentityMergeRepository,
} from "../ports/identity-merge-repository.port";
import { PARTY_COMPANY_PORT, type PartyCompanyPort } from "../ports/party-company.port";
import {
  normalizeIdentityEmail,
  normalizeIdentityPhone,
  normalizeIdentityDomain,
} from "../../domain/identity-matching";
import { PartyApplication } from "../party.application";
import { PartyCompanyService } from "./party-company.service";

type Change =
  | { mode: "CREATE"; data: CreateCustomerInput }
  | {
      mode: "UPDATE";
      id: string;
      expectedUpdatedAt: string;
      customBeforeHash?: string;
      patch: UpdateCustomerInput["patch"];
    };
@Injectable()
export class PartyImportService {
  constructor(
    @Inject(IDENTITY_MERGE_REPO) private readonly repo: IdentityMergeRepository,
    @Inject(PARTY_COMPANY_PORT) private readonly locks: PartyCompanyPort,
    private readonly app: PartyApplication,
    private readonly company: PartyCompanyService,
    @Inject(CUSTOM_FIELDS_READ_PORT) private readonly custom: CustomFieldsReadPort
  ) {}
  private eligible(record: IdentityMergeRecord, kind: PartyKind) {
    if (
      record.kind !== kind ||
      record.archivedAt ||
      record.mergedIntoPartyId ||
      record.roles.some((role) => !["CUSTOMER", "CONTACT", "SUPPLIER"].includes(role)) ||
      !record.roles.some((role) => role === "CUSTOMER" || role === "CONTACT")
    ) {
      throw new ValidationError("Choose an active sales identity of the selected type");
    }
  }
  async matches(
    tenantId: string,
    kind: PartyKind,
    strategy: "ID" | "EMAIL" | "PHONE" | "DOMAIN",
    value: string,
    tx?: TransactionContext
  ) {
    if (!value) {
      throw new ValidationError("A matching value is required");
    }
    if (strategy === "ID") {
      const record = await this.repo.get(tenantId, value, tx);
      if (!record) {
        throw new ValidationError("Matching identity not found");
      }
      this.eligible(record, kind);
      return [
        {
          id: record.id,
          displayName: record.values.displayName ?? "",
          updatedAt: record.updatedAt,
        },
      ];
    }
    if (strategy === "PHONE" && !normalizeIdentityPhone(value)) {
      throw new ValidationError("Use a complete phone number for matching");
    }
    if (strategy === "DOMAIN" && (kind !== "ORGANIZATION" || !normalizeIdentityDomain(value))) {
      throw new ValidationError("Domain matching requires a valid company website");
    }
    const normalized =
      strategy === "EMAIL"
        ? normalizeIdentityEmail(value)
        : strategy === "PHONE"
          ? normalizeIdentityPhone(value)
          : normalizeIdentityDomain(value);
    if (tx) {
      await this.repo.lockEvidence(tenantId, JSON.stringify([kind, strategy, normalized]), tx);
    }
    const source: IdentityMergeRecord = {
      id: "",
      kind,
      values: { website: strategy === "DOMAIN" ? value : null },
      roles: [],
      tags: [],
      contacts:
        strategy === "DOMAIN"
          ? []
          : [
              {
                id: "",
                type: strategy === "EMAIL" ? "EMAIL" : "PHONE",
                value,
                isPrimary: true,
                platform: null,
                label: null,
              },
            ],
      lifecycleStatus: "LEAD",
      billingAddressId: null,
      archivedAt: null,
      mergedIntoPartyId: null,
      updatedAt: new Date(0).toISOString(),
    };
    return (await this.repo.candidates(tenantId, source, tx)).map((record) => ({
      id: record.id,
      displayName: record.values.displayName ?? "",
      updatedAt: record.updatedAt,
    }));
  }
  async lockSalesIdentity(id: string, ctx: UseCaseContext) {
    if (!ctx.transaction) {
      throw new ValidationError("Import rows require a transaction");
    }
    await this.locks.lock(ctx.tenantId, [id], ctx.transaction);
    const record = await this.repo.get(ctx.tenantId, id, ctx.transaction);
    if (!record) {
      throw new ValidationError("Related identity not found");
    }
    this.eligible(record, record.kind);
  }
  async apply(
    kind: PartyKind,
    change: Change,
    companyId: string | null | undefined,
    rowKey: string,
    ctx: UseCaseContext
  ) {
    if (!ctx.transaction) {
      throw new ValidationError("Import rows require a transaction");
    }
    const ids = [
      ...(change.mode === "UPDATE" ? [change.id] : []),
      ...(companyId ? [companyId] : []),
    ];
    if (ids.length) {
      await this.locks.lock(ctx.tenantId, ids, ctx.transaction);
    }
    let id: string;
    if (change.mode === "UPDATE") {
      const current = await this.repo.get(ctx.tenantId, change.id, ctx.transaction);
      if (!current || current.updatedAt !== change.expectedUpdatedAt) {
        throw new ConflictError("Identity changed after preview");
      }
      this.eligible(current, kind);
      if (change.customBeforeHash) {
        const values = await this.custom.getEntityValues(
          ctx.tenantId,
          "party",
          change.id,
          ctx.transaction
        );
        if (stableDigest(values) !== change.customBeforeHash) {
          throw new ConflictError("Custom values changed after preview");
        }
      }
      const result = await this.app.updateCustomer.execute(
        {
          id: change.id,
          role: current.roles.includes("CONTACT") ? "CONTACT" : "CUSTOMER",
          patch: { ...change.patch, kind },
        },
        ctx
      );
      if (isErr(result)) {
        throw result.error;
      }
      id = result.value.customer.id;
    } else {
      const result = await this.app.createCustomer.execute(
        {
          ...change.data,
          kind,
          role: "CONTACT",
          lifecycleStatus: change.data.lifecycleStatus ?? "LEAD",
          idempotencyKey: rowKey,
        },
        ctx
      );
      if (isErr(result)) {
        throw result.error;
      }
      id = result.value.customer.id;
    }
    if (companyId !== undefined) {
      if (kind !== "INDIVIDUAL") {
        throw new ValidationError("Only people can have an employer link");
      }
      await this.company.set(id, { companyId, idempotencyKey: rowKey + ":company" }, ctx);
    }
    return id;
  }
}
