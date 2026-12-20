import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { moneyAmountFromStorage } from "@corely/contracts";

@Injectable()
export class PrismaInvoiceEmailRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findInvoiceWithLines(tenantId: string, invoiceId: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: {
        id: invoiceId,
        tenantId,
      },
      include: {
        lines: true,
        legalEntity: true,
      },
    });
    if (!invoice) {
      return null;
    }
    return {
      ...invoice,
      lines: invoice.lines.map((line) => ({
        ...line,
        unitPriceCents: moneyAmountFromStorage(line.unitPriceMinor ?? line.unitPriceCents),
      })),
    };
  }

  async findPublicBookingWorkspace(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { tenantId: true, slug: true, publicEnabled: true, publicModules: true },
    });
    if (!workspace?.publicEnabled || !workspace.slug) {
      return null;
    }
    const modules = workspace.publicModules;
    if (
      modules &&
      typeof modules === "object" &&
      !Array.isArray(modules) &&
      modules.booking === false
    ) {
      return null;
    }
    return { tenantId: workspace.tenantId, slug: workspace.slug };
  }

  async markInvoiceAsSent(tenantId: string, invoiceId: string, sentAt: Date): Promise<void> {
    await this.prisma.invoice.updateMany({
      where: {
        tenantId,
        id: invoiceId,
        status: "ISSUED",
      },
      data: {
        revision: { increment: 1 },
        status: "SENT",
        sentAt,
      },
    });
  }

  async canSendReminder(
    workspaceId: string,
    invoiceId: string,
    revision?: number
  ): Promise<boolean> {
    const invoice = await this.prisma.invoice.findFirst({
      where: {
        id: invoiceId,
        tenantId: workspaceId,
        status: "SENT",
        ...(revision === undefined ? { credits: { none: {} } } : { revision }),
      },
      select: { id: true },
    });
    return invoice !== null;
  }

  async isInvoiceCanceled(workspaceId: string, invoiceId: string): Promise<boolean> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenantId: workspaceId, status: "CANCELED" },
      select: { id: true },
    });
    return invoice !== null;
  }
}
