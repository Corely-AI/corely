import {
  type InvoiceEmailDeliveryRepoPort,
  type InvoiceEmailDelivery,
  type InvoiceEmailDeliveryStatus,
} from "@corely/kernel";

export class FakeInvoiceEmailDeliveryRepository implements InvoiceEmailDeliveryRepoPort {
  deliveries: InvoiceEmailDelivery[] = [];

  async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string
  ): Promise<InvoiceEmailDelivery | null> {
    return (
      this.deliveries.find((d) => d.tenantId === tenantId && d.idempotencyKey === idempotencyKey) ??
      null
    );
  }

  async findByReminderDate(tenantId: string, invoiceId: string, reminderDate: string) {
    return (
      this.deliveries.find(
        (delivery) =>
          delivery.tenantId === tenantId &&
          delivery.invoiceId === invoiceId &&
          delivery.reminderDate === reminderDate
      ) ?? null
    );
  }

  async createIfAbsent(delivery: Omit<InvoiceEmailDelivery, "createdAt" | "updatedAt">) {
    if (
      this.deliveries.some(
        (existing) =>
          existing.id === delivery.id ||
          (existing.tenantId === delivery.tenantId &&
            (existing.idempotencyKey === delivery.idempotencyKey ||
              (delivery.reminderDate &&
                existing.invoiceId === delivery.invoiceId &&
                existing.reminderDate === delivery.reminderDate)))
      )
    ) {
      return false;
    }
    await this.create(delivery);
    return true;
  }

  async findById(tenantId: string, deliveryId: string): Promise<InvoiceEmailDelivery | null> {
    return this.deliveries.find((d) => d.id === deliveryId && d.tenantId === tenantId) ?? null;
  }

  async findByProviderMessageId(providerMessageId: string): Promise<InvoiceEmailDelivery | null> {
    return this.deliveries.find((d) => d.providerMessageId === providerMessageId) ?? null;
  }

  async hasUnlinkedResendDelivery(deliveryId: string, to: string): Promise<boolean> {
    return this.deliveries.some(
      (delivery) =>
        delivery.id === deliveryId &&
        delivery.to.toLowerCase() === to.toLowerCase() &&
        delivery.provider === "resend" &&
        !delivery.providerMessageId &&
        (delivery.status === "QUEUED" || delivery.status === "FAILED")
    );
  }

  async create(
    delivery: Omit<InvoiceEmailDelivery, "createdAt" | "updatedAt">
  ): Promise<InvoiceEmailDelivery> {
    const newDelivery: InvoiceEmailDelivery = {
      ...delivery,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.deliveries.push(newDelivery);
    return newDelivery;
  }

  async updateStatus(
    tenantId: string,
    deliveryId: string,
    status: InvoiceEmailDeliveryStatus,
    opts?: { providerMessageId?: string | null; lastError?: string | null }
  ): Promise<void> {
    const delivery = this.deliveries.find((d) => d.id === deliveryId && d.tenantId === tenantId);
    if (delivery) {
      delivery.status = status;
      if (opts?.providerMessageId !== undefined) {
        delivery.providerMessageId = opts.providerMessageId;
      }
      if (opts?.lastError !== undefined) {
        delivery.lastError = opts.lastError;
      }
      delivery.updatedAt = new Date();
    }
  }

  async updateStatusByProviderMessageId(
    providerMessageId: string,
    status: InvoiceEmailDeliveryStatus,
    opts?: { lastError?: string | null; to?: string }
  ): Promise<void> {
    const delivery = this.deliveries.find(
      (d) =>
        d.providerMessageId === providerMessageId &&
        (!opts?.to || d.to.toLowerCase() === opts.to.toLowerCase()) &&
        (d.status === "SENT" ||
          d.status === "DELAYED" ||
          (d.status === "DELIVERED" && status === "BOUNCED"))
    );
    if (delivery) {
      delivery.status = status;
      if (opts?.lastError !== undefined) {
        delivery.lastError = opts.lastError;
      }
      delivery.updatedAt = new Date();
    }
  }
}
