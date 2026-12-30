import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  currencyMinorUnitDigits,
  EMAILED_EXPENSE_PREFIX,
  FINANCE_MANUAL_EXPENSE_PREFIX,
  type ExpenseClaim,
  type ExpenseReceiptDraft,
  type FinanceDocumentDetail,
  type FinanceDocumentFile,
  type FinanceDocumentItem,
  type FinanceDocumentList,
  type FinanceDocumentListQuery,
  type FinanceDocumentSource,
  FinanceRecordHistorySchema,
  type FinanceSupportingDocumentUpload,
  type InvoiceDto,
  type VendorBillDto,
} from "@corely/contracts";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
import { unwrap, type UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { InvoicesApplication } from "../../invoices/public";
import {
  ExpenseClaimsUseCase,
  ExpenseReceiptEmail,
  GetExpenseUseCase,
  ListExpensesUseCase,
} from "../../expenses/public";
import {
  PurchasingApplication,
  VendorBillLinkAccess,
  VendorBillReviewService,
} from "../../purchasing/public";
import { TenantEntitlementService } from "../../platform/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import {
  FINANCE_DOCUMENT_FILES,
  type FinanceDocumentFilesPort,
} from "./ports/finance-document-files.port";
import {
  FINANCE_EVIDENCE_DOCUMENTS,
  type FinanceEvidenceDocumentsPort,
  type FinanceEvidenceOwner,
} from "./ports/finance-evidence-documents.port";
import { FinancePaymentPdf } from "./finance-payment-pdf";
import { FinanceSupportingDocuments } from "./finance-supporting-documents";

export type FinanceDocumentActor = UseCaseContext & {
  tenantId: string;
  workspaceId: string;
  userId: string;
};

type OpenFile = { view: FinanceDocumentFile; download(): Promise<{ url: string } | null> };
type Detail = {
  item: FinanceDocumentItem;
  files: OpenFile[];
  paymentPdfs?: FinanceDocumentDetail["paymentPdfs"];
};

const sourceAccess = {
  supplier: { app: "purchasing", permission: "purchasing.read" },
  expense: { app: "expenses", permission: "expenses.read" },
  invoice: { app: "invoices", permission: "sales.invoices.read" },
} as const;

const itemForBill = (bill: VendorBillDto): FinanceDocumentItem => ({
  id: bill.id,
  recordId: bill.id,
  reference: bill.billNumber ?? bill.id,
  title: bill.sourceFilename ?? "Supplier invoice",
  counterparty: bill.supplierName ?? null,
  category: bill.supplierInvoiceDetails ? "Supplier-submitted invoice" : "Supplier invoice",
  date: bill.billDate ?? bill.createdAt.slice(0, 10),
});

const itemForReceipt = (receipt: ExpenseReceiptDraft): FinanceDocumentItem => ({
  id: receipt.id,
  recordId: receipt.submittedExpenseId ?? receipt.id,
  reference: receipt.submittedExpenseId ?? receipt.id,
  title: receipt.filename,
  counterparty: receipt.merchant,
  category: receipt.category ?? "Expense receipt",
  date: receipt.expenseDate ?? receipt.receivedAt.slice(0, 10),
});

function itemForManualExpense(
  expense: Awaited<ReturnType<GetExpenseUseCase["execute"]>>,
  files: OpenFile[]
): FinanceDocumentItem {
  return {
    id: FINANCE_MANUAL_EXPENSE_PREFIX + expense.id,
    recordId: expense.id,
    reference: expense.id,
    title: files[0]?.view.title ?? "Expense receipt",
    counterparty: expense.merchant,
    category: expense.category ?? "Expense receipt",
    date: expense.issuedAt.toISOString().slice(0, 10),
  };
}

const itemForInvoice = (invoice: InvoiceDto): FinanceDocumentItem => ({
  id: invoice.id,
  recordId: invoice.id,
  reference: invoice.number ?? invoice.id,
  title: "Invoice PDF",
  counterparty: invoice.billToName ?? null,
  category: "Generated invoice",
  date: invoice.invoiceDate ?? invoice.createdAt.slice(0, 10),
});

function itemForClaim(claim: ExpenseClaim): FinanceDocumentItem {
  const submitted = claim.submissions.at(-1);
  const facts = submitted?.facts ?? claim.draft;
  return {
    id: claim.id,
    recordId: claim.id,
    reference: claim.id,
    title: "Claim receipts",
    counterparty: facts?.merchant ?? null,
    category: facts?.category ?? "Expense claim",
    date: facts?.expenseDate ?? claim.createdAt.slice(0, 10),
  };
}

function matches(item: FinanceDocumentItem, query: FinanceDocumentListQuery) {
  const text = query.search?.toLocaleLowerCase();
  return (
    (!text ||
      [item.title, item.reference, item.counterparty, item.category].some((value) =>
        value?.toLocaleLowerCase().includes(text)
      )) &&
    (!query.from || item.date >= query.from) &&
    (!query.to || item.date <= query.to) &&
    (!query.category ||
      item.category.toLocaleLowerCase().includes(query.category.toLocaleLowerCase()))
  );
}

@Injectable()
export class FinanceDocumentsCatalog {
  constructor(
    private readonly authorization: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly purchasing: PurchasingApplication,
    private readonly billAccess: VendorBillLinkAccess,
    private readonly receipts: ExpenseReceiptEmail,
    private readonly getExpense: GetExpenseUseCase,
    private readonly listExpenses: ListExpensesUseCase,
    private readonly claims: ExpenseClaimsUseCase,
    private readonly invoices: InvoicesApplication,
    @Inject(FINANCE_DOCUMENT_FILES) private readonly storage: FinanceDocumentFilesPort,
    private readonly paymentPdf: FinancePaymentPdf,
    @Inject(FINANCE_EVIDENCE_DOCUMENTS) private readonly evidence: FinanceEvidenceDocumentsPort,
    private readonly supporting: FinanceSupportingDocuments,
    private readonly billReview: VendorBillReviewService
  ) {}

  async list(
    actor: FinanceDocumentActor,
    query: FinanceDocumentListQuery
  ): Promise<FinanceDocumentList> {
    await this.authorize(actor, query.source);
    let result = await this.listOwnerPage(actor, query);
    // Distinct owners paginate differently. Continue past sparse pages of authorized files
    // while capping the number of source pages read by any one request.
    for (let scanned = 1; scanned < 5 && !result.items.length && result.nextCursor; scanned++) {
      result = await this.listOwnerPage(actor, { ...query, cursor: result.nextCursor });
    }
    return result;
  }

  private async listOwnerPage(
    actor: FinanceDocumentActor,
    query: FinanceDocumentListQuery
  ): Promise<FinanceDocumentList> {
    switch (query.source) {
      case "supplier": {
        const { items, nextCursor } = unwrap(
          await this.purchasing.listVendorBills.execute(
            {
              supplierPartyId: query.supplierId,
              cursor: query.cursor,
              pageSize: query.pageSize,
            },
            actor
          )
        );
        const owners = await Promise.all(
          items.map(async (bill) => {
            if (!(await this.billAccess.find(bill.id, actor))) {
              return null;
            }
            const original = bill.sourceFilename
              ? await this.storage.original(actor, `${VENDOR_BILL_DOCUMENT_PREFIX}${bill.id}`)
              : null;
            const scoped = unwrap(
              await this.purchasing.getVendorBill.execute({ vendorBillId: bill.id }, actor)
            ).vendorBill;
            const item = itemForBill(scoped);
            return {
              item,
              existing: Boolean(original || scoped.payments?.length) && matches(item, query),
            };
          })
        );
        const authorized = owners.filter((owner) => owner !== null);
        return {
          items: (await this.canReadDocuments(actor))
            ? await this.includeSupportingDocuments(actor, "VENDOR_BILL", query, authorized)
            : authorized.filter(({ existing }) => existing).map(({ item }) => item),
          nextCursor: nextCursor ?? null,
        };
      }
      case "expense":
        return this.expensePage(actor, query);
      case "claim": {
        const page = this.page(query.cursor);
        const result = await this.claims.list(
          {
            view: query.audience === "mine" ? "own" : query.audience,
            page,
            pageSize: query.pageSize,
          },
          actor
        );
        const canBookkeep = result.access.canBookkeep;
        const rows = await Promise.all(
          result.items.map(async ({ id }) => {
            const value = await this.claims.detail(id, actor);
            return value.receipts.length ||
              value.submissions.some(({ receipts }) => receipts.length) ||
              (canBookkeep && value.bookkeeping?.reimbursements.length)
              ? itemForClaim(value)
              : null;
          })
        );
        return {
          items: rows.filter((item): item is FinanceDocumentItem =>
            Boolean(item && matches(item, query))
          ),
          nextCursor: result.page * result.pageSize < result.total ? String(page + 1) : null,
        };
      }
      case "invoice": {
        const page = this.page(query.cursor);
        const result = unwrap(
          await this.invoices.listInvoices.execute(
            {
              page,
              pageSize: query.pageSize,
            },
            actor
          )
        );
        const rows = await Promise.all(
          result.items.map(async (invoice) =>
            (await this.storage.invoice(actor, invoice.id)).length ? itemForInvoice(invoice) : null
          )
        );
        return {
          items: rows.filter((item): item is FinanceDocumentItem =>
            Boolean(item && matches(item, query))
          ),
          nextCursor: result.pageInfo?.hasNextPage || result.nextCursor ? String(page + 1) : null,
        };
      }
    }
  }

  async detail(
    actor: FinanceDocumentActor,
    source: FinanceDocumentSource,
    id: string
  ): Promise<FinanceDocumentDetail> {
    const { item, files, paymentPdfs } = await this.resolve(actor, source, id);
    return { item, files: files.map(({ view }) => view), paymentPdfs: paymentPdfs ?? [] };
  }

  async download(
    actor: FinanceDocumentActor,
    source: FinanceDocumentSource,
    id: string,
    fileId: string
  ) {
    const { files } = await this.resolve(actor, source, id);
    const file = files.find(({ view }) => view.id === fileId);
    const url = file ? await file.download() : null;
    if (!url) {
      throw new NotFoundException("Document file not found");
    }
    return url;
  }

  async attachSupportingFile(
    actor: FinanceDocumentActor,
    source: "supplier" | "expense",
    id: string,
    input: FinanceSupportingDocumentUpload
  ) {
    await this.authorize(actor, source);
    const { permissions } = await this.authorization.execute(actor);
    const required = [
      "documents.read",
      "documents.manage",
      source === "supplier" ? "purchasing.write" : "expenses.write",
    ];
    if (
      required.some(
        (permission) =>
          permissions.denied.includes(permission) ||
          !(permissions.allowAll || permissions.allowed.includes(permission))
      )
    ) {
      throw new ForbiddenException("Supporting document upload denied");
    }

    const scope = { tenantId: actor.tenantId, workspaceId: actor.workspaceId };
    if (source === "supplier") {
      const bill = await this.billAccess.find(id, actor);
      if (!bill) {
        throw new NotFoundException("Supplier invoice not found");
      }
      return this.supporting.attach(
        { ...scope, kind: "VENDOR_BILL", id: bill.vendorBillId },
        actor.userId,
        input
      );
    }

    if (!id.startsWith(FINANCE_MANUAL_EXPENSE_PREFIX)) {
      throw new NotFoundException("Ordinary expense not found");
    }
    const expenseId = id.slice(FINANCE_MANUAL_EXPENSE_PREFIX.length);
    if (!expenseId || expenseId.startsWith(EMAILED_EXPENSE_PREFIX)) {
      throw new NotFoundException("Ordinary expense not found");
    }
    const expense = await this.getExpense.execute({ expenseId }, actor);
    return this.supporting.attach(
      { ...scope, kind: "EXPENSE", id: expense.id },
      actor.userId,
      input
    );
  }

  async recordHistory(actor: FinanceDocumentActor, source: "supplier" | "claim", id: string) {
    if (source === "claim") {
      const claim = await this.claims.detail(id, actor);
      return FinanceRecordHistorySchema.parse({
        source,
        review: claim.history,
        bookkeeping: claim.bookkeeping,
      });
    }

    await this.authorize(actor, source);
    if (!(await this.billAccess.find(id, actor))) {
      throw new NotFoundException("Supplier invoice not found");
    }
    const [{ canManage }, { permissions }] = await Promise.all([
      this.workspaces.execute(actor),
      this.authorization.execute(actor),
    ]);
    const canReadPayments =
      !permissions.denied.includes("purchasing.write") &&
      (permissions.allowAll || permissions.allowed.includes("purchasing.write"));
    const [review, payments] = await Promise.all([
      this.billReview.view({ ...actor, canManage }, id),
      canReadPayments
        ? this.purchasing.listBillPayments.execute({ vendorBillId: id }, actor).then(unwrap)
        : null,
    ]);
    return FinanceRecordHistorySchema.parse({
      source,
      review,
      payments: payments?.payments ?? null,
    });
  }

  async generatePaymentPdf(
    actor: FinanceDocumentActor,
    source: FinanceDocumentSource,
    id: string,
    paymentId: string
  ) {
    await this.authorize(actor, source);
    const scope = { tenantId: actor.tenantId, workspaceId: actor.workspaceId, id: paymentId };
    if (source === "supplier" && (await this.billAccess.find(id, actor))) {
      const { vendorBill } = unwrap(
        await this.purchasing.getVendorBill.execute({ vendorBillId: id }, actor)
      );
      const { payments } = unwrap(
        await this.purchasing.listBillPayments.execute({ vendorBillId: id }, actor)
      );
      const payment = payments.find(({ id }) => id === paymentId);
      if (payment) {
        return this.paymentPdf.generate(
          { ...scope, kind: "VENDOR_BILL_PAYMENT" },
          {
            sourceReference: vendorBill.billNumber ?? id,
            amountMinor: payment.amountCents,
            currency: payment.currency,
            scale: vendorBill.amountScale ?? 2,
            paidOn: payment.paymentDate,
            reference: payment.reference ?? null,
            reversed: Boolean(payment.reversedAt),
          },
          actor.userId
        );
      }
    }
    if (source === "claim" && (await this.canBookkeep(actor))) {
      const claim = await this.claims.detail(id, actor);
      const payment = claim.bookkeeping?.reimbursements.find(({ id }) => id === paymentId);
      if (payment) {
        return this.paymentPdf.generate(
          { ...scope, kind: "CLAIM_REIMBURSEMENT" },
          {
            sourceReference: id,
            amountMinor: payment.amountCents,
            currency: payment.currency,
            scale: currencyMinorUnitDigits(payment.currency),
            paidOn: payment.paidOn,
            reference: payment.reference,
            reversed: Boolean(payment.voided),
          },
          actor.userId
        );
      }
    }
    throw new NotFoundException("Payment record not found");
  }

  private async resolve(
    actor: FinanceDocumentActor,
    source: FinanceDocumentSource,
    id: string
  ): Promise<Detail> {
    await this.authorize(actor, source);
    switch (source) {
      case "supplier": {
        if (!(await this.billAccess.find(id, actor))) {
          throw new NotFoundException("Supplier invoice not found");
        }
        const { vendorBill } = unwrap(
          await this.purchasing.getVendorBill.execute({ vendorBillId: id }, actor)
        );
        const { payments } = unwrap(
          await this.purchasing.listBillPayments.execute({ vendorBillId: id }, actor)
        );
        const paymentsFiles = await Promise.all(
          payments.map(({ id }) =>
            this.evidenceFiles({
              tenantId: actor.tenantId,
              workspaceId: actor.workspaceId,
              id,
              kind: "VENDOR_BILL_PAYMENT",
            })
          )
        );
        const supporting = (await this.canReadDocuments(actor))
          ? await this.evidenceFiles({
              tenantId: actor.tenantId,
              workspaceId: actor.workspaceId,
              id,
              kind: "VENDOR_BILL",
            })
          : [];
        const original = await this.storage.original(actor, `${VENDOR_BILL_DOCUMENT_PREFIX}${id}`);
        return {
          item: itemForBill(vendorBill),
          files: [...(original ? [original] : []), ...supporting, ...paymentsFiles.flat()],
          paymentPdfs: payments.map((payment) => ({
            id: payment.id,
            paidOn: payment.paymentDate,
            reversed: Boolean(payment.reversedAt),
          })),
        };
      }
      case "expense": {
        if (id.startsWith(FINANCE_MANUAL_EXPENSE_PREFIX)) {
          return this.manualExpenseDetail(actor, id.slice(FINANCE_MANUAL_EXPENSE_PREFIX.length));
        }
        const receiptActor = await this.receiptActor(actor);
        const receipt = await this.receipts.get(receiptActor, id);
        const original = await this.storage.original(
          actor,
          `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${id}`
        );
        return {
          item: itemForReceipt(receipt),
          files: original
            ? [{ view: original.view, download: () => this.receipts.original(receiptActor, id) }]
            : [],
        };
      }
      case "claim": {
        const claim = await this.claims.detail(id, actor);
        const files = this.claimFiles(actor, claim);
        const payments = (await this.canBookkeep(actor))
          ? (claim.bookkeeping?.reimbursements ?? [])
          : [];
        if (payments.length) {
          const evidence = await Promise.all(
            payments.map(({ id }) =>
              this.evidenceFiles({
                tenantId: actor.tenantId,
                workspaceId: actor.workspaceId,
                id,
                kind: "CLAIM_REIMBURSEMENT",
              })
            )
          );
          files.push(...evidence.flat());
        }
        return {
          item: itemForClaim(claim),
          files,
          paymentPdfs: payments.map((payment) => ({
            id: payment.id,
            paidOn: payment.paidOn,
            reversed: Boolean(payment.voided),
          })),
        };
      }
      case "invoice": {
        const { invoice } = unwrap(
          await this.invoices.getInvoiceById.execute({ invoiceId: id }, actor)
        );
        const files = await this.storage.invoice(actor, id);
        return {
          item: itemForInvoice(invoice),
          files,
        };
      }
    }
  }

  private async expensePage(actor: FinanceDocumentActor, query: FinanceDocumentListQuery) {
    const canReadDocuments = await this.canReadDocuments(actor);
    if (!query.cursor?.startsWith(FINANCE_MANUAL_EXPENSE_PREFIX)) {
      const receiptActor = await this.receiptActor(actor);
      const result = await this.receipts.list(receiptActor, query.cursor, query.pageSize);
      return {
        items: result.items
          .filter(
            (receipt) => !receipt.spendReviewRequested || receipt.claimantUserId === actor.userId
          )
          .map(itemForReceipt)
          .filter((item) => matches(item, query)),
        nextCursor:
          result.nextCursor ?? (canReadDocuments ? FINANCE_MANUAL_EXPENSE_PREFIX + "1" : null),
      };
    }
    if (!canReadDocuments) {
      throw new ForbiddenException("Expense document access denied");
    }
    const page = this.page(query.cursor.slice(FINANCE_MANUAL_EXPENSE_PREFIX.length));
    const result = await this.listExpenses.execute(
      { page, pageSize: query.pageSize, includeEmailedReceipts: false },
      actor
    );
    const attachments = await this.storage.expenseAttachments(
      actor,
      result.items.map(({ id }) => id)
    );
    const rows = result.items.map((expense) => {
      const files = attachments.get(expense.id) ?? [];
      const item = itemForManualExpense(expense, files);
      return {
        item,
        existing: files.some(({ view }) => matches({ ...item, title: view.title }, query)),
      };
    });
    return {
      items: await this.includeSupportingDocuments(actor, "EXPENSE", query, rows),
      nextCursor: result.pageInfo.hasNextPage
        ? FINANCE_MANUAL_EXPENSE_PREFIX + String(page + 1)
        : null,
    };
  }

  private async includeSupportingDocuments(
    actor: FinanceDocumentActor,
    kind: "VENDOR_BILL" | "EXPENSE",
    query: FinanceDocumentListQuery,
    rows: Array<{ item: FinanceDocumentItem; existing: boolean }>
  ) {
    const metadataMatches: string[] = [];
    const needsTitleMatch: string[] = [];
    for (const { item, existing } of rows) {
      if (existing || !matches(item, { ...query, search: undefined })) {
        continue;
      }
      const needsTitle = query.search && !matches({ ...item, title: "" }, query);
      (needsTitle ? needsTitleMatch : metadataMatches).push(item.recordId);
    }
    const [byOwner, byTitle] = await Promise.all([
      this.evidence.previewTitles(actor, kind, metadataMatches),
      this.evidence.previewTitles(actor, kind, needsTitleMatch, query.search),
    ]);
    return rows.flatMap(({ item, existing }) => {
      const title = byOwner.get(item.recordId) ?? byTitle.get(item.recordId);
      return existing ? [item] : title ? [{ ...item, title }] : [];
    });
  }

  private async manualExpenseDetail(actor: FinanceDocumentActor, id: string): Promise<Detail> {
    if (!id || id.startsWith(EMAILED_EXPENSE_PREFIX)) {
      throw new NotFoundException("Expense not found");
    }
    if (!(await this.canReadDocuments(actor))) {
      throw new ForbiddenException("Expense document access denied");
    }
    const expense = await this.getExpense.execute({ expenseId: id }, actor);
    const files =
      (await this.storage.expenseAttachments(actor, [expense.id])).get(expense.id) ?? [];
    const supporting = await this.evidenceFiles({
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      id: expense.id,
      kind: "EXPENSE",
    });
    const attachments = [...files, ...supporting];
    return { item: itemForManualExpense(expense, attachments), files: attachments };
  }

  private async canReadDocuments(actor: FinanceDocumentActor) {
    const { permissions } = await this.authorization.execute(actor);
    const permission = "documents.read";
    return (
      !permissions.denied.includes(permission) &&
      (permissions.allowAll || permissions.allowed.includes(permission))
    );
  }

  private async canBookkeep(actor: FinanceDocumentActor) {
    const { permissions } = await this.authorization.execute(actor);
    const permission = "expenses.claims.bookkeeping";
    return (
      !permissions.denied.includes(permission) &&
      (permissions.allowAll || permissions.allowed.includes(permission))
    );
  }

  private claimFiles(actor: FinanceDocumentActor, claim: ExpenseClaim): OpenFile[] {
    const current = new Set(claim.receipts.map(({ id }) => id));
    const visible = new Map<string, FinanceDocumentFile>();
    for (const submission of claim.submissions) {
      for (const receipt of submission.receipts) {
        visible.set(receipt.id, {
          id: receipt.id,
          title: receipt.name,
          contentType: receipt.mediaType,
          sizeBytes: receipt.size,
          kind: "original",
          recordedAt: receipt.addedAt,
          current: current.has(receipt.id),
          revision: submission.number,
        });
      }
    }
    for (const receipt of claim.receipts) {
      if (!visible.has(receipt.id)) {
        const revision = (claim.submissions.at(-1)?.number ?? 0) + 1;
        visible.set(receipt.id, {
          id: receipt.id,
          title: receipt.name,
          contentType: receipt.mediaType,
          sizeBytes: receipt.size,
          kind: "original",
          recordedAt: receipt.addedAt,
          current: true,
          revision,
        });
      }
    }
    return [...visible.values()]
      .sort((a, b) => b.revision - a.revision || b.recordedAt.localeCompare(a.recordedAt))
      .map((view) => ({ view, download: () => this.claims.receiptUrl(claim.id, view.id, actor) }));
  }

  private async evidenceFiles(owner: FinanceEvidenceOwner): Promise<OpenFile[]> {
    return (await this.evidence.list(owner)).map((view) => ({
      view,
      download: () => this.evidence.downloadUrl(owner, view.id),
    }));
  }

  private async receiptActor(actor: FinanceDocumentActor) {
    const workspace = await this.workspaces.execute(actor);
    const { permissions } = await this.authorization.execute(actor);
    return {
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      canReview: workspace.canManage,
      canWrite:
        !permissions.denied.includes("expenses.write") &&
        (permissions.allowAll || permissions.allowed.includes("expenses.write")),
    };
  }

  private async authorize(actor: FinanceDocumentActor, source: FinanceDocumentSource) {
    if (source === "claim") {
      // Claim use cases enforce audience, ownership, and tenancy.
      return;
    }
    const { app, permission } = sourceAccess[source];
    const [{ permissions }, entitlement] = await Promise.all([
      this.authorization.execute(actor),
      this.entitlements.getTenantEntitlement(actor.tenantId),
    ]);
    if (
      !entitlement.isAppEnabled(app) ||
      (source === "invoice" && !entitlement.hasCapability("invoices.pdf")) ||
      permissions.denied.includes(permission) ||
      !(permissions.allowAll || permissions.allowed.includes(permission))
    ) {
      throw new ForbiddenException("Finance document access denied");
    }
  }

  private page(cursor?: string) {
    if (!cursor) {
      return 1;
    }
    const value = Number(cursor);
    if (!Number.isInteger(value) || value < 1 || value > 10_000) {
      throw new NotFoundException("Document page not found");
    }
    return value;
  }
}
