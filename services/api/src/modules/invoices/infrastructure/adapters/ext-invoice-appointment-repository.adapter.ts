import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  InvoiceAppointmentClaim,
  InvoiceAppointmentReplay,
  InvoiceAppointmentRepositoryPort,
  InvoiceAppointmentScope,
} from "../../application/ports/invoice-appointment.port";

const claimSchema = z.object({ invoiceId: z.string(), version: z.string() });
const replaySchema = z.object({ invoiceId: z.string(), fingerprint: z.string() });

function claimKey(scope: InvoiceAppointmentScope, appointmentId: string) {
  return {
    tenantId: scope.tenantId,
    moduleId: "invoices",
    scope: JSON.stringify(["appointment-billing", scope.workspaceId]),
    key: appointmentId,
  };
}

function replayKey(scope: InvoiceAppointmentScope, id: string, userId: string, key: string) {
  return {
    ...claimKey(scope, id),
    scope: JSON.stringify(["appointment-billing", scope.workspaceId, id, userId, "commands"]),
    key,
  };
}

@Injectable()
export class ExtInvoiceAppointmentRepository implements InvoiceAppointmentRepositoryPort {
  constructor(private readonly kv: PrismaExtKvAdapter) {}

  reserveSuggestion(scope: InvoiceAppointmentScope, userId: string) {
    return this.kv.claimFixedWindow(
      {
        tenantId: scope.tenantId,
        moduleId: "invoices",
        scope: JSON.stringify(["appointment-billing-suggestions", scope.workspaceId]),
        key: userId,
      },
      20,
      10 * 60_000
    );
  }

  async claim(scope: InvoiceAppointmentScope, id: string, tx?: TransactionContext) {
    const record = await this.kv.get(claimKey(scope, id), tx);
    return record ? (claimSchema.parse(record.value) as InvoiceAppointmentClaim) : null;
  }

  async claimDraft(
    scope: InvoiceAppointmentScope,
    id: string,
    value: InvoiceAppointmentClaim,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...claimKey(scope, id), value }, tx);
  }

  async replay(
    scope: InvoiceAppointmentScope,
    id: string,
    userId: string,
    key: string,
    tx: TransactionContext
  ) {
    const record = await this.kv.get(replayKey(scope, id, userId, key), tx);
    return record ? (replaySchema.parse(record.value) as InvoiceAppointmentReplay) : null;
  }

  async saveReplay(
    scope: InvoiceAppointmentScope,
    id: string,
    userId: string,
    key: string,
    value: InvoiceAppointmentReplay,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...replayKey(scope, id, userId, key), value }, tx);
  }
}
