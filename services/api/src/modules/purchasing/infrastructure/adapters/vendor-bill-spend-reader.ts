import { Injectable, Logger } from "@nestjs/common";
import { BudgetMonthSchema, moneyAmountFromStorage } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import type { VendorBillSpendSnapshot } from "../../application/ports/vendor-bill-spend-reader.port";

const MAX_BILLS = 1000;
const BILL_STATES = ["APPROVED", "POSTED", "PARTIALLY_PAID", "PAID"] as const;
const asDate = (date: Date) => date.toISOString().slice(0, 10);

function readAmount(value: number | { toString(): string }) {
  try {
    return moneyAmountFromStorage(value);
  } catch {
    return null;
  }
}

/** Source-owned projection input. Queries only the requesting workspace's own vendor bills. */
@Injectable()
export class VendorBillSpendReader {
  private readonly logger = new Logger(VendorBillSpendReader.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspacePermissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  async read(rawMonth: string, ctx: UseCaseContext): Promise<VendorBillSpendSnapshot> {
    const month = BudgetMonthSchema.parse(rawMonth);
    const { workspaceId, tenantId, userId } = ctx;
    if (!workspaceId || !tenantId || !userId) {
      return { status: "unavailable", reason: "sourceAccess" };
    }
    const start = new Date(`${month}-01T00:00:00Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);

    try {
      return await this.prisma.$transaction(
        async (prisma) => {
          const tx = prisma as unknown as TransactionContext;
          const { permissions } = await this.workspacePermissions.execute(ctx, tx);
          const canRead =
            !permissions.denied?.includes("purchasing.read") &&
            (permissions.allowAll || permissions.allowed?.includes("purchasing.read"));
          if (!canRead || !(await this.entitlements.isAppEnabled(tenantId, "purchasing", tx))) {
            return { status: "unavailable", reason: "sourceAccess" };
          }
          const [{ observedAt }] = await prisma.$queryRaw<
            { observedAt: Date }[]
          >`SELECT transaction_timestamp() AS "observedAt"`;
          const rows = await prisma.vendorBill.findMany({
            where: {
              tenantId,
              workspaceId,
              status: { in: [...BILL_STATES] },
              OR: [{ billDate: null }, { billDate: { gte: start, lt: end } }],
            },
            select: {
              id: true,
              billNumber: true,
              billDate: true,
              currency: true,
              amountScale: true,
              supplierPartyId: true,
              possibleDuplicateOfBillId: true,
              totalMinor: true,
              totalCents: true,
              paidMinor: true,
              paidCents: true,
              dueMinor: true,
              dueCents: true,
              lines: { select: { category: true } },
              payments: {
                where: { tenantId, reversedAt: null },
                orderBy: [{ paymentDate: "asc" }, { id: "asc" }],
                select: {
                  id: true,
                  paymentDate: true,
                  currency: true,
                  amountMinor: true,
                  amountCents: true,
                },
              },
            },
            orderBy: [{ billDate: "asc" }, { id: "asc" }],
            take: MAX_BILLS + 1,
          });
          if (rows.length > MAX_BILLS) {
            return { status: "unavailable", reason: "sourceLimit" };
          }
          const candidates = rows.flatMap(
            ({ id, supplierPartyId, billNumber, possibleDuplicateOfBillId }) =>
              possibleDuplicateOfBillId || (supplierPartyId && billNumber?.trim())
                ? [{ id, supplierPartyId, billNumber, hintedId: possibleDuplicateOfBillId }]
                : []
          );
          // Compare against eligible bills outside the requested month too. A historical hint
          // remains a hold unless this workspace can confirm that the referenced bill was voided.
          const flagged = candidates.length
            ? await prisma.$queryRaw<{ id: string }[]>`
                SELECT source.id
                FROM jsonb_to_recordset(${JSON.stringify(candidates)}::jsonb)
                  AS source(id text, "supplierPartyId" text, "billNumber" text, "hintedId" text)
                WHERE EXISTS (
                  SELECT 1
                  FROM "commerce"."VendorBill" peer
                  WHERE peer."tenantId" = ${tenantId}
                    AND peer."workspaceId" = ${workspaceId}
                    AND peer."supplierPartyId" = source."supplierPartyId"
                    AND peer.id <> source.id
                    AND peer.status::text = ANY(${[...BILL_STATES]}::text[])
                    AND NULLIF(lower(btrim(peer."billNumber")), '') =
                      NULLIF(lower(btrim(source."billNumber")), '')
                ) OR (
                  source."hintedId" IS NOT NULL AND NOT EXISTS (
                    SELECT 1
                    FROM "commerce"."VendorBill" hint
                    WHERE hint."tenantId" = ${tenantId}
                      AND hint."workspaceId" = ${workspaceId}
                      AND hint.id = source."hintedId"
                      AND hint.status = 'VOID'
                  )
                )
              `
            : [];
          const duplicateIds = new Set(flagged.map(({ id }) => id));
          return {
            status: "available",
            observedAt: observedAt.toISOString(),
            bills: rows.map((row) => {
              const payable = readAmount(row.totalMinor ?? row.totalCents);
              const due = readAmount(row.dueMinor ?? row.dueCents);
              const paid = readAmount(row.paidMinor ?? row.paidCents);
              return {
                id: row.id,
                billNumber: row.billNumber,
                billDate: row.billDate && asDate(row.billDate),
                currency: row.currency,
                amountScale: row.amountScale,
                possibleDuplicate: duplicateIds.has(row.id),
                amounts:
                  payable === null || due === null || paid === null ? null : { payable, due, paid },
                categories: row.lines.map(({ category }) => category),
                payments: row.payments.map((payment) => ({
                  id: payment.id,
                  currency: payment.currency,
                  date: asDate(payment.paymentDate),
                  amountCents: readAmount(payment.amountMinor ?? payment.amountCents),
                })),
              };
            }),
          };
        },
        { isolationLevel: "RepeatableRead", timeout: 10000 }
      );
    } catch (error) {
      this.logger.warn(
        `Vendor bill budget source unavailable (${error instanceof Error ? error.name : "unknown"})`
      );
      return { status: "unavailable", reason: "sourceError" };
    }
  }
}
