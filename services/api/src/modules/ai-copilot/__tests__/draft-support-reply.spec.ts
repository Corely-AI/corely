import { EnvService } from "@corely/config";
import { SupportReplyDraftSchema, type KnowledgeCitation } from "@corely/contracts";
import { PromptRegistry, StaticPromptProvider, promptDefinitions } from "@corely/prompts";
import { describe, expect, it, vi } from "vitest";
import type { AiTextRequest } from "../../../shared/ai/ai-text.port";
import { as, key, supportHarness } from "../../issues/__tests__/support-test-harness";
import { AnswerKnowledgeQuestionUseCase } from "../application/use-cases/answer-knowledge-question.usecase";
import { DraftSupportReplyUseCase } from "../application/use-cases/draft-support-reply.usecase";

const procedureId = "00000000-0000-4000-8000-000000000001";
const quote = "Reset your password from the sign-in page, then confirm with the code we email you.";
const citation: KnowledgeCitation = {
  id: procedureId,
  title: "Account access",
  publishedAt: "2026-11-22T00:00:00.000Z",
  reviewDate: "2027-01-01",
  reviewOverdue: false,
  version: 2,
  quote,
};
const published = {
  id: procedureId,
  ownerName: "IT",
  reviewOverdue: false,
  published: {
    title: citation.title,
    version: citation.version,
    publishedAt: citation.publishedAt,
    reviewDate: citation.reviewDate,
    content: { kind: "page" as const, text: quote },
  },
};

async function fixture() {
  const h = supportHarness();
  const { ticket } = await h.tickets.submit(
    {
      category: "OTHER",
      title: "Cannot sign in",
      description: "My password stopped working after the holidays.",
      idempotencyKey: key(1),
    },
    as("employee-a")
  );
  await h.messages.post(
    ticket.id,
    {
      visibility: "INTERNAL",
      body: "SECRET-NOTE: third lockout this year",
      idempotencyKey: key(2),
    },
    as("agent-a")
  );
  await h.messages.post(
    ticket.id,
    { visibility: "REPLY", body: "EARLIER-REPLY: we are checking", idempotencyKey: key(3) },
    as("agent-a")
  );
  const sources = {
    findPublishedPassages: vi.fn(async () => [citation]),
    detailPublished: vi.fn(async () => published),
    // Readable by everyone unless a test narrows it.
    canRead: vi.fn(async (_id: string, _ctx: { userId?: string }) => true),
  };
  const model = {
    generateText: vi.fn(async (request: AiTextRequest) =>
      request.systemPrompt.startsWith("Classify") ? '{"category":"ACCESS"}' : '{"ids":[1]}'
    ),
  };
  const entitlements = { isAppEnabled: vi.fn(async () => true) };
  const registry = new PromptRegistry([new StaticPromptProvider(promptDefinitions)]);
  const env = { APP_ENV: "test" } as EnvService;
  const answers = new AnswerKnowledgeQuestionUseCase(sources, model, entitlements, registry, env);
  const drafts = new DraftSupportReplyUseCase(
    h.tickets,
    answers,
    sources,
    model,
    entitlements,
    registry,
    env
  );
  const before = { messages: h.repo.messages.length, notifications: h.notifications.length };
  return { h, ticket, sources, model, entitlements, drafts, before };
}

describe("support reply drafts from published Knowledge (HELP-04)", () => {
  it("returns verbatim cited passages and a closed-set category without sending anything", async () => {
    const { h, ticket, drafts, before, model } = await fixture();
    const draft = SupportReplyDraftSchema.parse(await drafts.execute(ticket.id, as("agent-a")));
    expect(draft).toMatchObject({
      status: "drafted",
      suggestedCategory: "ACCESS",
      citations: [citation],
    });
    // Drafting never posts, notifies or changes the ticket.
    expect(h.repo.messages).toHaveLength(before.messages);
    expect(h.notifications).toHaveLength(before.notifications);
    expect(h.repo.tickets.get(ticket.id)?.category).toBe("OTHER");
    expect(model.generateText).toHaveBeenCalledTimes(2);
  });

  it("never sends internal notes or earlier replies to the model or Knowledge search", async () => {
    const { ticket, drafts, model, sources } = await fixture();
    await drafts.execute(ticket.id, as("agent-a"));
    const sent = JSON.stringify([
      model.generateText.mock.calls,
      sources.findPublishedPassages.mock.calls,
    ]);
    expect(sent).toContain("Cannot sign in");
    expect(sent).not.toContain("SECRET-NOTE");
    expect(sent).not.toContain("EARLIER-REPLY");
    expect(sent).not.toContain("employee-a");
  });

  it("defers to a person when no published procedure supports an answer", async () => {
    const { ticket, drafts, sources, model } = await fixture();
    sources.findPublishedPassages.mockResolvedValueOnce([]);
    expect(await drafts.execute(ticket.id, as("agent-a"))).toEqual({ status: "insufficient" });
    model.generateText.mockResolvedValueOnce('{"ids":[]}');
    expect(await drafts.execute(ticket.id, as("agent-a"))).toEqual({ status: "insufficient" });
    // An answer invented by the model instead of a selection is not accepted.
    model.generateText.mockResolvedValueOnce("Just reinstall the operating system.");
    expect(await drafts.execute(ticket.id, as("agent-a"))).toEqual({ status: "insufficient" });
  });

  it("drops procedures the requester may not read", async () => {
    const { ticket, drafts, sources } = await fixture();
    sources.canRead.mockImplementation(async (_id, ctx) => ctx.userId !== "employee-a");
    expect(await drafts.execute(ticket.id, as("agent-a"))).toEqual({ status: "insufficient" });
    expect(sources.canRead).toHaveBeenCalledWith(procedureId, {
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      userId: "employee-a",
    });
  });

  it("is limited to agents of the ticket's workspace", async () => {
    const { ticket, drafts, model, sources } = await fixture();
    await expect(drafts.execute(ticket.id, as("employee-a"))).rejects.toMatchObject({
      status: 403,
    });
    await expect(drafts.execute(ticket.id, as("employee-b"))).rejects.toMatchObject({
      status: 403,
    });
    await expect(drafts.execute(ticket.id, as("agent-a", "workspace-b"))).rejects.toMatchObject({
      status: 404,
    });
    expect(model.generateText).not.toHaveBeenCalled();
    expect(sources.findPublishedPassages).not.toHaveBeenCalled();
  });

  it("reports unavailable when the assistant is off or the model fails, leaving manual replies working", async () => {
    const { h, ticket, drafts, entitlements, model } = await fixture();
    entitlements.isAppEnabled.mockResolvedValueOnce(false);
    expect(await drafts.execute(ticket.id, as("agent-a"))).toEqual({ status: "unavailable" });
    expect(model.generateText).not.toHaveBeenCalled();
    model.generateText.mockRejectedValueOnce(new Error("provider down"));
    expect(await drafts.execute(ticket.id, as("agent-a"))).toEqual({ status: "unavailable" });
    const detail = await h.messages.post(
      ticket.id,
      { visibility: "REPLY", body: "Typed by a person.", idempotencyKey: key(9) },
      as("agent-a")
    );
    expect(detail.messages.at(-1)?.body).toBe("Typed by a person.");
  });

  it("gives no category when the model is unsure or answers outside the set", async () => {
    const { ticket, drafts, model } = await fixture();
    for (const raw of ['{"category":null}', '{"category":"PAYROLL"}', "ACCESS", ""]) {
      model.generateText.mockResolvedValueOnce('{"ids":[1]}').mockResolvedValueOnce(raw);
      const draft = await drafts.execute(ticket.id, as("agent-a"));
      expect(draft).toMatchObject({ status: "drafted", suggestedCategory: null });
    }
    model.generateText
      .mockResolvedValueOnce('{"ids":[1]}')
      .mockRejectedValueOnce(new Error("provider down"));
    expect(await drafts.execute(ticket.id, as("agent-a"))).toMatchObject({
      status: "drafted",
      suggestedCategory: null,
    });
  });

  it("records whether a sent reply kept or corrected a draft, for agent replies only", async () => {
    const { h, ticket } = await fixture();
    h.detailPublished.mockResolvedValue({ published: { version: 1 } });
    const post = (userId: string, n: number, draftOutcome: "USED" | "EDITED") =>
      h.messages.post(
        ticket.id,
        {
          visibility: "REPLY",
          body: `Reply ${n}`,
          idempotencyKey: key(n),
          draftOutcome,
          draftSources: [{ id: "7b0c3c64-6f0e-4a55-9a53-1f6f0a1c2d3e", version: 1 }],
        },
        as(userId)
      );
    await post("agent-a", 20, "EDITED");
    expect(h.audits.at(-1)).toMatchObject({
      action: "helpdesk.ticket.replied",
      metadata: { draftOutcome: "EDITED" },
    });
    await post("employee-a", 21, "USED");
    expect(h.audits.at(-1)?.metadata).not.toHaveProperty("draftOutcome");
  });
});
