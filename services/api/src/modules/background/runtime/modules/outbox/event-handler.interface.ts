export interface OutboxEvent {
  id: string;
  tenantId: string;
  eventType: string;
  payload: unknown;
  correlationId?: string | null;
  createdAt?: Date;
}

export interface EventHandler {
  readonly eventType: string;
  readonly recoverUnhandled?: boolean;
  handle(event: OutboxEvent): Promise<void>;
}
