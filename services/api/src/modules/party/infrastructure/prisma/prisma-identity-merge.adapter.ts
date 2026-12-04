import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { PrismaService, getPrismaClient, EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import {
  AddressSchema,
  type IdentityMergeRecord,
  type IdentityMergeField,
} from "@corely/contracts";
import type { IdentityMergeRepository } from "../../application/ports/identity-merge-repository.port";
import {
  normalizeIdentityEmail,
  normalizeIdentityPhone,
  normalizeIdentityDomain,
} from "../../domain/identity-matching";

const include = {
  roles: { orderBy: { role: "asc" as const } },
  contactPoints: { orderBy: { id: "asc" as const } },
  addresses: true,
};
type Row = Prisma.PartyGetPayload<{ include: typeof include }>;
function snapshot(row: Row): IdentityMergeRecord {
  const billing = row.addresses.find((address) => address.type === "BILLING");
  return {
    id: row.id,
    kind: row.kind,
    roles: row.roles.map((r) => r.role),
    tags: row.tags,
    lifecycleStatus: row.lifecycleStatus,
    billingAddressId: billing?.id ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    mergedIntoPartyId: row.mergedIntoPartyId,
    updatedAt: row.updatedAt.toISOString(),
    contacts: row.contactPoints.map(({ id, type, value, platform, label, isPrimary }) => ({
      id,
      type,
      value,
      platform,
      label,
      isPrimary,
    })),
    values: {
      displayName: row.displayName,
      firstName: row.firstName,
      lastName: row.lastName,
      organizationName: row.organizationName,
      jobTitle: row.jobTitle,
      department: row.department,
      industry: row.industry,
      website: row.website,
      vatId: row.vatId,
      notes: row.notes,
      size: row.size,
      birthday: row.birthday?.toISOString() ?? null,
      email: row.contactPoints.find((c) => c.type === "EMAIL" && c.isPrimary)?.value ?? null,
      phone: row.contactPoints.find((c) => c.type === "PHONE" && c.isPrimary)?.value ?? null,
      billingAddress: billing
        ? JSON.stringify({
            line1: billing.line1,
            line2: billing.line2 ?? undefined,
            city: billing.city ?? undefined,
            postalCode: billing.postalCode ?? undefined,
            country: billing.country ?? undefined,
          })
        : null,
    },
  };
}
const contactKey = (c: IdentityMergeRecord["contacts"][number]) =>
  c.type +
  ":" +
  (c.type === "EMAIL"
    ? normalizeIdentityEmail(c.value)
    : c.type === "PHONE"
      ? (normalizeIdentityPhone(c.value) ?? c.value)
      : c.value);

@Injectable()
export class PrismaIdentityMergeAdapter implements IdentityMergeRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly history: ExtKvPort
  ) {}
  async get(tenantId: string, id: string, tx?: TransactionContext) {
    const row = await getPrismaClient(this.prisma, tx).party.findFirst({
      where: { tenantId, id },
      include,
    });
    return row ? snapshot(row) : null;
  }
  async lockEvidence(tenantId: string, key: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["party.import-evidence", tenantId, key])},0))::text`;
  }
  async candidates(tenantId: string, source: IdentityMergeRecord, tx?: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    const emails = source.contacts
      .filter((c) => c.type === "EMAIL")
      .map((c) => normalizeIdentityEmail(c.value))
      .filter(Boolean);
    const phones = source.contacts
      .filter((c) => c.type === "PHONE")
      .map((c) => normalizeIdentityPhone(c.value))
      .filter((v): v is string => !!v);
    const domain = normalizeIdentityDomain(source.values.website);
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM crm."Party" p
      WHERE p."tenantId" = ${tenantId} AND p.id <> ${source.id} AND p.kind::text = ${source.kind}
      AND p."archivedAt" IS NULL AND p."mergedIntoPartyId" IS NULL
      AND EXISTS (SELECT 1 FROM crm."PartyRole" r WHERE r."partyId"=p.id AND r."tenantId"=${tenantId} AND r.role::text IN ('CUSTOMER','CONTACT'))
      AND NOT EXISTS (SELECT 1 FROM crm."PartyRole" r WHERE r."partyId"=p.id AND r."tenantId"=${tenantId} AND r.role::text NOT IN ('CUSTOMER','CONTACT','SUPPLIER'))
      AND (
        EXISTS (SELECT 1 FROM crm."ContactPoint" c WHERE c."tenantId"=${tenantId} AND c."partyId"=p.id AND (
          (c.type::text='EMAIL' AND lower(trim(c.value)) IN (${Prisma.join(emails.length ? emails : [""])}))
          OR (c.type::text='PHONE' AND regexp_replace(regexp_replace(trim(c.value),'^00',''),'[^0-9]','','g') IN (${Prisma.join(phones.length ? phones : [""])}))
        )) OR (${source.kind}='ORGANIZATION' AND ${domain}::text IS NOT NULL AND
          substring(lower(trim(p.website)) from '^(?:https?://)?(?:[^/@]*@)?(?:www[.])?([^/:?#]+)') = ${domain})
      ) ORDER BY p.id LIMIT 50`;
    return (
      await client.party.findMany({
        where: { tenantId, id: { in: rows.map((r) => r.id) } },
        include,
      })
    ).map(snapshot);
  }
  async apply(
    tenantId: string,
    source: IdentityMergeRecord,
    target: IdentityMergeRecord,
    choices: Partial<Record<IdentityMergeField, "source" | "target">>,
    userId: string,
    tx: TransactionContext
  ) {
    const client = getPrismaClient(this.prisma, tx);
    const aliases = await client.party.count({
      where: { tenantId, mergedIntoPartyId: { in: [source.id, target.id] } },
    });
    const relationships = await client.partyRelationship.findMany({
      where: { tenantId, OR: [{ fromPartyId: source.id }, { toPartyId: source.id }] },
      take: 1001,
    });
    if (aliases >= 1000 || relationships.length > 1000) {
      throw new ValidationError("Merge exceeds the supported relationship limit");
    }
    const selected = (field: IdentityMergeField) =>
      (choices[field] === "source" ? source : target).values[field] ?? null;
    await client.party.update({
      where: { tenantId_id: { tenantId, id: target.id } },
      data: {
        displayName: selected("displayName") ?? target.values.displayName!,
        firstName: selected("firstName"),
        lastName: selected("lastName"),
        organizationName: selected("organizationName"),
        jobTitle: selected("jobTitle"),
        department: selected("department"),
        industry: selected("industry"),
        website: selected("website"),
        vatId: selected("vatId"),
        notes: selected("notes"),
        size: selected("size"),
        birthday: selected("birthday") ? new Date(selected("birthday")!) : null,
        tags: [...new Set([...target.tags, ...source.tags])],
      },
    });
    await client.partyRole.createMany({
      data: source.roles.map((role) => ({ tenantId, partyId: target.id, role })),
      skipDuplicates: true,
    });
    const copiedContacts: { from: string; to: string }[] = [];
    const seen = new Map(target.contacts.map((c) => [contactKey(c), c.id]));
    for (const contact of source.contacts) {
      let id = seen.get(contactKey(contact));
      if (!id) {
        id = randomUUID();
        await client.contactPoint.create({
          data: {
            ...contact,
            type: contact.type!,
            value: contact.value!,
            id,
            tenantId,
            partyId: target.id,
            isPrimary: false,
          },
        });
        seen.set(contactKey(contact), id);
      }
      copiedContacts.push({ from: contact.id, to: id });
    }
    for (const type of ["EMAIL", "PHONE"] as const) {
      const field = type === "EMAIL" ? "email" : "phone";
      const value = selected(field);
      const record = choices[field] === "source" ? source : target;
      const chosen = record.contacts.find((c) => c.type === type && c.value === value);
      const primary =
        target.contacts.find((c) => c.type === type && c.value === value)?.id ??
        (chosen ? seen.get(contactKey(chosen)) : undefined);
      await client.contactPoint.updateMany({
        where: { tenantId, partyId: target.id, type },
        data: { isPrimary: false },
      });
      if (primary) {
        await client.contactPoint.update({
          where: { id: primary },
          data: { isPrimary: true, ...(value ? { value } : {}) },
        });
      }
    }
    const addressValue = selected("billingAddress");
    if (addressValue) {
      const address = AddressSchema.parse(JSON.parse(addressValue));
      await client.address.upsert({
        where: { tenantId_partyId_type_address: { tenantId, partyId: target.id, type: "BILLING" } },
        update: address,
        create: {
          ...address,
          line1: address.line1!,
          tenantId,
          partyId: target.id,
          type: "BILLING",
        },
      });
    } else {
      await client.address.deleteMany({ where: { tenantId, partyId: target.id, type: "BILLING" } });
    }
    const copiedRelationships: { from: string; to: string }[] = [];
    const targetEmployer = await client.partyRelationship.findFirst({
      where: { tenantId, fromPartyId: target.id, type: "WORKS_FOR" },
    });
    for (const rel of relationships) {
      const fromPartyId = rel.fromPartyId === source.id ? target.id : rel.fromPartyId;
      const toPartyId = rel.toPartyId === source.id ? target.id : rel.toPartyId;
      if (
        fromPartyId === toPartyId ||
        (rel.type === "WORKS_FOR" && fromPartyId === target.id && targetEmployer)
      ) {
        continue;
      }
      const copy = await client.partyRelationship.upsert({
        where: {
          tenantId_fromPartyId_toPartyId_type: { tenantId, fromPartyId, toPartyId, type: rel.type },
        },
        update: {},
        create: { tenantId, fromPartyId, toPartyId, type: rel.type },
      });
      copiedRelationships.push({ from: rel.id, to: copy.id });
    }
    const now = new Date();
    await client.party.updateMany({
      where: { tenantId, mergedIntoPartyId: source.id },
      data: { mergedIntoPartyId: target.id },
    });
    await client.party.update({
      where: { tenantId_id: { tenantId, id: source.id } },
      data: {
        mergedIntoPartyId: target.id,
        mergedAt: now,
        mergedByUserId: userId,
        archivedAt: now,
        archivedByUserId: userId,
        lifecycleStatus: "ARCHIVED",
      },
    });
    await this.history.set(
      {
        tenantId,
        moduleId: "party",
        scope: "identity-merges",
        key: source.id,
        value: {
          schemaVersion: 1,
          source,
          target,
          choices,
          copiedContacts,
          copiedRelationships,
          relationships,
          mergedAt: now.toISOString(),
          mergedByUserId: userId,
        },
      },
      tx
    );
  }
}
