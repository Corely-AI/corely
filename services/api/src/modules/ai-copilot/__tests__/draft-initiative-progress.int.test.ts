import type { EnvService } from "@corely/config";
import type { InitiativeTasks, InitiativeView } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { PromptRegistry, StaticPromptProvider, promptDefinitions } from "@corely/prompts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  initiativesTestDatabase,
  type InitiativesActor,
} from "../../initiatives/__tests__/initiatives-fixture";
import {
  milestoneTasksFixture,
  type MilestoneTasksFixture,
} from "../../initiatives/__tests__/milestone-tasks-fixture";
import { DraftInitiativeProgressUseCase } from "../application/use-cases/draft-initiative-progress.usecase";

const url = initiativesTestDatabase();

describe.skipIf(!url)(
  "Initiative progress drafts against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    let prisma: PrismaService;
    let f: MilestoneTasksFixture;
    let view: InitiativeView;
    const offered: number[] = [];

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await milestoneTasksFixture(prisma, { timezone: "Pacific/Auckland" });
      const member = await f.addStaff("Mila Member", { accountId: f.users.member });
      const other = await f.addStaff("Otto Other", { accountId: f.users.stranger });
      view = await f.create({ name: "Move the studio", ownerStaffId: member, memberStaffIds: [] });
      const added = await f.send("post", `/${view.id}/milestones`, {
        body: { version: view.version, name: "Sign lease", targetDate: "2027-01-03" },
      });
      view = added.body;
      for (const [title, ownerStaffId] of [
        ["Call the landlord", member],
        ["Private to Otto", other],
      ]) {
        const created = await f.send(
          "post",
          `/${view.id}/milestones/${view.milestones[0].id}/tasks`,
          { body: { title, ownerStaffId, dueAt: "2020-01-01T09:00:00.000Z" } }
        );
        expect(created.status, created.text).toBe(201);
      }
    }, 60000);
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    const draft = (actor: InitiativesActor, now = "2027-01-04T10:00:00.000Z") =>
      new DraftInitiativeProgressUseCase(
        f.initiatives,
        f.initiativeTasks,
        {
          // Chooses every fact it is offered.
          generateText: async ({ userPrompt }) => {
            const { facts } = JSON.parse(userPrompt) as { facts: { id: number }[] };
            offered.push(facts.length);
            return JSON.stringify({ ids: facts.map(({ id }) => id) });
          },
        },
        { isAppEnabled: async () => true },
        { now: () => new Date(now) },
        new PromptRegistry([new StaticPromptProvider(promptDefinitions)]),
        { APP_ENV: "test" } as EnvService
      ).execute(view.id, {
        tenantId: f.tenantA,
        workspaceId: f.workspaceA,
        userId: f.users[actor],
      });
    /** Every table a command of Initiatives or Tasks writes to. */
    const records = async () => {
      const where = { tenantId: f.tenantA };
      return {
        kv: await prisma.extKv.findMany({ where, orderBy: { id: "asc" } }),
        audit: await prisma.auditLog.findMany({ where, orderBy: { id: "asc" } }),
        outbox: await prisma.outboxEvent.findMany({ where, orderBy: { id: "asc" } }),
      };
    };

    it("changes no record", async () => {
      const before = await records();
      expect(before.kv.length).toBeGreaterThan(0);
      expect(before.audit.length).toBeGreaterThan(0);
      expect(await draft("manager")).toMatchObject({
        status: "drafted",
        tasks: { open: 2, completed: 0, overdue: 2 },
        hidden: 0,
      });
      expect(await records()).toEqual(before);
    });

    it("uses only the tasks its reader may see and says that one is missing", async () => {
      const seen = (await f.send("get", `/${view.id}/tasks`, { actor: "member" }))
        .body as InitiativeTasks;
      const result = await draft("member");
      expect(offered.at(-1)).toBe(2);
      expect(result).toMatchObject({
        status: "drafted",
        tasks: { open: 1, completed: 0, overdue: 1 },
        hidden: 1,
        entries: [
          { kind: "milestone", name: "Sign lease", late: true },
          { kind: "task", id: seen.items[0].id, title: "Call the landlord" },
        ],
      });
      expect(JSON.stringify(result)).not.toContain("Otto");
      expect(JSON.stringify(result)).not.toContain("Mila");
    });

    it("uses the day of the workspace for readers without Tasks", async () => {
      await f.setAppEnabled("tasks", false);
      try {
        // 18:00 on 3 January in UTC is already 4 January in Auckland.
        expect(await draft("member", "2027-01-03T18:00:00.000Z")).toMatchObject({
          status: "drafted",
          timezone: "Pacific/Auckland",
          entries: [{ kind: "milestone", name: "Sign lease", late: true }],
        });
      } finally {
        await f.setAppEnabled("tasks", true);
      }
    });

    it("refuses people outside the initiative and the workspace", async () => {
      const calls = offered.length;
      await expect(draft("stranger")).rejects.toMatchObject({ status: 404 });
      await expect(draft("outsider")).rejects.toThrow();
      await expect(draft("bystander")).rejects.toThrow();
      expect(offered).toHaveLength(calls);
    });
  }
);
