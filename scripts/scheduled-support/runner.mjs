import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import {
  RunFailure,
  cliRequest,
  investigate,
  lockState,
  readConfig,
  readState,
  requireCapabilities,
  sha,
  snapshotSource,
  ticketId,
  uuid,
  writeState,
} from "./runtime.mjs";

const counts = () => ({ drafts: 0, needsInvestigation: 0, stale: 0, rejected: 0, retries: 0 });
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const pageSize = 20;
const localDay = (instant, timeZone) => {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  return ["year", "month", "day"]
    .map((kind) => parts.find(({ type }) => kind === type).value)
    .join("-");
};
const calendarDays = (earlier, later) => (Date.parse(later) - Date.parse(earlier)) / 86_400_000;
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const id = (value) => typeof value === "string" && ticketId.test(value);

function readPage(value, cursor) {
  if (
    !Array.isArray(value?.items) ||
    value.items.length > pageSize ||
    (value.nextCursor !== null && (!id(value.nextCursor) || value.nextCursor <= (cursor ?? "")))
  ) {
    throw new RunFailure("protocol-error");
  }
  let prior = cursor ?? "";
  const items = value.items.map((entry) => {
    const { ticketId: ticket, ticketVersion, reason } = entry ?? {};
    if (
      !id(ticket) ||
      ticket <= prior ||
      (value.nextCursor !== null && ticket > value.nextCursor) ||
      !integer(ticketVersion) ||
      !["NEW", "REOPENED", "RETURNED"].includes(reason)
    ) {
      throw new RunFailure("protocol-error");
    }
    prior = ticket;
    return { ticketId: ticket, ticketVersion };
  });
  return { items, nextCursor: value.nextCursor, submission: null };
}

function readConversation(value, item) {
  if (value?.ticketId !== item.ticketId || !integer(value.ticketVersion)) {
    throw new RunFailure("protocol-error");
  }
  if (value.ticketVersion !== item.ticketVersion) throw new RunFailure("stale");
  const bounded = (text, limit) => typeof text === "string" && text.length <= limit;
  if (
    !bounded(value.locale, 35) ||
    typeof value.truncated !== "boolean" ||
    (value.reviewerInstructions !== null && !bounded(value.reviewerInstructions, 2000)) ||
    !Array.isArray(value.messages) ||
    value.messages.length > 8
  ) {
    throw new RunFailure("protocol-error");
  }
  return {
    locale: value.locale,
    truncated: value.truncated,
    reviewerInstructions: value.reviewerInstructions,
    messages: value.messages.map((message) => {
      if (
        !["INBOUND", "OUTBOUND"].includes(message?.direction) ||
        !bounded(message.sentAt, 64) ||
        !bounded(message.subject, 160) ||
        !bounded(message.body, 4000)
      ) {
        throw new RunFailure("protocol-error");
      }
      const { direction, sentAt, subject, body } = message;
      return { direction, sentAt, subject, body };
    }),
  };
}

function enterDay(config, today) {
  const scope = JSON.stringify([
    config.corelyOrigin,
    config.tenantId,
    config.workspaceId,
    config.agentId,
    config.timeZone,
  ]);
  const previous = readState(config.stateDir);
  if (previous !== null) {
    if (
      previous.format !== 1 ||
      previous.scope !== scope ||
      !dayPattern.test(previous.day) ||
      !uuid.test(previous.runId) ||
      !sha.test(previous.revision) ||
      typeof previous.complete !== "boolean" ||
      !Object.keys(counts()).every((key) =>
        integer(key === "rejected" ? (previous.counts?.rejected ?? 0) : previous.counts?.[key])
      ) ||
      !integer(previous.skippedDays) ||
      (previous.cursor !== null && !id(previous.cursor)) ||
      (previous.page !== null &&
        (!Array.isArray(previous.page?.items) ||
          previous.page.items.length > pageSize ||
          (previous.page.nextCursor !== null &&
            (!id(previous.page.nextCursor) ||
              previous.page.nextCursor <= (previous.cursor ?? ""))) ||
          !previous.page.items.every(
            (item) => id(item.ticketId) && integer(item.ticketVersion)
          ))) ||
      previous.day > today
    ) {
      throw new RunFailure("state-error");
    }
    if (!previous.complete) {
      if (
        previous.image !== config.image ||
        JSON.stringify(previous.sourcePaths) !== JSON.stringify(config.sourcePaths)
      ) {
        throw new RunFailure("configuration-error");
      }
      return { ...previous, counts: { rejected: 0, ...previous.counts } };
    }
    if (previous.day === today) return previous;
  }
  const state = {
    format: 1,
    scope,
    day: today,
    skippedDays: previous ? calendarDays(previous.day, today) - 1 : 0,
    revision: config.revision,
    image: config.image,
    sourcePaths: config.sourcePaths,
    runId: randomUUID(),
    cursor: null,
    page: null,
    counts: counts(),
    complete: false,
  };
  writeState(config.stateDir, state);
  return state;
}

export async function runDaily(configPath, now = () => new Date()) {
  let state;
  let unlock;
  let snapshot;
  let today;
  const report = (status) => ({
    status,
    skippedDays: state?.skippedDays ?? 0,
    checkpointLagDays: state ? calendarDays(state.day, today) : 0,
    ...counts(),
    ...state?.counts,
  });
  try {
    const config = readConfig(configPath);
    unlock = lockState(config.stateDir);
    today = localDay(now(), config.timeZone);
    state = enterDay(config, today);
    if (state.complete) return report("already-complete");
    const save = () => writeState(config.stateDir, state);
    const request = async (action, input) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return cliRequest(config, state.runId, action, input);
        } catch (error) {
          if (error.category !== "request-unavailable" || attempt >= 2) throw error;
          state.counts.retries += 1;
          save();
          await delay(250 * 2 ** attempt);
        }
      }
    };

    requireCapabilities(await request("capabilities"));
    // Keep an invocation bounded. A later invocation resumes the same daily checkpoint.
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      if (state.page === null) {
        const page = await request("support.tickets.list", {
          limit: pageSize,
          ...(state.cursor ? { cursor: state.cursor } : {}),
        });
        state.page = readPage(page, state.cursor);
        save();
      }
      const item = state.page.items[0];
      if (!item) {
        const next = state.page.nextCursor;
        state.page = null;
        state.cursor = next;
        state.complete = next === null;
        save();
        if (state.complete) return report("complete");
        continue;
      }

      try {
        if (!state.page.submission) {
          const value = await request("support.tickets.read", { ticketId: item.ticketId });
          const conversation = readConversation(value, item);
          snapshot ??= snapshotSource(config, state.revision);
          const result = investigate(config, snapshot, conversation, state.revision, now);
          state.page.submission = { ...item, idempotencyKey: randomUUID(), ...result };
          save();
        }
        const submission = state.page.submission;
        if (
          submission.ticketId !== item.ticketId ||
          submission.ticketVersion !== item.ticketVersion ||
          !uuid.test(submission.idempotencyKey) ||
          submission.evidence?.sourceRevision !== state.revision ||
          !["DRAFT", "NEEDS_INVESTIGATION"].includes(submission.outcome)
        ) {
          throw new RunFailure("state-error");
        }
        const receipt = await request("support.reply.propose", submission);
        if (
          !integer(receipt?.revision) ||
          receipt.ticketVersion !== item.ticketVersion ||
          receipt.state !==
            (submission.outcome === "DRAFT" ? "AWAITING_REVIEW" : "NEEDS_INVESTIGATION")
        ) {
          throw new RunFailure("protocol-error");
        }
        state.counts[submission.outcome === "DRAFT" ? "drafts" : "needsInvestigation"] += 1;
      } catch (error) {
        if (error.category === "stale") state.counts.stale += 1;
        else if (error.category === "proposal-rejected") state.counts.rejected += 1;
        else throw error;
      }
      state.page.items.shift();
      state.page.submission = null;
      save();
    }
    return report("continue");
  } catch (error) {
    return report(error instanceof RunFailure ? error.category : "runner-error");
  } finally {
    try {
      snapshot?.cleanup();
    } finally {
      unlock?.();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result =
    process.argv.length === 3
      ? await runDaily(process.argv[2]).catch(() => ({
          status: "state-error",
          skippedDays: 0,
          checkpointLagDays: 0,
          ...counts(),
        }))
      : { status: "configuration-error", skippedDays: 0, checkpointLagDays: 0, ...counts() };
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!["complete", "already-complete", "overlap"].includes(result.status)) process.exitCode = 1;
}
