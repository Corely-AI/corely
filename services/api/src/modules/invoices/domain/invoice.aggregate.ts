import { validateInvoiceDraft } from "@corely/invoices";
import { invoiceDocumentLineNetCents } from "@corely/contracts";
import { ValidationError, type LocalDate } from "@corely/kernel";
import {
  type InvoiceCreditAdjustment,
  type InvoiceLine,
  type InvoicePayment,
  type InvoiceStatus,
  type InvoiceTotals,
  type PdfStatus,
  type InvoiceSourceType,
  type PaymentDetailsSnapshot,
  type IssuerSnapshot,
  type TaxSnapshot,
} from "./invoice.types";

type BillToSnapshot = {
  name: string;
  email?: string | null;
  vatId?: string | null;
  address?: {
    line1: string;
    line2?: string | null;
    city?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
};

type ServicePeriod = { startDate: LocalDate; endDate: LocalDate };

function validateServicePeriod(period: ServicePeriod | null | undefined) {
  if (period && period.startDate > period.endDate) {
    throw new ValidationError("Service period must end on or after its start date.");
  }
}

type InvoiceProps = {
  id: string;
  tenantId: string;
  customerPartyId: string;
  currency: string;
  notes?: string | null;
  terms?: string | null;
  number?: string | null;
  status: InvoiceStatus;
  invoiceDate?: LocalDate | null;
  servicePeriod?: ServicePeriod | null;
  dueDate?: LocalDate | null;
  lineItems: InvoiceLine[];
  payments: InvoicePayment[];
  credits?: InvoiceCreditAdjustment[];
  issuedAt?: Date | null;
  sentAt?: Date | null;
  billToName?: string | null;
  billToEmail?: string | null;
  billToVatId?: string | null;
  billToAddressLine1?: string | null;
  billToAddressLine2?: string | null;
  billToCity?: string | null;
  billToPostalCode?: string | null;
  billToCountry?: string | null;
  createdAt: Date;
  updatedAt: Date;
  revision?: number;
  hiddenFromList?: boolean | null;
  pdfStorageKey?: string | null;
  pdfGeneratedAt?: Date | null;
  pdfSourceVersion?: string | null;
  pdfStatus?: PdfStatus;
  pdfFailureReason?: string | null;
  // Sales source tracking
  sourceType?: InvoiceSourceType | null;
  sourceId?: string | null;
  documentAmountScale?: number | null;
  releasedRejectedCorrectionAt?: Date | null;
  paymentDetails?: PaymentDetailsSnapshot | null;
  // New snapshots & references
  legalEntityId?: string | null;
  paymentMethodId?: string | null;
  issuerSnapshot?: IssuerSnapshot | null;
  taxSnapshot?: TaxSnapshot | null;
  paymentSnapshot?: PaymentDetailsSnapshot | null;
};

export class InvoiceAggregate {
  id: string;
  tenantId: string;
  customerPartyId: string;
  currency: string;
  notes?: string | null;
  terms?: string | null;
  number: string | null;
  status: InvoiceStatus;
  invoiceDate: LocalDate | null;
  servicePeriod: ServicePeriod | null;
  dueDate: LocalDate | null;
  lineItems: InvoiceLine[];
  payments: InvoicePayment[];
  credits: InvoiceCreditAdjustment[];
  issuedAt: Date | null;
  sentAt: Date | null;
  billToName: string | null;
  billToEmail: string | null;
  billToVatId: string | null;
  billToAddressLine1: string | null;
  billToAddressLine2: string | null;
  billToCity: string | null;
  billToPostalCode: string | null;
  billToCountry: string | null;
  createdAt: Date;
  updatedAt: Date;
  revision: number;
  hiddenFromList: boolean | null;
  pdfStorageKey: string | null;
  pdfGeneratedAt: Date | null;
  pdfSourceVersion: string | null;
  pdfStatus: PdfStatus;
  pdfFailureReason: string | null;
  sourceType: InvoiceSourceType | null;
  sourceId: string | null;
  documentAmountScale: number | null;
  releasedRejectedCorrectionAt: Date | null;
  paymentDetails: PaymentDetailsSnapshot | null;
  // New props
  legalEntityId: string | null;
  paymentMethodId: string | null;
  issuerSnapshot: IssuerSnapshot | null;
  taxSnapshot: TaxSnapshot | null;
  paymentSnapshot: PaymentDetailsSnapshot | null;

  totals: InvoiceTotals;

  constructor(props: InvoiceProps) {
    this.id = props.id;
    this.tenantId = props.tenantId;
    this.customerPartyId = props.customerPartyId;
    this.currency = props.currency;
    this.notes = props.notes ?? null;
    this.terms = props.terms ?? null;
    this.number = props.number ?? null;
    this.status = props.status;
    this.invoiceDate = props.invoiceDate ?? null;
    this.servicePeriod = props.servicePeriod ?? null;
    this.dueDate = props.dueDate ?? null;
    this.lineItems = props.lineItems;
    this.payments = props.payments;
    this.credits = props.credits ?? [];
    this.issuedAt = props.issuedAt ?? null;
    this.sentAt = props.sentAt ?? null;
    this.billToName = props.billToName ?? null;
    this.billToEmail = props.billToEmail ?? null;
    this.billToVatId = props.billToVatId ?? null;
    this.billToAddressLine1 = props.billToAddressLine1 ?? null;
    this.billToAddressLine2 = props.billToAddressLine2 ?? null;
    this.billToCity = props.billToCity ?? null;
    this.billToPostalCode = props.billToPostalCode ?? null;
    this.billToCountry = props.billToCountry ?? null;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    this.revision = props.revision ?? 0;
    this.hiddenFromList = props.hiddenFromList ?? null;
    this.pdfStorageKey = props.pdfStorageKey ?? null;
    this.pdfGeneratedAt = props.pdfGeneratedAt ?? null;
    this.pdfSourceVersion = props.pdfSourceVersion ?? null;
    this.pdfStatus = props.pdfStatus ?? "NONE";
    this.pdfFailureReason = props.pdfFailureReason ?? null;
    this.sourceType = props.sourceType ?? null;
    this.sourceId = props.sourceId ?? null;
    this.documentAmountScale = props.documentAmountScale ?? null;
    this.releasedRejectedCorrectionAt = props.releasedRejectedCorrectionAt ?? null;
    this.paymentDetails = props.paymentDetails ?? null;
    this.legalEntityId = props.legalEntityId ?? null;
    this.paymentMethodId = props.paymentMethodId ?? null;
    this.issuerSnapshot = props.issuerSnapshot ?? null;
    this.taxSnapshot = props.taxSnapshot ?? null;
    this.paymentSnapshot = props.paymentSnapshot ?? null;
    this.totals = this.calculateTotals();
  }

  static createDraft(params: {
    id: string;
    tenantId: string;
    customerPartyId: string;
    currency: string;
    notes?: string;
    terms?: string;
    invoiceDate?: LocalDate | null;
    servicePeriod?: ServicePeriod | null;
    dueDate?: LocalDate | null;
    lineItems: InvoiceLine[];
    createdAt: Date;
    billToSnapshot?: BillToSnapshot | null;
    sourceType?: InvoiceSourceType | null;
    sourceId?: string | null;
    legalEntityId?: string | null;
    paymentMethodId?: string | null;
    issuerSnapshot?: IssuerSnapshot | null;
    taxSnapshot?: TaxSnapshot | null;
    paymentSnapshot?: PaymentDetailsSnapshot | null;
  }) {
    validateServicePeriod(params.servicePeriod);
    const aggregate = new InvoiceAggregate({
      ...params,
      status: "DRAFT",
      documentAmountScale: params.currency === "VND" ? 0 : null,
      invoiceDate: params.invoiceDate ?? null,
      dueDate: params.dueDate ?? null,
      number: null,
      payments: [],
      issuedAt: null,
      sentAt: null,
      updatedAt: params.createdAt,
      paymentDetails: params.paymentSnapshot ?? null,
    });
    if (params.billToSnapshot) {
      aggregate.setBillToSnapshot(params.billToSnapshot);
    }
    return aggregate;
  }

  updateHeader(
    patch: Partial<Pick<InvoiceProps, "customerPartyId" | "currency" | "notes" | "terms">>,
    now: Date
  ) {
    if (this.status !== "DRAFT") {
      throw new Error("Cannot update invoice header after finalize");
    }

    if (patch.customerPartyId !== undefined) {
      this.customerPartyId = patch.customerPartyId;
    }
    if (patch.currency !== undefined) {
      if (this.currency !== patch.currency) {
        this.documentAmountScale = patch.currency === "VND" ? 0 : null;
      }
      this.currency = patch.currency;
    }
    if (patch.notes !== undefined) {
      this.notes = patch.notes;
    }
    if (patch.terms !== undefined) {
      this.terms = patch.terms;
    }
    this.touch(now);
  }

  updateDates(
    dates: {
      invoiceDate?: LocalDate | null;
      servicePeriod?: ServicePeriod | null;
      dueDate?: LocalDate | null;
    },
    now: Date
  ) {
    if (this.status !== "DRAFT") {
      throw new Error("Cannot change invoice dates unless draft");
    }
    validateServicePeriod(dates.servicePeriod);
    if (dates.servicePeriod !== undefined) {
      this.servicePeriod = dates.servicePeriod;
    }
    if (dates.invoiceDate !== undefined) {
      this.invoiceDate = dates.invoiceDate;
    }
    if (dates.dueDate !== undefined) {
      this.dueDate = dates.dueDate;
    }
    this.touch(now);
  }

  updateSnapshots(
    props: {
      legalEntityId?: string | null;
      paymentMethodId?: string | null;
      issuerSnapshot?: IssuerSnapshot | null;
      taxSnapshot?: TaxSnapshot | null;
      paymentSnapshot?: PaymentDetailsSnapshot | null;
    },
    now: Date
  ) {
    if (this.status !== "DRAFT") {
      throw new Error("Cannot update snapshots on non-draft invoice");
    }
    if (props.legalEntityId !== undefined) {
      this.legalEntityId = props.legalEntityId;
    }
    if (props.paymentMethodId !== undefined) {
      this.paymentMethodId = props.paymentMethodId;
    }
    if (props.issuerSnapshot !== undefined) {
      this.issuerSnapshot = props.issuerSnapshot;
    }
    if (props.taxSnapshot !== undefined) {
      this.taxSnapshot = props.taxSnapshot;
    }
    if (props.paymentSnapshot !== undefined) {
      this.paymentSnapshot = props.paymentSnapshot;
      this.paymentDetails = props.paymentSnapshot;
    }
    this.recalculateTotals();
    this.touch(now);
  }

  replaceLineItems(lineItems: InvoiceLine[], now: Date) {
    if (this.status !== "DRAFT") {
      throw new Error("Cannot change line items unless draft");
    }
    this.lineItems = lineItems;
    this.recalculateTotals();
    this.touch(now);
  }

  finalize(
    number: string,
    issuedAt: Date,
    now: Date,
    billTo: BillToSnapshot,
    paymentDetails?: PaymentDetailsSnapshot
  ) {
    validateInvoiceDraft(this, billTo.name);

    this.setBillToSnapshot(billTo);
    if (paymentDetails) {
      this.paymentDetails = paymentDetails;
    }
    this.status = "ISSUED";
    this.number = number;
    this.issuedAt = issuedAt;
    this.touch(now);
  }

  markSent(sentAt: Date, now: Date) {
    if (this.status !== "ISSUED" && this.status !== "SENT" && this.status !== "PAID") {
      throw new Error("Only issued invoices can be sent");
    }
    if (this.status !== "PAID") {
      this.status = "SENT";
    }
    this.sentAt = sentAt;
    this.touch(now);
  }

  recordPayment(payment: InvoicePayment, now: Date) {
    if (this.status === "CANCELED") {
      throw new Error("Cannot record payment on canceled invoice");
    }
    if (this.status === "DRAFT") {
      throw new Error("Cannot record payment on draft invoice");
    }
    if (payment.amountCents > this.totals.dueCents) {
      throw new Error("The payment exceeds the invoice's outstanding balance");
    }
    this.payments.push(payment);
    this.recalculateTotals();
    if (this.totals.paidCents >= this.totals.totalCents) {
      this.status = "PAID";
    }
    this.touch(now);
  }

  recordCreditAdjustment(credit: InvoiceCreditAdjustment, now: Date) {
    if (this.status !== "ISSUED" && this.status !== "SENT") {
      throw new Error("Only an issued invoice can receive a credit adjustment");
    }
    if (credit.amountCents > this.totals.dueCents) {
      throw new Error("The credit adjustment exceeds the invoice's outstanding balance");
    }
    this.credits.push(credit);
    this.recalculateTotals();
    this.touch(now);
  }

  cancel(now: Date, hideFromList = false) {
    if (this.status === "CANCELED") {
      if (hideFromList && this.hiddenFromList !== true) {
        this.hiddenFromList = true;
        this.touch(now);
      }
      return;
    }
    if (this.credits.length > 0) {
      throw new Error("Cannot cancel an invoice with recorded credits");
    }
    if (this.status === "PAID" || this.payments.length > 0) {
      throw new Error("Cannot cancel an invoice with recorded payments");
    }
    this.status = "CANCELED";
    this.hiddenFromList = hideFromList;
    this.touch(now);
  }

  setBillToSnapshot(snapshot: BillToSnapshot) {
    this.billToName = snapshot.name;
    this.billToEmail = snapshot.email ?? null;
    this.billToVatId = snapshot.vatId ?? null;
    this.billToAddressLine1 = snapshot.address?.line1 ?? null;
    this.billToAddressLine2 = snapshot.address?.line2 ?? null;
    this.billToCity = snapshot.address?.city ?? null;
    this.billToPostalCode = snapshot.address?.postalCode ?? null;
    this.billToCountry = snapshot.address?.country ?? null;
  }

  private calculateTotals(): InvoiceTotals {
    const subtotal = this.lineItems.reduce(
      (sum, line) => sum + invoiceDocumentLineNetCents(this, line),
      0
    );
    const taxCents = this.taxSnapshot?.taxTotalAmountCents ?? 0;
    const discountCents = 0;
    const totalCents = subtotal + taxCents - discountCents;
    const paidCents = this.payments.reduce((sum, p) => sum + p.amountCents, 0);
    const creditedCents = this.credits.reduce((sum, credit) => sum + credit.amountCents, 0);
    const dueCents = Math.max(totalCents - paidCents - creditedCents, 0);
    return {
      subtotalCents: subtotal,
      taxCents,
      discountCents,
      totalCents,
      paidCents,
      creditedCents,
      dueCents,
    };
  }

  private recalculateTotals() {
    this.totals = this.calculateTotals();
  }

  markPdfGenerated(args: {
    storageKey: string;
    generatedAt: Date;
    sourceVersion: string;
    now: Date;
  }) {
    this.pdfStorageKey = args.storageKey;
    this.pdfGeneratedAt = args.generatedAt;
    this.pdfSourceVersion = args.sourceVersion;
    this.pdfStatus = "READY";
    this.pdfFailureReason = null;
    this.touch(args.now);
  }

  markPdfGenerating(sourceVersion: string, now: Date) {
    this.pdfSourceVersion = sourceVersion;
    this.pdfStatus = "GENERATING";
    this.pdfFailureReason = null;
    this.touch(now);
  }

  markPdfFailed(reason: string, now: Date) {
    this.pdfStatus = "FAILED";
    this.pdfFailureReason = reason;
    this.touch(now);
  }

  isPdfStale(): boolean {
    if (!this.pdfStorageKey || !this.pdfSourceVersion) {
      return true;
    }
    return this.pdfSourceVersion !== this.updatedAt.toISOString();
  }

  isPdfReady(): boolean {
    return this.pdfStatus === "READY" && !this.isPdfStale();
  }

  private touch(now: Date) {
    this.updatedAt = now;
  }
}
