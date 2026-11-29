import type { PrismaService } from "@corely/data";
import { unwrap, type UseCaseContext } from "@corely/kernel";
import type { CreateInvoiceInput, InvoiceDto } from "@corely/contracts";
import { expect } from "vitest";
import type { InvoiceRepoPort } from "../application/ports/invoice-repository.port";
import type { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";

export async function assertFractionalStockInvoiceRules({
  draft,
  finalize,
  repo,
  prisma,
  ctx,
  lot,
}: {
  draft: (input?: Partial<CreateInvoiceInput>) => Promise<InvoiceDto>;
  finalize: FinalizeInvoiceUseCase;
  repo: Pick<InvoiceRepoPort, "findById">;
  prisma: PrismaService;
  ctx: UseCaseContext & { workspaceId: string };
  lot: { id: string; productId: string };
}) {
  const { tenantId, workspaceId } = ctx;
  const stockLine = {
    description: `Inventory line [product:${lot.productId}]`,
    qty: 0.5,
    unitPriceCents: 200,
  };
  const split = await draft({ lineItems: [stockLine, stockLine] });
  expect(await finalize.execute({ invoiceId: split.id }, ctx)).toMatchObject({
    error: { message: expect.stringContaining("whole number") },
  });
  expect(await repo.findById(workspaceId, split.id)).toMatchObject({ status: "DRAFT" });
  expect(await prisma.inventoryLot.findUnique({ where: { id: lot.id } })).toMatchObject({
    qtyOnHand: 5,
  });

  const hour = await prisma.catalogUom.create({
    data: { tenantId, workspaceId, code: "h", name: "Hour" },
  });
  const service = await prisma.catalogItem.create({
    data: {
      tenantId,
      workspaceId,
      code: "CONSULT",
      name: "Consulting",
      type: "SERVICE",
      defaultUomId: hour.id,
    },
  });
  const consulting = await draft({
    lineItems: [
      { description: `Consulting [product:${service.id}]`, qty: 1.5, unitPriceCents: 200 },
    ],
  });
  expect(unwrap(await finalize.execute({ invoiceId: consulting.id }, ctx)).invoice).toMatchObject({
    status: "ISSUED",
    totals: { subtotalCents: 300 },
  });
}
