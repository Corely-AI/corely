import { Injectable } from "@nestjs/common";
import {
  VIETNAMESE_VAT_PILOT_END_EXCLUSIVE,
  VIETNAMESE_VAT_PILOT_START,
  VietnameseVatProfileSchema,
  type VietnameseVatProfile,
} from "@corely/contracts";
import { getPrismaClient, PrismaService } from "@corely/data";
import { ConflictError, type TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import {
  VietnameseVatProfilePort,
  type StoredVietnameseVatProfile,
} from "../../application/ports/vietnamese-vat-profile.port";

const start = new Date(`${VIETNAMESE_VAT_PILOT_START}T00:00:00+07:00`);
const end = new Date(
  new Date(`${VIETNAMESE_VAT_PILOT_END_EXCLUSIVE}T00:00:00+07:00`).getTime() - 1
);

@Injectable()
export class PrismaVietnameseVatProfileAdapter extends VietnameseVatProfilePort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async getActive(workspaceId: string, at: Date): Promise<StoredVietnameseVatProfile | null> {
    if (!(at >= start && at <= end)) {
      return null;
    }
    const row = await this.prisma.taxProfile.findFirst({
      where: {
        tenantId: workspaceId,
        country: "VN",
        currency: "VND",
        regime: "STANDARD_VAT",
        vatEnabled: true,
        effectiveFrom: { lte: at },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }],
      },
      orderBy: { effectiveFrom: "desc" },
      select: { id: true, vietnamVat: true },
    });
    return row?.vietnamVat
      ? { id: row.id, profile: VietnameseVatProfileSchema.parse(row.vietnamVat) }
      : null;
  }

  async create(
    workspaceId: string,
    profile: VietnameseVatProfile,
    tx: TransactionContext
  ): Promise<StoredVietnameseVatProfile> {
    const client = getPrismaClient(this.prisma, tx);
    const inserted = await client.taxProfile.createMany({
      skipDuplicates: true,
      data: [
        {
          tenantId: workspaceId,
          country: "VN",
          currency: "VND",
          regime: "STANDARD_VAT",
          vatEnabled: true,
          filingFrequency: "MONTHLY",
          effectiveFrom: start,
          effectiveTo: end,
          vietnamVat: profile,
        },
      ],
    });
    if (!inserted.count) {
      const adopted = await client.taxProfile.updateMany({
        where: {
          tenantId: workspaceId,
          effectiveFrom: start,
          country: "VN",
          currency: "VND",
          regime: "STANDARD_VAT",
          vatEnabled: true,
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: end } }],
          vietnamVat: { equals: Prisma.AnyNull },
        },
        data: { vietnamVat: profile },
      });
      if (!adopted.count) {
        throw new ConflictError("A tax profile already exists at the pilot activation date.");
      }
    }
    const row = await client.taxProfile.findUniqueOrThrow({
      where: { tenantId_effectiveFrom: { tenantId: workspaceId, effectiveFrom: start } },
      select: { id: true },
    });
    return { id: row.id, profile };
  }
}
