import type { PrismaService } from "@corely/data";
import {
  InvoiceServicePeriodSchema,
  type CreateInvoiceInput,
  type InvoiceDto,
} from "@corely/contracts";
import { unwrap, type UseCaseContext } from "@corely/kernel";
import { expect } from "vitest";
import { PrismaInvoicePdfModelAdapter } from "../../background/runtime/modules/invoices/infrastructure/pdf/prisma-invoice-pdf-model.adapter";
import type { InvoiceRepoPort } from "../application/ports/invoice-repository.port";
import type { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";
import type { UpdateInvoiceUseCase } from "../application/use-cases/update-invoice/update-invoice.usecase";

export async function assertInvoiceServicePeriod({
  ctx,
  draft,
  repo,
  update,
  finalize,
  prisma,
}: {
  ctx: UseCaseContext & { workspaceId: string };
  draft: (input: Partial<CreateInvoiceInput>) => Promise<InvoiceDto>;
  repo: Pick<InvoiceRepoPort, "findById">;
  update: Pick<UpdateInvoiceUseCase, "execute">;
  finalize: Pick<FinalizeInvoiceUseCase, "execute">;
  prisma: PrismaService;
}) {
  const initial = { startDate: "2026-11-09", endDate: "2026-11-13" };
  const reviewed = { startDate: "2026-11-10", endDate: "2026-11-12" };
  expect(
    InvoiceServicePeriodSchema.safeParse({
      startDate: reviewed.endDate,
      endDate: reviewed.startDate,
    }).success
  ).toBe(false);

  const invoice = await draft({ servicePeriod: initial });
  expect(invoice.servicePeriod).toEqual(initial);
  expect((await repo.findById(ctx.workspaceId, invoice.id))?.servicePeriod).toEqual(initial);
  const patchPeriod = (servicePeriod: typeof initial | null) =>
    update.execute({ invoiceId: invoice.id, headerPatch: { servicePeriod } }, ctx);

  expect(unwrap(await patchPeriod(null)).invoice.servicePeriod).toBeNull();
  expect(unwrap(await patchPeriod(reviewed)).invoice.servicePeriod).toEqual(reviewed);
  const issued = unwrap(await finalize.execute({ invoiceId: invoice.id }, ctx)).invoice;
  expect(issued.servicePeriod).toEqual(reviewed);
  expect(await patchPeriod(initial)).toMatchObject({ ok: false });

  const pdf = new PrismaInvoicePdfModelAdapter(prisma);
  expect(await pdf.getInvoicePdfModel(ctx.workspaceId, invoice.id)).toMatchObject({
    issueDate: "28/11/2026",
    serviceDate: "10/11/2026 - 12/11/2026",
    totals: { subtotal: "0.06 EUR", vatAmount: "0.02 EUR", total: "0.08 EUR" },
  });
}
