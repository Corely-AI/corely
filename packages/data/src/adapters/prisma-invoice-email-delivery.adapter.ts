import { Injectable } from "@nestjs/common";
import { getPrismaClient } from "../uow/prisma-unit-of-work.adapter";
import type { TransactionContext } from "@corely/kernel";
import { PrismaService } from "../prisma/prisma.service";
import {
  InvoiceEmailDeliveryRepoPort,
  InvoiceEmailDelivery,
  InvoiceEmailDeliveryStatus,
} from "@corely/kernel";

@Injectable()
export class PrismaInvoiceEmailDeliveryAdapter implements InvoiceEmailDeliveryRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    tx?: TransactionContext
  ): Promise<InvoiceEmailDelivery | null> {
    const row = await getPrismaClient(this.prisma, tx).invoiceEmailDelivery.findUnique({
      where: {
        tenantId_idempotencyKey: {
          tenantId,
          idempotencyKey,
        },
      },
    });
    return (row as InvoiceEmailDelivery) || null;
  }

  async findByReminderDate(
    tenantId: string,
    invoiceId: string,
    reminderDate: string,
    tx?: TransactionContext
  ): Promise<InvoiceEmailDelivery | null> {
    return getPrismaClient(this.prisma, tx).invoiceEmailDelivery.findFirst({
      where: { tenantId, invoiceId, reminderDate },
    });
  }

  async createIfAbsent(
    delivery: Omit<InvoiceEmailDelivery, "createdAt" | "updatedAt">,
    tx: TransactionContext
  ): Promise<boolean> {
    const { count } = await getPrismaClient(this.prisma, tx).invoiceEmailDelivery.createMany({
      data: delivery,
      skipDuplicates: true,
    });
    return count === 1;
  }

  async listRecentForInvoice(tenantId: string, invoiceId: string): Promise<InvoiceEmailDelivery[]> {
    return this.prisma.invoiceEmailDelivery.findMany({
      where: { tenantId, invoiceId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
    });
  }

  async findById(tenantId: string, deliveryId: string): Promise<InvoiceEmailDelivery | null> {
    const row = await this.prisma.invoiceEmailDelivery.findUnique({
      where: { id: deliveryId },
    });
    // Check tenantId if needed, though usually id is global
    if (row && row.tenantId !== tenantId) {
      return null;
    }
    return (row as InvoiceEmailDelivery) || null;
  }

  async findByProviderMessageId(providerMessageId: string): Promise<InvoiceEmailDelivery | null> {
    const row = await this.prisma.invoiceEmailDelivery.findFirst({
      where: { providerMessageId },
    });
    return (row as InvoiceEmailDelivery) || null;
  }

  async hasUnlinkedResendDelivery(deliveryId: string, to: string): Promise<boolean> {
    const delivery = await this.prisma.invoiceEmailDelivery.findFirst({
      where: {
        id: deliveryId,
        to: { equals: to, mode: "insensitive" },
        provider: "resend",
        providerMessageId: null,
        status: { in: ["QUEUED", "FAILED"] },
      },
      select: { id: true },
    });
    return Boolean(delivery);
  }

  async create(
    delivery: Omit<InvoiceEmailDelivery, "createdAt" | "updatedAt">
  ): Promise<InvoiceEmailDelivery> {
    const row = await this.prisma.invoiceEmailDelivery.create({
      data: {
        id: delivery.id,
        tenantId: delivery.tenantId,
        invoiceId: delivery.invoiceId,
        to: delivery.to,
        status: delivery.status,
        provider: delivery.provider,
        providerMessageId: delivery.providerMessageId || null,
        idempotencyKey: delivery.idempotencyKey,
        lastError: delivery.lastError || null,
      },
    });
    return row as InvoiceEmailDelivery;
  }

  async updateStatus(
    tenantId: string,
    deliveryId: string,
    status: InvoiceEmailDeliveryStatus,
    opts?: {
      providerMessageId?: string | null;
      lastError?: string | null;
    }
  ): Promise<void> {
    await this.prisma.invoiceEmailDelivery.update({
      where: { id: deliveryId, tenantId },
      data: {
        status,
        providerMessageId: opts?.providerMessageId ?? null,
        lastError: opts?.lastError ?? null,
      },
    });
  }

  async recordAcceptedSend(tenantId: string, deliveryId: string, providerMessageId: string) {
    await this.prisma.invoiceEmailDelivery.updateMany({
      where: { tenantId, id: deliveryId, providerMessageId: null },
      data: { status: "SENT", providerMessageId, lastError: null },
    });
  }

  async recordSendFailure(tenantId: string, deliveryId: string, lastError: string) {
    await this.prisma.invoiceEmailDelivery.updateMany({
      where: {
        tenantId,
        id: deliveryId,
        providerMessageId: null,
        status: { in: ["QUEUED", "FAILED"] },
      },
      data: { status: "FAILED", lastError },
    });
  }

  async updateStatusByProviderMessageId(
    providerMessageId: string,
    status: InvoiceEmailDeliveryStatus,
    opts?: { lastError?: string | null; to?: string }
  ): Promise<void> {
    await this.prisma.invoiceEmailDelivery.updateMany({
      where: {
        providerMessageId,
        ...(opts?.to && { to: { equals: opts.to, mode: "insensitive" } }),
        status: {
          in: status === "BOUNCED" ? ["SENT", "DELAYED", "DELIVERED"] : ["SENT", "DELAYED"],
        },
      },
      data: {
        status,
        lastError: opts?.lastError ?? null,
      },
    });
  }
}
