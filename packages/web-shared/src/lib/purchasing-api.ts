import type {
  CreatePurchaseOrderInput,
  ConfirmVendorBillPurposeInput,
  SupplierBillPurposeDefaultInput,
  SupplierCreditCommand,
  VendorBillTopUpView,
  PurchaseOrderSchedule,
  SavePurchaseOrderScheduleInput,
  ChangePurchaseOrderScheduleInput,
  CreatePurchaseOrderOutput,
  PurchaseOrderDto,
  UpdatePurchaseOrderInput,
  UpdatePurchaseOrderOutput,
  ApprovePurchaseOrderOutput,
  SendPurchaseOrderOutput,
  ReceivePurchaseOrderOutput,
  ClosePurchaseOrderOutput,
  CancelPurchaseOrderOutput,
  ListPurchaseOrdersInput,
  ListPurchaseOrdersOutput,
  CreateVendorBillInput,
  CreateVendorBillOutput,
  VendorBillDto,
  GetVendorBillVatReviewOutput,
  RecordVendorBillVatReviewInput,
  VendorBillVatReview,
  VendorBillMoneyBasis,
  InvoiceEmailSettings,
  SupplierInvoiceRequestStatus,
  SendSupplierInvoiceRequestInput,
  VendorBillOriginal,
  VendorBillExportBatch,
  VendorBillSuggestions,
  VendorBillComparisons,
  VendorBillComparisonDraft,
  VendorBillReview,
  VendorBillReviewCommand,
  ExternalBillScheduleCommand,
  UpdateVendorBillInput,
  UpdateVendorBillOutput,
  ApproveVendorBillOutput,
  PostVendorBillOutput,
  VoidVendorBillOutput,
  ReverseBillPaymentInput,
  ReverseBillPaymentOutput,
  ListVendorBillsInput,
  ListVendorBillsOutput,
  RecordBillPaymentInput,
  RecordBillPaymentOutput,
  ListBillPaymentsOutput,
  PurchasingSettingsDto,
  GetPurchasingSettingsOutput,
  UpdatePurchasingSettingsInput,
  UpdatePurchasingSettingsOutput,
  ListAccountMappingsOutput,
  UpsertAccountMappingInput,
  UpsertAccountMappingOutput,
  ListSuppliersInput,
  ListSuppliersOutput,
} from "@corely/contracts";
import { apiClient } from "./api-client";
import { VendorBillReviewSchema } from "@corely/contracts";

export class PurchasingApi {
  getSupplierTopUp(
    workspaceId: string,
    billId: string,
    signal?: AbortSignal
  ): Promise<VendorBillTopUpView> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(billId)}/top-up`,
      {},
      { workspaceId, signal }
    );
  }

  confirmSupplierTopUpPurpose(
    workspaceId: string,
    billId: string,
    input: ConfirmVendorBillPurposeInput
  ): Promise<VendorBillTopUpView> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(billId)}/purpose`,
      { method: "PUT", body: JSON.stringify(input) },
      { workspaceId }
    );
  }

  recordSupplierCredit(
    workspaceId: string,
    billId: string,
    input: SupplierCreditCommand
  ): Promise<VendorBillTopUpView> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(billId)}/supplier-credits`,
      { method: "POST", body: JSON.stringify(input) },
      { workspaceId }
    );
  }

  listOrderSchedules(workspaceId: string): Promise<{ schedules: PurchaseOrderSchedule[] }> {
    return apiClient.request(
      "/purchasing/purchase-order-schedules",
      {},
      {
        workspaceId,
      }
    );
  }

  previewOrderScheduleRecipient(
    workspaceId: string,
    supplierId: string
  ): Promise<{ recipient: string | null }> {
    return apiClient.request(
      `/purchasing/purchase-order-schedules/recipient?supplierId=${encodeURIComponent(supplierId)}`,
      {},
      {
        workspaceId,
      }
    );
  }

  saveOrderSchedule(
    workspaceId: string,
    scheduleId: string | undefined,
    input: SavePurchaseOrderScheduleInput
  ): Promise<PurchaseOrderSchedule> {
    const headers = { "X-Workspace-Id": workspaceId };
    if (scheduleId) {
      return apiClient.request(
        `/purchasing/purchase-order-schedules/${encodeURIComponent(scheduleId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
        {
          workspaceId,
        }
      );
    }
    return apiClient.post("/purchasing/purchase-order-schedules", input, {
      headers,
      workspaceScope: "none",
    });
  }

  changeOrderSchedule(
    workspaceId: string,
    scheduleId: string,
    input: ChangePurchaseOrderScheduleInput
  ): Promise<PurchaseOrderSchedule> {
    return apiClient.request(
      `/purchasing/purchase-order-schedules/${encodeURIComponent(scheduleId)}/actions`,
      { method: "POST", body: JSON.stringify(input) },
      { workspaceId }
    );
  }

  setSupplierBillPurposeDefault(
    workspaceId: string,
    supplierId: string,
    input: SupplierBillPurposeDefaultInput
  ): Promise<{ version: number; purpose: SupplierBillPurposeDefaultInput["purpose"] }> {
    return apiClient.request(
      `/purchasing/suppliers/${encodeURIComponent(supplierId)}/bill-purpose`,
      { method: "PUT", body: JSON.stringify(input) },
      { workspaceId }
    );
  }

  getVietnameseVatReview(billId: string): Promise<GetVendorBillVatReviewOutput> {
    return apiClient.get(
      `/purchasing/vendor-bills/${encodeURIComponent(billId)}/vietnam-vat-review`
    );
  }

  recordVietnameseVatReview(
    billId: string,
    input: RecordVendorBillVatReviewInput
  ): Promise<VendorBillVatReview> {
    return apiClient.post(
      `/purchasing/vendor-bills/${encodeURIComponent(billId)}/vietnam-vat-review`,
      input
    );
  }

  getSupplierInvoiceRequest(
    orderId: string,
    workspaceId: string,
    signal?: AbortSignal
  ): Promise<SupplierInvoiceRequestStatus> {
    return apiClient.request(
      `/purchasing/purchase-orders/${encodeURIComponent(orderId)}/invoice-request`,
      { headers: { "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal }
    );
  }

  sendSupplierInvoiceRequest(
    orderId: string,
    workspaceId: string,
    input: SendSupplierInvoiceRequestInput
  ): Promise<SupplierInvoiceRequestStatus> {
    return apiClient.post(
      `/purchasing/purchase-orders/${encodeURIComponent(orderId)}/invoice-request/send`,
      input,
      { headers: { "X-Workspace-Id": workspaceId }, workspaceScope: "none" }
    );
  }

  getInvoiceEmailSettings(): Promise<InvoiceEmailSettings> {
    return apiClient.get("/purchasing/invoice-email/settings");
  }

  setInvoiceEmailEnabled(enabled: boolean): Promise<InvoiceEmailSettings> {
    return apiClient.patch("/purchasing/invoice-email/settings", { enabled });
  }

  getVendorBillOriginal(billId: string): Promise<VendorBillOriginal> {
    return apiClient.get(`/purchasing/invoice-email/bills/${encodeURIComponent(billId)}/original`);
  }

  async importVendorBill(file: File, workspaceId: string): Promise<VendorBillDto> {
    const body = new FormData();
    body.append("file", file);
    const result = await apiClient.request<CreateVendorBillOutput>(
      "/purchasing/vendor-bills/import",
      { method: "POST", body },
      { workspaceId }
    );
    return result.vendorBill;
  }

  async getVendorBillReview(id: string, workspaceId: string): Promise<VendorBillReview> {
    const raw = await apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(id)}/review`,
      { method: "GET" },
      { workspaceId }
    );
    return VendorBillReviewSchema.parse(raw);
  }

  getVendorBillReviewRoute(workspaceId: string): Promise<{ policyId: string | null }> {
    return apiClient.request(
      "/purchasing/vendor-bill-review-route",
      { method: "GET" },
      { workspaceId }
    );
  }

  setVendorBillReviewRoute(
    workspaceId: string,
    policyId: string | null
  ): Promise<{ policyId: string | null }> {
    return apiClient.request(
      "/purchasing/vendor-bill-review-route",
      { method: "PATCH", body: JSON.stringify({ policyId }) },
      { workspaceId }
    );
  }

  sendVendorBillReview(
    id: string,
    workspaceId: string,
    input: VendorBillReviewCommand,
    key: string
  ): Promise<VendorBillReview> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(id)}/review`,
      { method: "POST", body: JSON.stringify(input) },
      { workspaceId, idempotencyKey: key }
    );
  }

  recordVendorBillExternalSchedule(
    id: string,
    workspaceId: string,
    input: ExternalBillScheduleCommand,
    key: string
  ): Promise<VendorBillReview> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(id)}/external-schedule`,
      { method: "POST", body: JSON.stringify(input) },
      { workspaceId, idempotencyKey: key }
    );
  }

  recentVendorBillExports(workspaceId: string): Promise<{ items: VendorBillExportBatch[] }> {
    return apiClient.request("/purchasing/vendor-bill-exports", { method: "GET" }, { workspaceId });
  }

  prepareVendorBillExport(
    workspaceId: string,
    billIds: string[],
    key: string
  ): Promise<VendorBillExportBatch> {
    return apiClient.request(
      "/purchasing/vendor-bill-exports",
      { method: "POST", body: JSON.stringify({ billIds }) },
      { workspaceId, idempotencyKey: key }
    );
  }

  async downloadVendorBillExport(workspaceId: string, id: string): Promise<Blob> {
    const response = await apiClient.request<Response>(
      `/purchasing/vendor-bill-exports/${encodeURIComponent(id)}/archive`,
      { method: "POST" },
      { workspaceId, parseJson: false }
    );
    return response.blob();
  }

  extractVendorBillSuggestions(id: string, workspaceId: string): Promise<VendorBillSuggestions> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(id)}/suggestions`,
      { method: "POST" },
      { workspaceId }
    );
  }

  compareVendorBill(
    id: string,
    workspaceId: string,
    billNumber?: string
  ): Promise<VendorBillComparisons> {
    const query = billNumber ? `?${new URLSearchParams({ billNumber })}` : "";
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(id)}/comparisons${query}`,
      { method: "GET" },
      { workspaceId }
    );
  }

  compareVendorBillDraft(
    id: string,
    workspaceId: string,
    draft: VendorBillComparisonDraft
  ): Promise<VendorBillComparisons> {
    return apiClient.request(
      `/purchasing/vendor-bills/${encodeURIComponent(id)}/comparisons`,
      { method: "POST", body: JSON.stringify(draft) },
      { workspaceId }
    );
  }

  getVendorBillMoneyBasis(): Promise<VendorBillMoneyBasis> {
    return apiClient.get("/purchasing/vendor-bill-money-basis");
  }

  async listSuppliers(params?: ListSuppliersInput): Promise<ListSuppliersOutput> {
    const queryParams = new URLSearchParams();
    if (params?.search) {
      queryParams.append("search", params.search);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString ? `/purchasing/suppliers?${queryString}` : "/purchasing/suppliers";
    return apiClient.get<ListSuppliersOutput>(endpoint, {
      correlationId: apiClient.generateCorrelationId(),
    });
  }

  async createPurchaseOrder(
    input: CreatePurchaseOrderInput,
    idempotencyKey?: string
  ): Promise<PurchaseOrderDto> {
    const result = await apiClient.post<CreatePurchaseOrderOutput>(
      "/purchasing/purchase-orders",
      input,
      {
        idempotencyKey: idempotencyKey || apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async updatePurchaseOrder(
    purchaseOrderId: string,
    patch: Partial<UpdatePurchaseOrderInput>
  ): Promise<PurchaseOrderDto> {
    const result = await apiClient.patch<UpdatePurchaseOrderOutput>(
      `/purchasing/purchase-orders/${purchaseOrderId}`,
      patch,
      {
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async approvePurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDto> {
    const result = await apiClient.post<ApprovePurchaseOrderOutput>(
      `/purchasing/purchase-orders/${purchaseOrderId}/approve`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async sendPurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDto> {
    const result = await apiClient.post<SendPurchaseOrderOutput>(
      `/purchasing/purchase-orders/${purchaseOrderId}/send`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async receivePurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDto> {
    const result = await apiClient.post<ReceivePurchaseOrderOutput>(
      `/purchasing/purchase-orders/${purchaseOrderId}/receive`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async closePurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDto> {
    const result = await apiClient.post<ClosePurchaseOrderOutput>(
      `/purchasing/purchase-orders/${purchaseOrderId}/close`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async cancelPurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDto> {
    const result = await apiClient.post<CancelPurchaseOrderOutput>(
      `/purchasing/purchase-orders/${purchaseOrderId}/cancel`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async getPurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderDto> {
    const result = await apiClient.get<{ purchaseOrder: PurchaseOrderDto }>(
      `/purchasing/purchase-orders/${purchaseOrderId}`,
      {
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.purchaseOrder;
  }

  async listPurchaseOrders(params?: ListPurchaseOrdersInput): Promise<ListPurchaseOrdersOutput> {
    const queryParams = new URLSearchParams();
    if (params?.status) {
      queryParams.append("status", params.status);
    }
    if (params?.supplierPartyId) {
      queryParams.append("supplierPartyId", params.supplierPartyId);
    }
    if (params?.fromDate) {
      queryParams.append("fromDate", params.fromDate);
    }
    if (params?.toDate) {
      queryParams.append("toDate", params.toDate);
    }
    if (params?.search) {
      queryParams.append("search", params.search);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString
      ? `/purchasing/purchase-orders?${queryString}`
      : "/purchasing/purchase-orders";
    return apiClient.get<ListPurchaseOrdersOutput>(endpoint, {
      correlationId: apiClient.generateCorrelationId(),
    });
  }

  async createVendorBill(
    input: CreateVendorBillInput,
    idempotencyKey?: string
  ): Promise<VendorBillDto> {
    const result = await apiClient.post<CreateVendorBillOutput>("/purchasing/vendor-bills", input, {
      idempotencyKey: idempotencyKey || apiClient.generateIdempotencyKey(),
      correlationId: apiClient.generateCorrelationId(),
    });
    return result.vendorBill;
  }

  async updateVendorBill(
    vendorBillId: string,
    patch: Partial<UpdateVendorBillInput>
  ): Promise<VendorBillDto> {
    const result = await apiClient.patch<UpdateVendorBillOutput>(
      `/purchasing/vendor-bills/${vendorBillId}`,
      patch,
      {
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  async approveVendorBill(vendorBillId: string): Promise<VendorBillDto> {
    const result = await apiClient.post<ApproveVendorBillOutput>(
      `/purchasing/vendor-bills/${vendorBillId}/approve`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  async postVendorBill(vendorBillId: string): Promise<VendorBillDto> {
    const result = await apiClient.post<PostVendorBillOutput>(
      `/purchasing/vendor-bills/${vendorBillId}/post`,
      {},
      {
        idempotencyKey: apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  /**
   * Voids a draft or approved bill. For a posted bill on a statutory ledger, pass a correction
   * `reason` (and optionally `reversalDate`): the bill journal is reversed and the bill voided.
   */
  async voidVendorBill(
    vendorBillId: string,
    correction?: { reason: string; reversalDate?: string; idempotencyKey?: string }
  ): Promise<VendorBillDto> {
    const result = await apiClient.post<VoidVendorBillOutput>(
      `/purchasing/vendor-bills/${vendorBillId}/void`,
      correction ? { reason: correction.reason, reversalDate: correction.reversalDate } : {},
      {
        idempotencyKey: correction?.idempotencyKey || apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  async getVendorBill(vendorBillId: string): Promise<VendorBillDto> {
    const result = await apiClient.get<{ vendorBill: VendorBillDto }>(
      `/purchasing/vendor-bills/${vendorBillId}`,
      {
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  async listVendorBills(params?: ListVendorBillsInput): Promise<ListVendorBillsOutput> {
    const queryParams = new URLSearchParams();
    if (params?.payable) {
      queryParams.set("payable", params.payable);
    }
    if (params?.asOf) {
      queryParams.set("asOf", params.asOf);
    }
    if (params?.status) {
      queryParams.append("status", params.status);
    }
    if (params?.supplierPartyId) {
      queryParams.append("supplierPartyId", params.supplierPartyId);
    }
    if (params?.fromDate) {
      queryParams.append("fromDate", params.fromDate);
    }
    if (params?.toDate) {
      queryParams.append("toDate", params.toDate);
    }
    if (params?.dueFromDate) {
      queryParams.append("dueFromDate", params.dueFromDate);
    }
    if (params?.dueToDate) {
      queryParams.append("dueToDate", params.dueToDate);
    }
    if (params?.search) {
      queryParams.append("search", params.search);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString
      ? `/purchasing/vendor-bills?${queryString}`
      : "/purchasing/vendor-bills";
    return apiClient.get<ListVendorBillsOutput>(endpoint, {
      correlationId: apiClient.generateCorrelationId(),
    });
  }

  async recordBillPayment(input: RecordBillPaymentInput): Promise<VendorBillDto> {
    const result = await apiClient.post<RecordBillPaymentOutput>(
      `/purchasing/vendor-bills/${input.vendorBillId}/payments`,
      input,
      {
        idempotencyKey: input.idempotencyKey || apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  /** Reverses a recorded payment on a statutory ledger and makes its amount due again. */
  async reverseBillPayment(input: ReverseBillPaymentInput): Promise<VendorBillDto> {
    const { vendorBillId, paymentId, idempotencyKey, ...body } = input;
    const result = await apiClient.post<ReverseBillPaymentOutput>(
      `/purchasing/vendor-bills/${vendorBillId}/payments/${paymentId}/reverse`,
      body,
      {
        idempotencyKey: idempotencyKey || apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.vendorBill;
  }

  async listBillPayments(vendorBillId: string): Promise<ListBillPaymentsOutput> {
    return apiClient.get<ListBillPaymentsOutput>(
      `/purchasing/vendor-bills/${vendorBillId}/payments`,
      {
        correlationId: apiClient.generateCorrelationId(),
      }
    );
  }

  async getSettings(): Promise<PurchasingSettingsDto> {
    const result = await apiClient.get<GetPurchasingSettingsOutput>("/purchasing/settings", {
      correlationId: apiClient.generateCorrelationId(),
    });
    return result.settings;
  }

  async updateSettings(
    input: UpdatePurchasingSettingsInput,
    idempotencyKey?: string
  ): Promise<PurchasingSettingsDto> {
    const result = await apiClient.patch<UpdatePurchasingSettingsOutput>(
      "/purchasing/settings",
      input,
      {
        idempotencyKey: idempotencyKey || apiClient.generateIdempotencyKey(),
        correlationId: apiClient.generateCorrelationId(),
      }
    );
    return result.settings;
  }

  async listAccountMappings(supplierPartyId?: string): Promise<ListAccountMappingsOutput> {
    const queryParams = new URLSearchParams();
    if (supplierPartyId) {
      queryParams.append("supplierPartyId", supplierPartyId);
    }
    const queryString = queryParams.toString();
    const endpoint = queryString
      ? `/purchasing/account-mappings?${queryString}`
      : "/purchasing/account-mappings";
    return apiClient.get<ListAccountMappingsOutput>(endpoint, {
      correlationId: apiClient.generateCorrelationId(),
    });
  }

  async upsertAccountMapping(
    input: UpsertAccountMappingInput,
    idempotencyKey?: string
  ): Promise<UpsertAccountMappingOutput> {
    return apiClient.post<UpsertAccountMappingOutput>("/purchasing/account-mappings", input, {
      idempotencyKey: idempotencyKey || apiClient.generateIdempotencyKey(),
      correlationId: apiClient.generateCorrelationId(),
    });
  }
}

export const purchasingApi = new PurchasingApi();
