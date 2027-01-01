import { Inject, Injectable, Logger } from "@nestjs/common";
import { EnvService } from "@corely/config";
import type { CoachingHistoryAnswer, CoachingHistorySource } from "@corely/contracts";
import { EXT_KV_PORT, PrismaExtKvAdapter, type ExtKvPort } from "@corely/data";
import { AUDIT_PORT, CLOCK_PORT_TOKEN, type AuditPort, type ClockPort } from "@corely/kernel";
import { PromptRegistry } from "@corely/prompts";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import { AI_TEXT_PORT, type AiTextPort } from "../../../shared/ai/ai-text.port";
import { buildPromptContext } from "../../../shared/prompts/prompt-context";
import {
  CoachingBookingHolds,
  GetPaidCoachingServiceUseCase,
  OpenBukTimezone,
} from "../../booking/public";
import { TenantEntitlementService } from "../../platform/public";
import type { ReadableAnswer } from "../domain/readable-answers";
import type { ClientDocumentScope } from "../infrastructure/persist/client-document-grant.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { ClientDocumentBundle } from "./client-document-bundle";
import { coachingSessionStorage } from "./coaching-session-private-storage";
import { programmeAppointments, coachingSessionHoldId } from "./coaching-session-times";

const questionsPerHour = 20;
const hourMs = 60 * 60_000;
const maxRecordChars = 40_000;

type HistoryRecord = CoachingHistorySource & { text: string };
type Access = Awaited<ReturnType<ClientDocumentBundle["authorize"]>>;

const AnswersSchema = z.array(z.object({ question: z.string(), answer: z.string() }));
const ModelAnswerSchema = z
  .object({ answer: z.string().trim().max(2000), ids: z.array(z.number().int().positive()) })
  .strict();

function parseModelAnswer(raw: string) {
  try {
    const json = raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1");
    const parsed = ModelAnswerSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Keeps the newest answers when a long programme exceeds the request limit. */
export function limitHistory(records: HistoryRecord[], maxChars = maxRecordChars) {
  const kept: HistoryRecord[] = [];
  let room = maxChars;
  for (const record of [...records].reverse()) {
    if (record.text.length > room) {
      if (!kept.length) {
        // One very long record is shortened, so the question can still be answered.
        return {
          kept: [{ ...record, text: record.text.slice(0, room) }],
          omitted: records.length,
        };
      }
      break;
    }
    room -= record.text.length;
    kept.unshift(record);
  }
  return { kept, omitted: records.length - kept.length };
}

/**
 * Answers a client's question from their own sessions and questionnaire answers in one engagement.
 * Coach notes, AI summaries and other engagements are never read.
 */
@Injectable()
export class ClientCoachingAssistant {
  private readonly logger = new Logger(ClientCoachingAssistant.name);

  constructor(
    private readonly documents: ClientDocumentBundle,
    private readonly services: GetPaidCoachingServiceUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    private readonly holds: CoachingBookingHolds,
    private readonly prompts: PromptRegistry,
    private readonly env: EnvService,
    private readonly counters: PrismaExtKvAdapter,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(AI_TEXT_PORT) private readonly model: AiTextPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly timezones: OpenBukTimezone
  ) {}

  async available(scope: ClientDocumentScope, token: string) {
    return this.isOffered(scope, await this.documents.authorize(scope, token));
  }

  async ask(
    scope: ClientDocumentScope,
    token: string,
    question: string
  ): Promise<CoachingHistoryAnswer> {
    const access = await this.documents.authorize(scope, token);
    if (!(await this.isOffered(scope, access)) || !(await this.claimQuestion(scope))) {
      return { status: "unavailable" };
    }
    const answer = await this.answer(scope, access, question);
    await this.audit.log({
      tenantId: scope.tenantId,
      userId: "public",
      action: "coaching.client_assistant.asked",
      entityType: "CoachingEngagement",
      entityId: scope.engagementId,
      // The question and the answer stay out of the audit log.
      metadata: {
        workspaceId: scope.workspaceId,
        status: answer.status,
        sources: answer.status === "answered" ? answer.sources.length : 0,
      },
    });
    if (answer.status !== "answered") {
      return answer;
    }
    // The link or the coach's setting can change while the model responds.
    const current = await this.documents.authorize(scope, token);
    return (await this.isOffered(scope, current)) ? answer : { status: "unavailable" };
  }

  private async answer(
    scope: ClientDocumentScope,
    access: Access,
    question: string
  ): Promise<CoachingHistoryAnswer> {
    const { kept, omitted } = limitHistory(await this.history(scope, access));
    if (!kept.length) {
      return { status: "insufficient" };
    }
    const prompt = this.prompts.render(
      "coaching.client.answer-history",
      buildPromptContext({ env: this.env, tenantId: scope.tenantId }),
      {}
    );
    let raw: string;
    try {
      raw = await this.model.generateText({
        systemPrompt: prompt.content,
        userPrompt: JSON.stringify({
          today: this.clock.now().toISOString().slice(0, 10),
          question,
          records: kept.map(({ text }, index) => ({ id: index + 1, text })),
        }),
        temperature: 0,
        // Reasoning models spend part of this before they write the short answer.
        maxOutputTokens: 4000,
      });
    } catch (error) {
      this.logFailure(scope, error instanceof Error ? error.name : "unknown error");
      return { status: "unavailable" };
    }
    const result = parseModelAnswer(raw);
    if (!result || result.ids.some((id) => id > kept.length)) {
      this.logFailure(scope, result ? "unknown source" : "unreadable reply");
      return { status: "unavailable" };
    }
    if (!result.answer || !result.ids.length) {
      return { status: "insufficient" };
    }
    return {
      status: "answered",
      answer: result.answer,
      sources: [...new Set(result.ids)]
        .sort((left, right) => left - right)
        .map((id) => {
          const { kind, sequenceNo, sessionAt } = kept[id - 1];
          return { kind, sequenceNo, sessionAt };
        }),
      checkedAt: this.clock.now().toISOString(),
      omittedRecords: omitted,
    };
  }

  /** Questions, records and replies are private, so only the kind of failure is logged. */
  private logFailure({ engagementId }: ClientDocumentScope, reason: string) {
    this.logger.warn(`Client assistant failed for engagement ${engagementId}: ${reason}`);
  }

  private async isOffered(scope: ClientDocumentScope, { checkout, engagement }: Access) {
    if (engagement.archivedAt) {
      return false;
    }
    const [offered, enabled] = await Promise.all([
      this.services.offersClientAssistant(
        scope.tenantId,
        scope.workspaceId,
        checkout.serviceOfferingId
      ),
      this.entitlements.isAppEnabled(scope.tenantId, "ai-copilot"),
    ]);
    return offered && enabled;
  }

  private claimQuestion(scope: ClientDocumentScope) {
    return this.counters.claimFixedWindow(
      {
        tenantId: scope.tenantId,
        moduleId: "coaching-engagements",
        scope: `workspace:${scope.workspaceId}:client-assistant-rate`,
        key: scope.engagementId,
      },
      questionsPerHour,
      hourMs
    );
  }

  private async history(
    scope: ClientDocumentScope,
    { checkout }: Access
  ): Promise<HistoryRecord[]> {
    const sessions = await this.repo.listEngagementSessions(scope);
    const appointments = new Map(
      programmeAppointments(
        sessions,
        checkout,
        await this.holds.listAppointments({
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          holdIds: sessions.map((session) => coachingSessionHoldId(session, checkout)),
          clientPartyId: checkout.clientPartyId,
        })
      ).map((appointment) => [appointment.sequenceNo, appointment])
    );
    const timezone =
      checkout.programme?.timezone ?? (await this.timezones.forWorkspace(scope)) ?? "UTC";
    const records = await Promise.all(
      sessions.map(async ({ id, sequenceNo, startAt }): Promise<HistoryRecord[]> => {
        const appointment = appointments.get(sequenceNo);
        const at = appointment?.startAt ?? startAt;
        const source = { sequenceNo, sessionAt: at.toISOString() };
        const label = `Session ${sequenceNo} on ${formatInTimeZone(at, timezone, "yyyy-MM-dd HH:mm")} ${timezone}`;
        const [preparation, debrief] = await Promise.all([
          this.answers(scope, id, "preparation-answers"),
          this.answers(scope, id, "debrief-answers"),
        ]);
        const describe = (answers: ReadableAnswer[]) =>
          answers.map(({ question, answer }) => `${question}: ${answer}`).join("\n");
        return [
          {
            ...source,
            kind: "session",
            text: `${label}. Status: ${appointment?.status ?? "no appointment"}.`,
          },
          ...(preparation.length
            ? [
                {
                  ...source,
                  kind: "preparation" as const,
                  text: `${label}. The client's preparation answers:\n${describe(preparation)}`,
                },
              ]
            : []),
          ...(debrief.length
            ? [
                {
                  ...source,
                  kind: "debrief" as const,
                  text: `${label}. The client's debrief answers:\n${describe(debrief)}`,
                },
              ]
            : []),
        ];
      })
    );
    return records.flat();
  }

  private async answers(
    { tenantId, workspaceId }: ClientDocumentScope,
    sessionId: string,
    key: "preparation-answers" | "debrief-answers"
  ): Promise<ReadableAnswer[]> {
    const entry = await this.storage.get(
      coachingSessionStorage(tenantId, workspaceId, sessionId, key)
    );
    const parsed = AnswersSchema.safeParse(entry?.value);
    return parsed.success ? (parsed.data as ReadableAnswer[]) : [];
  }
}
