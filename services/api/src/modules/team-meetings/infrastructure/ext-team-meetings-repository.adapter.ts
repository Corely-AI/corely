import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import type { Prisma } from "@prisma/client";
import { TeamMeetingSchema, type TeamMeeting } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  TeamMeetingOverview,
  TeamMeetingsReplay,
  TeamMeetingsRepositoryPort,
  TeamMeetingsScope,
} from "../application/ports/team-meetings-repository.port";

export const TEAM_MEETINGS_MODULE_ID = "team-meetings";
type TeamMeetingsKind = "meetings" | "replays";

const overviewSchema = TeamMeetingSchema.omit({ agenda: true, decisions: true, actions: true })
  .extend({
    agendaItemCount: z.number().int(),
    openAgendaItemCount: z.number().int(),
    decisionCount: z.number().int(),
    actionCount: z.number().int(),
  })
  .strict();
const replaySchema = z
  .object({
    fingerprint: z.string(),
    reference: z.object({ kind: z.literal("meeting"), id: z.string() }).strict(),
  })
  .strict();

const scopeOf = (scope: TeamMeetingsScope, kind: TeamMeetingsKind) =>
  `workspace:${scope.workspaceId}:${kind}`;
const keyFor = (scope: TeamMeetingsScope, kind: TeamMeetingsKind, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: TEAM_MEETINGS_MODULE_ID,
  scope: scopeOf(scope, kind),
  key,
});

/** ext.kv persistence (moduleId `team-meetings`); no meeting tables or migrations. */
@Injectable()
export class ExtTeamMeetingsRepositoryAdapter implements TeamMeetingsRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(
    scope: TeamMeetingsScope,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T> {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        // Serialize every meeting writer of this workspace (versions, limits, replays).
        await getPrismaClient(this.prisma, tx)
          .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([TEAM_MEETINGS_MODULE_ID, scope.tenantId, scope.workspaceId])}, 0))::text`;
        return work(tx);
      },
      { timeout: 15000 }
    );
  }

  private where(scope: TeamMeetingsScope, kind: TeamMeetingsKind) {
    return {
      tenantId: scope.tenantId,
      moduleId: TEAM_MEETINGS_MODULE_ID,
      scope: scopeOf(scope, kind),
    };
  }

  async listOverviews(scope: TeamMeetingsScope): Promise<TeamMeetingOverview[]> {
    const { tenantId, moduleId, scope: kvScope } = this.where(scope, "meetings");
    // The database counts the contents, so a list never transfers every meeting's notes and
    // decisions. Records written before decisions existed have none of those fields.
    const rows = await this.prisma.$queryRaw<Array<{ value: Prisma.JsonObject }>>`
      SELECT (meeting.value - 'agenda' - 'decisions' - 'actions') || jsonb_build_object(
        'agendaItemCount', jsonb_array_length(meeting.value->'agenda'),
        'openAgendaItemCount', (
          SELECT count(*) FROM jsonb_array_elements(meeting.value->'agenda') item
          WHERE item->'done' = 'false'::jsonb
        ),
        'decisionCount', jsonb_array_length(COALESCE(meeting.value->'decisions', '[]'::jsonb)),
        'actionCount', jsonb_array_length(COALESCE(meeting.value->'actions', '[]'::jsonb))
      ) AS value
      FROM ext."ExtKv" meeting
      WHERE meeting."tenantId" = ${tenantId} AND meeting."moduleId" = ${moduleId}
        AND meeting.scope = ${kvScope}`;
    return rows.map((row) => overviewSchema.parse(row.value) as TeamMeetingOverview);
  }

  countMeetings(scope: TeamMeetingsScope, tx?: TransactionContext): Promise<number> {
    return getPrismaClient(this.prisma, tx).extKv.count({ where: this.where(scope, "meetings") });
  }

  async getMeeting(scope: TeamMeetingsScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "meetings", id), tx);
    return row ? TeamMeetingSchema.parse(row.value) : null;
  }

  async saveMeeting(scope: TeamMeetingsScope, meeting: TeamMeeting, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "meetings", meeting.id), value: TeamMeetingSchema.parse(meeting) },
      tx
    );
  }

  async deleteMeeting(scope: TeamMeetingsScope, id: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.deleteMany({
      where: { ...this.where(scope, "meetings"), key: id },
    });
  }

  async getReplay(scope: TeamMeetingsScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "replays", key), tx);
    return row ? (replaySchema.parse(row.value) as TeamMeetingsReplay) : null;
  }

  async saveReplay(
    scope: TeamMeetingsScope,
    key: string,
    replay: TeamMeetingsReplay,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, "replays", key), value: replay }, tx);
  }
}
