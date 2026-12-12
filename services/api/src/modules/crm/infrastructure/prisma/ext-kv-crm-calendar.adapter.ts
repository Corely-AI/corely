import { Inject, Injectable } from "@nestjs/common";
import { PrismaService, EXT_KV_PORT, type ExtKvPort, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { CrmMeetingSchema, type CrmMeeting } from "@corely/contracts";
import type { CalendarOwner, CrmCalendarPort } from "../../application/ports/crm-calendar.port";
@Injectable()
export class ExtKvCrmCalendarAdapter implements CrmCalendarPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort
  ) {}
  private scope(owner: CalendarOwner) {
    return {
      tenantId: owner.tenantId,
      moduleId: "crm",
      scope: JSON.stringify(["calendar:v1", owner.workspaceId, owner.userId]),
    };
  }
  private parse(owner: CalendarOwner, id: string, value: unknown) {
    const meeting = CrmMeetingSchema.parse(value);
    if (
      meeting.id !== id ||
      meeting.workspaceId !== owner.workspaceId ||
      meeting.ownerUserId !== owner.userId
    ) {
      throw new Error("Invalid meeting ownership");
    }
    return meeting;
  }
  async lock(owner: CalendarOwner, id: string, tx: TransactionContext) {
    const key = JSON.stringify([this.scope(owner), id]);
    await getPrismaClient(this.prisma, tx)
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  async get(owner: CalendarOwner, id: string, tx?: TransactionContext) {
    const row = await this.kv.get({ ...this.scope(owner), key: id }, tx);
    return row ? this.parse(owner, id, row.value) : null;
  }
  async save(owner: CalendarOwner, meeting: CrmMeeting, tx: TransactionContext) {
    await this.kv.set(
      { ...this.scope(owner), key: meeting.id, value: this.parse(owner, meeting.id, meeting) },
      tx
    );
  }
  async list(owner: CalendarOwner, from: string, to: string) {
    const rows = await this.prisma.extKv.findMany({
      where: {
        ...this.scope(owner),
        AND: [{ value: { path: ["startsAt"], lt: to } }, { value: { path: ["endsAt"], gt: from } }],
      },
      orderBy: { key: "asc" },
      take: 201,
    });
    return rows.map((row) => this.parse(owner, row.key, row.value));
  }
}
