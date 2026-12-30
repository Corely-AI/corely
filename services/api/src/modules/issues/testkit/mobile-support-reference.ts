import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { json, Router, type Request } from "express";
import { CustomerChannelReviewReplySchema, CustomerThreadIdSchema } from "@corely/contracts";
import { z } from "zod";
import type { MobileSupportSessions } from "../application/support/mobile-support-sessions";

type Identity = { subject: "A" | "B"; sessionId: string };
const signIn = z.object({ account: z.enum(["A", "B"]) }).strict();
const reviewInput = z
  .object({ threadId: CustomerThreadIdSchema, reply: CustomerChannelReviewReplySchema })
  .strict();
const fixtureCookie = "corely_mobile_fixture";

/** Mount only in the isolated PostgreSQL test. This is a synthetic product sign-in and reviewer fixture. */
export async function mountMobileSupportReference(
  app: INestApplication,
  options: {
    sessions: MobileSupportSessions;
    credential: string;
    bundlePath: string;
    controlKey: string;
    review(input: z.infer<typeof reviewInput>): Promise<unknown>;
  }
) {
  const index = await readFile(resolve("../../docs/examples/mobile-support-reference/index.html"));
  const bundle = await readFile(options.bundlePath);
  const subjects = new Map<string, Identity>();
  const router = Router();
  router.use(json({ limit: "4kb", inflate: false }));
  router.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    next();
  });
  let finished!: () => void;
  const done = new Promise<void>((complete) => {
    finished = complete;
  });
  const identifier = (req: Request) =>
    new RegExp(`(?:^|;\\s*)${fixtureCookie}=([a-f0-9-]{36})(?:;|$)`).exec(
      req.get("cookie") ?? ""
    )?.[1];
  const issue = async (identity: Identity) => ({
    account: identity.subject,
    ...(await options.sessions.issue("synthetic", options.credential, {
      ...identity,
      signedInUntil: new Date(Date.now() + 60 * 60_000).toISOString(),
    })),
  });
  const revoke = async (req: Request) => {
    const id = identifier(req);
    const identity = id ? subjects.get(id) : undefined;
    if (identity) {
      await options.sessions.revoke("synthetic", options.credential, identity);
      subjects.delete(id!);
    }
  };
  router.get("/", (_req, res) => res.type("html").send(index));
  router.get("/mobile-reference.js", (_req, res) => res.type("js").send(bundle));
  router.get("/session", async (req, res, next) => {
    try {
      const id = identifier(req);
      const identity = id ? subjects.get(id) : undefined;
      if (!identity) {
        res.sendStatus(401);
        return;
      }
      res.json(await issue(identity));
    } catch (error) {
      next(error);
    }
  });
  router.post("/session", async (req, res, next) => {
    try {
      const user = signIn.safeParse(req.body);
      if (!user.success) {
        res.sendStatus(400);
        return;
      }
      await revoke(req);
      const identity = { subject: user.data.account, sessionId: randomUUID() };
      const response = await issue(identity);
      subjects.set(identity.sessionId, identity);
      res
        .cookie(fixtureCookie, identity.sessionId, {
          httpOnly: true,
          sameSite: "strict",
          path: "/fixture",
        })
        .json(response);
    } catch (error) {
      next(error);
    }
  });
  router.delete("/session", async (req, res, next) => {
    try {
      await revoke(req);
      res.clearCookie(fixtureCookie, { path: "/fixture" }).sendStatus(204);
    } catch (error) {
      next(error);
    }
  });
  router.post("/review", async (req, res, next) => {
    try {
      if (req.get("x-reference-control") !== options.controlKey) {
        res.sendStatus(403);
        return;
      }
      const input = reviewInput.safeParse(req.body);
      if (!input.success) {
        res.sendStatus(400);
        return;
      }
      await options.review(input.data);
      res.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });
  router.post("/done", (req, res) => {
    if (req.get("x-reference-control") !== options.controlKey) {
      res.sendStatus(403);
      return;
    }
    res.once("finish", finished);
    res.sendStatus(204);
  });
  app.use("/fixture", router);
  return { done };
}
