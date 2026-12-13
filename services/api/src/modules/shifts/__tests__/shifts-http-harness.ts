import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect } from "vitest";
import request from "supertest";
import { PrismaOutboxAdapter, PrismaService } from "@corely/data";
import type { OutboxPort } from "@corely/kernel";
import { shiftsFixture, type ShiftsActor, type ShiftsFixture } from "./shifts-fixture";

export interface ShiftsSendOptions {
  actor?: ShiftsActor;
  workspaceId?: string;
  body?: object;
  key?: string;
}

/**
 * Registers the disposable-database fixture hooks for the enclosing `describe` and returns
 * HTTP helpers. Call it inside a `describe.skipIf(!url)` block only.
 */
export function useShiftsHttpHarness(url: string | undefined) {
  let prisma: PrismaService | undefined;
  let fixture: ShiftsFixture | undefined;
  let failNextPublish = false;

  const ready = () => {
    if (!prisma || !fixture) {
      throw new Error("Shifts harness is not initialized");
    }
    return { prisma, fixture };
  };
  const http = () => request(ready().fixture.app.getHttpServer());
  const send = (
    method: "get" | "post" | "patch",
    path: string,
    options: ShiftsSendOptions = {}
  ) => {
    const f = ready().fixture;
    const actor = options.actor ?? "manager";
    const agent = http();
    let call = agent[method](`/shifts${path}`)
      .set("Authorization", `Bearer ${actor}`)
      .set(
        "x-workspace-id",
        options.workspaceId ?? (actor === "outsider" ? f.workspaceB : f.workspaceA)
      );
    if (method !== "get") {
      call = call.set("Idempotency-Key", options.key ?? randomUUID()).send(options.body ?? {});
    }
    return call;
  };
  const createPeriod = async (overrides: object = {}, actor: ShiftsActor = "manager") => {
    const response = await send("post", "/periods", {
      actor,
      body: {
        name: "Week 50",
        timezone: "Europe/Berlin",
        startDate: "2026-12-07",
        endDate: "2026-12-13",
        ...overrides,
      },
    });
    expect(response.status).toBe(201);
    return response.body as { id: string; version: number };
  };
  const shift = (overrides: object = {}) => ({
    date: "2026-12-07",
    startTime: "09:00",
    endTime: "17:00",
    label: "Front desk",
    staffId: null,
    note: null,
    ...overrides,
  });

  beforeAll(async () => {
    if (!url) {
      throw new Error("SHIFTS_TEST_DATABASE_URL is required");
    }
    process.env.DATABASE_URL = url;
    prisma = new PrismaService();
    await prisma.$connect();
    const databaseOutbox = new PrismaOutboxAdapter(prisma);
    const outbox: OutboxPort = {
      async enqueue(event, tx) {
        if (failNextPublish && event.eventType === "shifts.roster.published") {
          failNextPublish = false;
          throw new Error("Synthetic outbox failure");
        }
        await databaseOutbox.enqueue(event, tx);
      },
    };
    fixture = await shiftsFixture(prisma, { outbox });
  });
  afterAll(async () => {
    await fixture?.cleanup();
    await prisma?.$disconnect();
  });

  return {
    get prisma() {
      return ready().prisma;
    },
    get f() {
      return ready().fixture;
    },
    http,
    send,
    createPeriod,
    shift,
    /** Makes the next `shifts.roster.published` outbox write fail inside the transaction. */
    failNextPublishOutbox() {
      failNextPublish = true;
    },
  };
}
