import { randomUUID } from "node:crypto";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import {
  OpenBukReceiptSchema,
  OpenBukLocaleSchema,
  type OpenBukAppointment,
  type OpenBukManagerBook,
  type OpenBukReceipt,
  type OpenBukStudio,
} from "@corely/contracts";
import { getPrismaClient, type PrismaService, type PrismaExtKvAdapter } from "@corely/data";
import type { StudioScope } from "../../application/ports/openbuk-repository.port";
import { studioDate } from "../../domain/openbuk-availability";

const scopeKey = (scope: StudioScope) => ({
  tenantId: scope.tenantId,
  moduleId: "booking",
  scope: `workspace:${scope.workspaceId}`,
});
export const snapshotKey = (scope: StudioScope, bookingId: string) => ({
  ...scopeKey(scope),
  key: `openbuk-appointment:${bookingId}`,
});
export const settingsKey = (scope: StudioScope, key = "openbuk-studio") => ({
  ...scopeKey(scope),
  key,
});

export async function listStudioAppointments(
  prisma: PrismaService,
  kv: PrismaExtKvAdapter,
  scope: StudioScope,
  studio: OpenBukStudio,
  day: string,
  options?: { snapshottedOnly: boolean }
): Promise<OpenBukAppointment[]> {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  const rows = await prisma.booking.findMany({
    where: {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      startAt: {
        gte: new Date(midnight - 14 * 3_600_000),
        lt: new Date(midnight + 38 * 3_600_000),
      },
    },
    include: { serviceOffering: true, allocations: { include: { resource: true } } },
    orderBy: { startAt: "asc" },
  });
  const appointments = rows.filter((row) => studioDate(row.startAt, studio.timezone) === day);
  const snapshots = await kv.list({
    ...scopeKey(scope),
    keys: appointments.map((row) => snapshotKey(scope, row.id).key),
  });
  const receipts = new Map(
    snapshots.map(({ key, value }) => [key, OpenBukReceiptSchema.parse(value)])
  );
  return appointments.flatMap((row) => {
    const snapshot = receipts.get(snapshotKey(scope, row.id).key);
    if (options?.snapshottedOnly && !snapshot) {
      return [];
    }
    const resource = row.allocations[0]?.resource;
    return [
      {
        id: row.id,
        reference: row.referenceNumber ?? row.id,
        status: row.status,
        version: row.updatedAt.toISOString(),
        serviceId: row.serviceOfferingId,
        staffId: row.allocations.length === 1 ? (resource?.id ?? null) : null,
        customerName: row.bookedByName ?? "",
        startAt: row.startAt.toISOString(),
        endAt: row.endAt.toISOString(),
        serviceName: snapshot?.serviceName ?? row.serviceOffering?.name ?? "",
        staffName: snapshot?.staffName ?? resource?.name ?? "",
        priceCents: snapshot?.priceCents ?? row.serviceOffering?.priceCents ?? 0,
        currency: snapshot?.currency ?? row.serviceOffering?.currency ?? studio.currency,
        timezone: snapshot?.timezone ?? studio.timezone,
      },
    ];
  });
}

export const ConfirmationSnapshotSchema = OpenBukReceiptSchema.extend({
  locale: OpenBukLocaleSchema.optional(),
  confirmationEmailRequested: z.literal(true).optional(),
});

export async function operationalAppointments(
  prisma: PrismaService,
  scope: StudioScope,
  from: Date,
  to: Date
) {
  return prisma.booking.findMany({
    where: { ...scope, startAt: { gte: from, lt: to } },
    select: {
      id: true,
      status: true,
      startAt: true,
      endAt: true,
      allocations: { select: { resourceId: true, startAt: true, endAt: true } },
    },
    orderBy: [{ startAt: "asc" }, { id: "asc" }],
  });
}

export async function createStudioAppointment(
  prisma: PrismaService,
  kv: PrismaExtKvAdapter,
  scope: StudioScope,
  studio: OpenBukStudio,
  input: Pick<OpenBukManagerBook, "customer" | "locale">,
  receipt: OpenBukReceipt,
  tx: TransactionContext,
  createdByUserId?: string,
  confirmationEmailRequested?: boolean
) {
  const id = randomUUID();
  await getPrismaClient(prisma, tx).booking.create({
    data: {
      id,
      ...scope,
      status: "CONFIRMED",
      startAt: receipt.startAt,
      endAt: receipt.endAt,
      referenceNumber: receipt.reference,
      serviceOfferingId: studio.serviceId,
      bookedByName: input.customer.name,
      bookedByEmail: input.customer.email,
      createdByUserId,
      allocations: {
        create: {
          tenantId: scope.tenantId,
          resourceId: studio.staffId,
          role: "PRIMARY",
          startAt: new Date(Date.parse(receipt.startAt) - studio.bufferBeforeMinutes * 60000),
          endAt: new Date(Date.parse(receipt.endAt) + studio.bufferAfterMinutes * 60000),
        },
      },
    },
  });
  await kv.set(
    {
      ...snapshotKey(scope, id),
      value: {
        ...receipt,
        locale: input.locale ?? studio.locale,
        ...(!createdByUserId && confirmationEmailRequested
          ? { confirmationEmailRequested: true }
          : {}),
      },
    },
    tx
  );
  return id;
}
