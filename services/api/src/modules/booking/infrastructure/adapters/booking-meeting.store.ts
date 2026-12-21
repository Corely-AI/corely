import { Inject, Injectable } from "@nestjs/common";
import { AppointmentMeetingSchema } from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  BookingMeetingRecord,
  BookingMeetingScope,
  BookingMeetingStorePort,
} from "../../application/ports/booking-meeting-store.port";

const meetingRecordSchema = z.object({
  hostUserId: z.string().optional(),
  link: AppointmentMeetingSchema.extend({ version: z.string() }).optional(),
  google: z
    .object({
      userId: z.string(),
      accountId: z.string(),
      eventId: z.string(),
      pending: z.boolean(),
      startAt: z.string().optional(),
      endAt: z.string().optional(),
    })
    .optional(),
});

@Injectable()
export class BookingMeetingStore implements BookingMeetingStorePort {
  constructor(@Inject(EXT_KV_PORT) private readonly store: ExtKvPort) {}

  async get(scope: BookingMeetingScope, tx?: TransactionContext): Promise<BookingMeetingRecord> {
    const entry = await this.store.get(this.key(scope), tx);
    return entry ? (meetingRecordSchema.parse(entry.value) as BookingMeetingRecord) : {};
  }

  async set(scope: BookingMeetingScope, value: BookingMeetingRecord, tx: TransactionContext) {
    await this.store.set({ ...this.key(scope), value }, tx);
  }

  private key({ tenantId, workspaceId, bookingId }: BookingMeetingScope) {
    return {
      tenantId,
      moduleId: "booking",
      scope: `workspace:${workspaceId}:meetings`,
      key: bookingId,
    };
  }
}
