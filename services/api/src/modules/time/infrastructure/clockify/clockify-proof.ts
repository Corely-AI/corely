import {
  ClockifyRegionSchema,
  ClockifyWorkspaceIdSchema,
  TimeMonthSchema,
  type TimeRecordFlag,
} from "@corely/contracts";
import type { ClockifyClientPort } from "../../application/ports/clockify-client.port";
import { ClockifyRequestError } from "../../application/ports/clockify-client.port";
import { importUserEntries } from "../../domain/source-import";
import { defaultSyncWindow, isValidTimeZone, monthWindow } from "../../domain/time-zone";
import { deriveEffectiveRecords, evaluateRecords } from "../../domain/working-time";

export interface ClockifyProofInput {
  apiKey: string;
  clockifyWorkspaceId: string;
  region: "global" | "euc1" | "use2" | "euw2" | "apse2";
  timeZone: string;
  month: string | null;
  maxUsers: number;
}

export interface ClockifyProofReport {
  status: "completed" | "partial" | "failed";
  error: string | null;
  providerStatus: number | null;
  window: { from: string; to: string };
  users: number;
  usersRead: number;
  entries: number;
  unsupported: number;
  /** Pages read, the largest page Clockify returned (effective page size) and truncated reads. */
  pages: number;
  effectivePageSize: number;
  incompleteReads: number;
  types: Record<string, number>;
  flags: Partial<Record<TimeRecordFlag, number>>;
  replayUnchanged: boolean;
}

/** Parse proof settings from environment variables; the API key is never echoed in errors. */
export function proofInputFromEnv(env: NodeJS.ProcessEnv): ClockifyProofInput {
  const apiKey = env.CLOCKIFY_API_KEY?.trim() ?? "";
  if (apiKey.length < 8) {
    throw new Error("CLOCKIFY_API_KEY is required");
  }
  const workspace = ClockifyWorkspaceIdSchema.safeParse(env.CLOCKIFY_WORKSPACE_ID ?? "");
  if (!workspace.success) {
    throw new Error("CLOCKIFY_WORKSPACE_ID must be a Clockify workspace ID");
  }
  const region = ClockifyRegionSchema.safeParse(env.CLOCKIFY_REGION ?? "global");
  if (!region.success) {
    throw new Error(`CLOCKIFY_REGION must be one of ${ClockifyRegionSchema.options.join(", ")}`);
  }
  const timeZone = env.CLOCKIFY_TIME_ZONE ?? "Europe/Berlin";
  if (!isValidTimeZone(timeZone)) {
    throw new Error("CLOCKIFY_TIME_ZONE must be an IANA time zone");
  }
  const month = env.CLOCKIFY_MONTH ? TimeMonthSchema.safeParse(env.CLOCKIFY_MONTH) : null;
  if (month && !month.success) {
    throw new Error("CLOCKIFY_MONTH must be YYYY-MM");
  }
  const maxUsers = Number(env.CLOCKIFY_MAX_USERS ?? "5");
  return {
    apiKey,
    clockifyWorkspaceId: workspace.data,
    region: region.data,
    timeZone,
    month: month?.success ? month.data : null,
    maxUsers: Number.isInteger(maxUsers) && maxUsers > 0 ? Math.min(maxUsers, 50) : 5,
  };
}

/**
 * Read-only live proof: reads users and time entries through the production client, maps them
 * with the production domain functions in memory, and reports aggregate counts only. Nothing is
 * written to Clockify or to Corely; no names, emails, descriptions or keys are reported.
 */
export async function runClockifyProof(
  client: ClockifyClientPort,
  input: ClockifyProofInput,
  now = Date.now()
): Promise<ClockifyProofReport> {
  const window = input.month
    ? monthWindow(input.month, input.month, input.timeZone)
    : defaultSyncWindow(now, input.timeZone);
  const report: ClockifyProofReport = {
    status: "completed",
    error: null,
    providerStatus: null,
    window,
    users: 0,
    usersRead: 0,
    entries: 0,
    unsupported: 0,
    pages: 0,
    effectivePageSize: 0,
    incompleteReads: 0,
    types: {},
    flags: {},
    replayUnchanged: true,
  };
  const credentials = {
    apiKey: input.apiKey,
    clockifyWorkspaceId: input.clockifyWorkspaceId,
    region: input.region,
  };
  try {
    const users = await client.listUsers(credentials);
    report.users = users.length;
    const seenAt = new Date(now).toISOString();
    for (const [index, user] of users.slice(0, input.maxUsers).entries()) {
      const page = await client.listEntries(credentials, user.id, window);
      const ctx = {
        workspaceId: "proof",
        connectionId: "proof",
        providerWorkspaceId: input.clockifyWorkspaceId,
        providerUserId: user.id,
        staffId: `proof-staff-${index + 1}`,
        seenAt,
        windowFrom: window.from,
        windowTo: window.to,
      };
      const first = importUserEntries([], page.entries, {
        ...ctx,
        unsupportedIds: page.unsupportedIds,
        complete: page.complete,
      });
      const replay = importUserEntries(first.changed, page.entries, {
        ...ctx,
        unsupportedIds: page.unsupportedIds,
        complete: page.complete,
      });
      report.replayUnchanged &&=
        replay.changed.length === 0 &&
        replay.counts.created === 0 &&
        replay.counts.revised === 0 &&
        replay.counts.removed === 0;
      report.usersRead += 1;
      report.entries += page.entries.length;
      report.unsupported += page.unsupported;
      report.pages += page.pages;
      report.effectivePageSize = Math.max(report.effectivePageSize, page.largestPage);
      report.incompleteReads += page.complete ? 0 : 1;
      for (const entry of page.entries) {
        report.types[entry.type] = (report.types[entry.type] ?? 0) + 1;
      }
      for (const record of evaluateRecords(
        deriveEffectiveRecords(first.changed, []),
        input.timeZone
      )) {
        for (const flag of record.flags) {
          report.flags[flag] = (report.flags[flag] ?? 0) + 1;
        }
      }
    }
    if (report.incompleteReads > 0) {
      report.status = "partial";
    }
  } catch (error) {
    if (!(error instanceof ClockifyRequestError)) {
      throw error;
    }
    report.status = report.usersRead > 0 ? "partial" : "failed";
    report.error = error.kind;
    report.providerStatus = error.status;
  }
  return report;
}
