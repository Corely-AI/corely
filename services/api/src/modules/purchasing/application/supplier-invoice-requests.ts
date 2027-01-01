import { RECURRING_ORDER_INVITATION_DELIVERED } from "./recurring-order-invitation.event";
import { compareRecurringInvoiceLines } from "../domain/recurring-invoice-comparison";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
} from "@nestjs/common";
import type {
  PurchaseOrderStatus,
  SendSupplierInvoiceRequestInput,
  SubmittedSupplierInvoice,
  SupplierInvoiceScheduleExceptions,
  SubmitSupplierInvoiceInput,
  SupplierInvoiceRequestStatus,
  SupplierInvoiceReview,
  SupplierInvoiceSubmission,
} from "@corely/contracts";
import {
  checkSupplierInvoiceAmounts,
  SupplierInvoicePaymentPrefillSchema,
} from "@corely/contracts";
import {
  parseLocalDate,
  type AuditPort,
  type ClockPort,
  type EmailSenderPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  ValidationError,
} from "@corely/kernel";
import { z } from "zod";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import type { VendorBillDocumentsPort } from "../../documents/public";
import type { SupplierQueryPort } from "./ports/supplier-query.port";
import type {
  SupplierInvoiceRequest,
  SupplierInvoiceRequestRepository,
} from "./ports/supplier-invoice-request.repository";
import { buildLineItems } from "./use-cases/purchasing-bill.helpers";
import { renderSupplierInvoiceReceipt } from "./supplier-invoice-receipt";
import { validateVendorBillOriginal } from "./validate-vendor-bill-original";

export const SUPPLIER_INVOICE_REQUESTED = "purchasing.supplier-invoice-requested.v1";
export const COMPOSED_SUPPLIER_INVOICE_REQUESTED = "purchasing.supplier-invoice-requested.v2";
export const SUPPLIER_INVOICE_UPLOAD_CLEANUP = "purchasing.supplier-invoice-upload-cleanup.v1";
export const SUPPLIER_INVOICE_RECEIPT = "purchasing.supplier-invoice-receipt.v1";

type WorkspaceScope = { tenantId: string; workspaceId: string };
type Buyer = WorkspaceScope & { userId: string };
type Dependencies = {
  requests: SupplierInvoiceRequestRepository;
  suppliers: SupplierQueryPort;
  workspaceName: (scope: WorkspaceScope) => Promise<string | null>;
  createBill: (
    bill: VendorBillAggregate,
    tx: TransactionContext,
    details?: SubmittedSupplierInvoice,
    scheduleExceptions?: SupplierInvoiceScheduleExceptions
  ) => Promise<boolean>;
  latestSubmission: (
    scope: Pick<
      SupplierInvoiceRequest,
      "tenantId" | "workspaceId" | "supplierPartyId" | "recipient"
    > & { submittedBefore: Date; currency?: string }
  ) => Promise<SubmittedSupplierInvoice | null>;
  documents: Pick<VendorBillDocumentsPort, "stage" | "register" | "discardUnregisteredAttempt">;
  wholeDongForVnd: (scope: WorkspaceScope, tx: TransactionContext) => Promise<boolean>;
  unitOfWork: UnitOfWorkPort;
  outbox: OutboxPort;
  composedDeliveryFailed: (
    request: SupplierInvoiceRequest,
    tx?: TransactionContext
  ) => Promise<boolean>;
  audit: AuditPort;
  clock: ClockPort;
  signingSecret: string | undefined;
  backofficeUrl: string | undefined;
};

const REQUEST_LIFETIME_MS = 14 * 24 * 60 * 60 * 1_000;

function validateAmounts(input: SubmitSupplierInvoiceInput, currency: string) {
  const result = checkSupplierInvoiceAmounts(input, currency);
  if (result) {
    const message = {
      amountLimit: "This amount exceeds the limit for the invoice currency.",
      totalLimit: "The invoice total, including VAT, exceeds the limit for its currency.",
    }[result.reason];
    throw new ValidationError(
      message,
      [{ message, members: result.path.map(String) }],
      result.reason
    );
  }
}
const UPLOAD_LIFETIME_MS = 60 * 60 * 1_000;
const UPLOAD_CLEANUP_DELAY_MS = 24 * 60 * 60 * 1_000;
const INVALID_LINK = "This invoice request link is invalid, expired or unavailable.";
const ORDER_STATUSES = new Set<PurchaseOrderStatus>([
  "APPROVED",
  "SENT",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CLOSED",
]);
const emailSchema = z.string().email();
const requestIdSchema = z.string().uuid();
const senderName = (buyerName?: string) =>
  buyerName?.trim() ? `${buyerName.trim()} via Corely` : "Corely";

export class SupplierInvoiceRequests {
  private readonly logger = new Logger(SupplierInvoiceRequests.name);
  constructor(private readonly deps: Dependencies) {}

  async status(scope: WorkspaceScope, orderId: string): Promise<SupplierInvoiceRequestStatus> {
    const order = await this.order(scope, orderId);
    const [existing, supplierEmail] = await Promise.all([
      this.deps.requests.findByOrder(scope.tenantId, order.id),
      ORDER_STATUSES.has(order.status)
        ? this.scheduleRecipient(scope.tenantId, order.supplierPartyId)
        : null,
    ]);
    return this.statusFor(scope, existing, supplierEmail, order.status === "CANCELED");
  }

  async request(
    buyer: Buyer,
    orderId: string,
    email?: SendSupplierInvoiceRequestInput
  ): Promise<SupplierInvoiceRequestStatus> {
    this.signingKey();
    this.requestUrl();
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.requests.lockOrder(buyer.tenantId, orderId, tx);
      const order = await this.order(buyer, orderId, tx);
      if (!ORDER_STATUSES.has(order.status)) {
        throw new ConflictException("Approve the purchase order before requesting an invoice.");
      }
      const existing = await this.deps.requests.findByOrder(buyer.tenantId, order.id, tx);
      if (existing && !this.inWorkspace(existing, buyer)) {
        throw new ConflictException("An invoice was already requested for this purchase order.");
      }
      const supplierEmail = await this.scheduleRecipient(buyer.tenantId, order.supplierPartyId, tx);
      const now = this.deps.clock.now();
      if (
        existing &&
        (existing.vendorBillId ||
          (existing.expiresAt > now && !(await this.deliveryNeedsRetry(existing, tx))))
      ) {
        if (
          email &&
          (existing.recipient !== email.recipient ||
            existing.emailSubject !== email.subject ||
            existing.emailMessage !== email.message)
        ) {
          throw new ConflictException("Another invoice request already exists for this order.");
        }
        return this.statusFor(buyer, existing, supplierEmail, false, tx);
      }
      if (!supplierEmail) {
        throw new ConflictException(
          "Add a valid email address to the supplier before requesting an invoice."
        );
      }
      if (existing?.emailSubject && !email) {
        throw new ConflictException("Use the invoice request form to send a new link.");
      }
      if (email && email.recipient !== supplierEmail) {
        throw new ConflictException(
          "The supplier email changed. Refresh the purchase order and try again."
        );
      }

      const request: SupplierInvoiceRequest = {
        id: existing?.id ?? randomUUID(),
        tenantId: buyer.tenantId,
        workspaceId: buyer.workspaceId,
        purchaseOrderId: order.id,
        supplierPartyId: order.supplierPartyId,
        requestedBy: buyer.userId,
        recipient: supplierEmail,
        emailSubject: email?.subject ?? null,
        emailMessage: email?.message ?? null,
        deliveryId: randomUUID(),
        expiresAt: new Date(now.getTime() + REQUEST_LIFETIME_MS),
        deliveredAt: null,
        deliveryErrorAt: null,
        vendorBillId: null,
      };
      await this.deps.requests.save(request, tx);
      await this.deps.outbox.enqueue(
        {
          tenantId: buyer.tenantId,
          eventType: email ? COMPOSED_SUPPLIER_INVOICE_REQUESTED : SUPPLIER_INVOICE_REQUESTED,
          payload: { requestId: request.id, deliveryId: request.deliveryId },
          correlationId: email ? request.deliveryId : undefined,
        },
        tx
      );
      await this.deps.audit.log(
        {
          tenantId: buyer.tenantId,
          userId: buyer.userId,
          entityType: "SupplierInvoiceRequest",
          entityId: request.id,
          action: "purchasing.supplier-invoice.requested",
          metadata: { workspaceId: buyer.workspaceId, purchaseOrderId: order.id },
        },
        tx
      );
      return this.statusFor(buyer, request, supplierEmail, false, tx);
    });
  }

  async review(token: string): Promise<SupplierInvoiceReview> {
    const request = await this.authenticatedRequest(token);
    const { order, buyerName } = await this.activeOrder(request);
    if (request.vendorBillId) {
      return { submitted: true };
    }
    const header = {
      submitted: false as const,
      buyerName,
      orderReference: order.poNumber ?? order.id,
      currency: order.currency,
      lineItems: order.lineItems.slice(0, 100),
    };
    const supplier = await this.deps.suppliers.getSupplierById(
      request.tenantId,
      request.supplierPartyId
    );
    if (!supplier?.archivedAt && supplier?.email?.trim() === request.recipient) {
      // Link issuance is a stable upper bound even if email delivery is retried.
      const prefillScope = {
        ...request,
        submittedBefore: new Date(request.expiresAt.getTime() - REQUEST_LIFETIME_MS),
      };
      const previous = await this.deps.latestSubmission(prefillScope);
      if (previous) {
        const bank =
          previous.currency === order.currency
            ? previous
            : await this.deps.latestSubmission({ ...prefillScope, currency: order.currency });
        return {
          ...header,
          billingPrefilled: true,
          billingAddress: previous.details.billingAddress,
          vatId: previous.details.vatId,
          billingEmail: previous.details.billingEmail,
          supplierName: previous.details.legalName,
          bankName: bank?.bankName,
          payment: bank
            ? SupplierInvoicePaymentPrefillSchema.parse(bank.details.payment)
            : undefined,
        };
      }
    }
    const address = supplier?.billingAddress;
    const locality = [address?.postalCode, address?.city].filter(Boolean).join(" ");
    const billingAddress = [address?.line1, address?.line2, locality, address?.country]
      .map((part) => part?.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(", ");
    const vatId = supplier?.vatId?.trim();
    return {
      ...header,
      billingAddress: billingAddress && billingAddress.length <= 500 ? billingAddress : undefined,
      vatId: vatId && vatId.length <= 60 ? vatId : undefined,
      billingEmail: request.recipient,
      supplierName: supplier?.displayName,
    };
  }

  async submit(
    input: SubmitSupplierInvoiceInput,
    original?: { filename: string; contentType: string; bytes: Buffer }
  ): Promise<SupplierInvoiceSubmission> {
    const { token, ...invoice } = input;
    const initialRequest = await this.authenticatedRequest(token);
    const { buyerName, order: initialOrder } = await this.activeOrder(initialRequest);
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          invoice,
          original && {
            filename: original.filename,
            contentType: original.contentType,
            checksum: createHash("sha256").update(original.bytes).digest("hex"),
          },
        ])
      )
      .digest("hex");
    const completed = (request: SupplierInvoiceRequest): SupplierInvoiceSubmission =>
      request.submissionFingerprint === fingerprint
        ? { submitted: true }
        : { submitted: true, alreadySubmitted: true };
    if (initialRequest.vendorBillId) {
      return completed(initialRequest);
    }
    if (initialRequest.emailSubject && !input.details) {
      const message = "Enter the supplier billing and payment details.";
      throw new ValidationError(message, [{ message, members: ["details", "legalName"] }]);
    }
    validateAmounts(input, initialOrder.currency);
    const owner = {
      tenantId: initialRequest.tenantId,
      workspaceId: initialRequest.workspaceId,
      billId: initialRequest.id,
    };
    const attemptId = original ? randomUUID() : undefined;
    const uploadStartedAt = this.deps.clock.now().getTime();
    try {
      const document =
        original && attemptId
          ? await this.stageOriginal(owner, original, attemptId, uploadStartedAt)
          : undefined;
      return await this.deps.unitOfWork.withinTransaction(async (tx) => {
        await this.deps.requests.lockOrder(
          initialRequest.tenantId,
          initialRequest.purchaseOrderId,
          tx
        );
        const request = await this.authenticatedRequest(token, tx);
        const order = await this.requestOrder(request, tx);
        if (request.vendorBillId) {
          return completed(request);
        }
        if (document && this.deps.clock.now().getTime() >= uploadStartedAt + UPLOAD_LIFETIME_MS) {
          throw new ConflictException("This invoice upload timed out. Please try again.");
        }
        validateAmounts(input, order.currency);
        const wholeDong =
          order.currency === "VND" &&
          input.lineItems.every(({ unitCostCents }) => unitCostCents % 100 === 0) &&
          (await this.deps.wholeDongForVnd(request, tx));
        const lineItems = wholeDong
          ? input.lineItems.map((line) => ({ ...line, unitCostCents: line.unitCostCents / 100 }))
          : input.lineItems;
        const bill = VendorBillAggregate.createDraft({
          id: owner.billId,
          tenantId: request.tenantId,
          workspaceId: request.workspaceId,
          supplierPartyId: request.supplierPartyId,
          purchaseOrderId: request.purchaseOrderId,
          sourceFilename: document?.filename,
          billNumber: input.billNumber,
          billDate: parseLocalDate(input.billDate),
          dueDate: parseLocalDate(input.dueDate),
          currency: order.currency,
          amountScale: wholeDong ? 0 : undefined,
          notes: input.notes,
          lineItems: buildLineItems({
            idGenerator: { newId: randomUUID },
            lineItems,
          }),
          now: this.deps.clock.now(),
        });
        const scheduleExceptions =
          order.schedulePriceToleranceMinor == null
            ? undefined
            : compareRecurringInvoiceLines(
                order.lineItems,
                bill.lineItems.map((line) => ({
                  ...line,
                  unitCostCents: wholeDong ? line.unitCostCents * 100 : line.unitCostCents,
                })),
                order.schedulePriceToleranceMinor
              );
        const submittedDetails = input.details && {
          details: input.details,
          ...(input.bankName ? { bankName: input.bankName } : {}),
          supplierPartyId: request.supplierPartyId,
          currency: order.currency,
          netCents: bill.totals.subtotalCents * (wholeDong ? 100 : 1),
          scheduleExceptions,
        };
        if (!(await this.deps.createBill(bill, tx, submittedDetails, scheduleExceptions))) {
          throw new ConflictException(
            "An invoice with this number already exists. Contact the buyer."
          );
        }
        if (document) {
          await this.deps.documents.register(owner, document, tx);
        }
        await this.deps.requests.markSubmitted(
          request,
          bill.id,
          Boolean(document && submittedDetails),
          fingerprint,
          tx
        );
        await this.deps.outbox.enqueue(
          {
            tenantId: request.tenantId,
            eventType: SUPPLIER_INVOICE_RECEIPT,
            correlationId: request.id,
            dispatch: "outbox-only",
            payload: {
              requestId: request.id,
              fromName: senderName(buyerName),
              ...renderSupplierInvoiceReceipt(input, order, document?.filename),
            },
          },
          tx
        );
        await this.deps.audit.log(
          {
            tenantId: request.tenantId,
            userId: "system",
            entityType: "VendorBill",
            entityId: bill.id,
            action: "purchasing.supplier-invoice.submitted",
            metadata: {
              workspaceId: request.workspaceId,
              requestId: request.id,
              requestedBy: request.requestedBy,
            },
          },
          tx
        );
        return { submitted: true };
      });
    } finally {
      if (attemptId) {
        await this.deps.documents.discardUnregisteredAttempt(owner, attemptId).catch(() => {
          this.logger.warn("Could not clean up an unregistered supplier invoice upload");
        });
      }
    }
  }

  async cleanupUpload(
    tenantId: string,
    {
      workspaceId,
      requestId,
      attemptId,
    }: { workspaceId: string; requestId: string; attemptId: string }
  ): Promise<void> {
    await this.deps.documents.discardUnregisteredAttempt(
      { tenantId, workspaceId, billId: requestId },
      attemptId
    );
  }

  private async stageOriginal(
    owner: Parameters<VendorBillDocumentsPort["stage"]>[0],
    original: Parameters<VendorBillDocumentsPort["stage"]>[1],
    attemptId: string,
    uploadStartedAt: number
  ) {
    try {
      const file = await validateVendorBillOriginal(original);
      await this.deps.outbox.enqueue({
        tenantId: owner.tenantId,
        eventType: SUPPLIER_INVOICE_UPLOAD_CLEANUP,
        payload: { workspaceId: owner.workspaceId, requestId: owner.billId, attemptId },
        correlationId: attemptId,
        availableAt: new Date(uploadStartedAt + UPLOAD_CLEANUP_DELAY_MS),
        dispatch: "outbox-only",
      });
      return await this.deps.documents.stage(owner, { ...file, bytes: original.bytes }, attemptId);
    } catch (error) {
      if (error instanceof ValidationError) {
        throw new ValidationError(
          error.message,
          [{ message: error.message, members: ["file"] }],
          error.code
        );
      }
      throw error;
    }
  }

  async deliver(
    tenantId: string,
    event: { requestId: string; deliveryId: string },
    sender: EmailSenderPort
  ): Promise<void> {
    const request = await this.deps.requests.findById(event.requestId);
    if (
      !request ||
      request.tenantId !== tenantId ||
      request.deliveryId !== event.deliveryId ||
      request.deliveredAt ||
      request.vendorBillId ||
      request.expiresAt <= this.deps.clock.now()
    ) {
      return;
    }
    let recurringOrder = false;
    try {
      const { order, buyerName } = await this.activeOrder(request);
      recurringOrder =
        order.workspaceId === request.workspaceId && order.schedulePriceToleranceMinor != null;
      const link = this.requestUrl();
      link.hash = this.tokenFor(request);
      await sender.sendEmail({
        tenantId,
        fromName: senderName(buyerName),
        to: [request.recipient],
        idempotencyKey: request.deliveryId,
        subject: request.emailSubject ?? "Invoice requested",
        text: [
          request.emailMessage ??
            `${buyerName} has requested your invoice for purchase order ${order.poNumber ?? order.id}.`,
          "Open your private sign-in link to review the order and submit the invoice:",
          link.href,
          "The link expires in 14 days. Anyone with this link can access the request.",
        ].join("\n\n"),
      });
    } catch (error) {
      await this.deps.requests.recordDelivery(request, "retry", this.deps.clock.now());
      if (error instanceof NotFoundException) {
        return;
      }
      throw new Error("Supplier invoice request delivery failed");
    }
    if (!recurringOrder) {
      await this.deps.requests.recordDelivery(request, "sent", this.deps.clock.now());
      return;
    }
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.requests.lockOrder(request.tenantId, request.purchaseOrderId, tx);
      const current = await this.deps.requests.findById(request.id, tx);
      if (!current || current.deliveryId !== request.deliveryId || current.deliveredAt) {
        return;
      }
      await this.deps.requests.recordDelivery(current, "sent", this.deps.clock.now(), tx);
      const order = await this.deps.requests.findOrder(
        request.tenantId,
        request.purchaseOrderId,
        tx
      );
      if (order?.workspaceId === request.workspaceId && order.schedulePriceToleranceMinor != null) {
        await this.deps.outbox.enqueue(
          {
            tenantId: request.tenantId,
            eventType: RECURRING_ORDER_INVITATION_DELIVERED,
            payload: {
              workspaceId: request.workspaceId,
              orderId: order.id,
              deliveryId: current.deliveryId,
              expiresAt: current.expiresAt.toISOString(),
            },
            dispatch: "outbox-only",
          },
          tx
        );
      }
    });
  }

  async deliverScheduledReminder(
    scope: WorkspaceScope,
    orderId: string,
    confirmedRecipient: string,
    idempotencyKey: string,
    sender: EmailSenderPort,
    tx: TransactionContext,
    expectedDeliveryId?: string
  ): Promise<"WAIT" | "STOP" | "SENT"> {
    await this.deps.requests.lockOrder(scope.tenantId, orderId, tx);
    const order = await this.deps.requests.findOrder(scope.tenantId, orderId, tx);
    if (
      !order ||
      order.workspaceId !== scope.workspaceId ||
      order.status === "CANCELED" ||
      (await this.scheduleRecipient(scope.tenantId, order.supplierPartyId, tx)) !==
        confirmedRecipient
    ) {
      return "STOP";
    }
    const request = await this.deps.requests.findByOrder(scope.tenantId, orderId, tx);
    if (!request) {
      return "WAIT";
    }
    if (
      !this.inWorkspace(request, scope) ||
      request.vendorBillId ||
      (expectedDeliveryId && request.deliveryId !== expectedDeliveryId) ||
      request.recipient !== confirmedRecipient ||
      request.expiresAt <= this.deps.clock.now() ||
      request.supplierPartyId !== order.supplierPartyId ||
      !ORDER_STATUSES.has(order.status)
    ) {
      return "STOP";
    }
    if (!request.deliveredAt) {
      return "WAIT";
    }
    const buyerName = await this.buyerName(scope);
    const link = this.requestUrl();
    link.hash = this.tokenFor(request);
    await sender.sendEmail({
      tenantId: scope.tenantId,
      fromName: senderName(buyerName),
      to: [request.recipient],
      idempotencyKey,
      subject: "Reminder to submit your invoice",
      text: [
        `${buyerName} is waiting for your invoice for purchase order ${order.poNumber ?? order.id}.`,
        "Use your private link to submit the invoice before it expires:",
        link.href,
      ].join("\n\n"),
    });
    return "SENT";
  }

  async deliverReceipt(
    tenantId: string,
    {
      requestId,
      fromName,
      text,
      html,
    }: {
      requestId: string;
      fromName?: string;
      text: string;
      html: string;
    },
    sender: EmailSenderPort
  ): Promise<void> {
    const request = await this.deps.requests.findById(requestId);
    if (!request || request.tenantId !== tenantId || !request.vendorBillId) {
      return;
    }
    try {
      await sender.sendEmail({
        tenantId,
        fromName: fromName || "Corely",
        to: [request.recipient],
        subject: "Invoice submission received",
        text,
        html,
        idempotencyKey: `supplier-invoice-receipt-${requestId}`,
      });
    } catch {
      throw new Error("Supplier invoice receipt delivery failed");
    }
  }

  private async statusFor(
    scope: WorkspaceScope,
    request: SupplierInvoiceRequest | null,
    supplierEmail: string | null,
    canceled = false,
    tx?: TransactionContext
  ): Promise<SupplierInvoiceRequestStatus> {
    if (!request) {
      return { request: null, supplierEmail, canRequest: Boolean(supplierEmail) };
    }
    if (!this.inWorkspace(request, scope)) {
      return { request: null, supplierEmail: null, canRequest: false };
    }
    let state: NonNullable<SupplierInvoiceRequestStatus["request"]>["state"] = "QUEUED";
    if (request.vendorBillId) {
      state = "SUBMITTED";
    } else if (canceled) {
      state = "CANCELED";
    } else if (request.expiresAt <= this.deps.clock.now()) {
      state = "EXPIRED";
    } else if (request.deliveredAt) {
      state = "SENT";
    } else if (await this.deliveryNeedsRetry(request, tx)) {
      state = "DELIVERY_RETRY";
    }
    return {
      supplierEmail,
      canRequest: Boolean(supplierEmail && (state === "EXPIRED" || state === "DELIVERY_RETRY")),
      request: {
        recipient: request.recipient,
        state,
        expiresAt: request.expiresAt.toISOString(),
        vendorBillId: request.vendorBillId,
      },
    };
  }

  private async deliveryNeedsRetry(request: SupplierInvoiceRequest, tx?: TransactionContext) {
    return Boolean(
      !request.deliveredAt &&
      (request.deliveryErrorAt ||
        (request.emailSubject && (await this.deps.composedDeliveryFailed(request, tx))))
    );
  }

  private inWorkspace(request: SupplierInvoiceRequest, scope: WorkspaceScope): boolean {
    return request.tenantId === scope.tenantId && request.workspaceId === scope.workspaceId;
  }

  private async order(scope: WorkspaceScope, orderId: string, tx?: TransactionContext) {
    const order = await this.deps.requests.findOrder(scope.tenantId, orderId, tx);
    if (!order || (order.workspaceId && order.workspaceId !== scope.workspaceId)) {
      throw new NotFoundException("Purchase order not found.");
    }
    return order;
  }

  async scheduleRecipient(tenantId: string, supplierPartyId: string, tx?: TransactionContext) {
    const supplier = await this.deps.suppliers.getSupplierById(tenantId, supplierPartyId, tx);
    const email = emailSchema.safeParse(supplier?.email?.trim());
    return !supplier?.archivedAt && email.success ? email.data : null;
  }

  private async activeOrder(request: SupplierInvoiceRequest) {
    const [order, buyerName] = await Promise.all([
      this.requestOrder(request),
      this.buyerName(request),
    ]);
    return { order, buyerName };
  }

  private async buyerName(scope: WorkspaceScope) {
    const name = await this.deps.workspaceName(scope);
    if (!name) {
      throw new NotFoundException(INVALID_LINK);
    }
    return name;
  }

  private async requestOrder(request: SupplierInvoiceRequest, tx?: TransactionContext) {
    const order = await this.deps.requests.findOrder(request.tenantId, request.purchaseOrderId, tx);
    if (
      !order ||
      (order.workspaceId && order.workspaceId !== request.workspaceId) ||
      order.supplierPartyId !== request.supplierPartyId ||
      !ORDER_STATUSES.has(order.status)
    ) {
      throw new NotFoundException(INVALID_LINK);
    }
    return order;
  }

  private async authenticatedRequest(token: string, tx?: TransactionContext) {
    const [id] = token.split(".", 1);
    const request = requestIdSchema.safeParse(id).success
      ? await this.deps.requests.findById(id, tx)
      : null;
    if (!request || request.expiresAt <= this.deps.clock.now()) {
      throw new NotFoundException(INVALID_LINK);
    }
    const expected = Buffer.from(this.tokenFor(request));
    const actual = Buffer.from(token);
    if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) {
      throw new NotFoundException(INVALID_LINK);
    }
    return request;
  }

  private requestUrl() {
    try {
      const url = new URL("/supplier/invoice-request", this.deps.backofficeUrl);
      if (
        url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
      ) {
        return url;
      }
    } catch {
      // The buyer should see an unavailable request before anything is queued.
    }
    throw new ServiceUnavailableException("Configure the Backoffice URL for supplier invoices.");
  }

  private signingKey() {
    if (!this.deps.signingSecret) {
      throw new ServiceUnavailableException("Supplier invoice requests are unavailable.");
    }
    return createHmac("sha256", this.deps.signingSecret)
      .update(SUPPLIER_INVOICE_REQUESTED)
      .digest();
  }

  private tokenFor(request: SupplierInvoiceRequest) {
    const signature = createHmac("sha256", this.signingKey())
      .update(
        JSON.stringify([request.id, request.deliveryId, request.tenantId, request.workspaceId])
      )
      .digest("base64url");
    return `${request.id}.${signature}`;
  }
}
