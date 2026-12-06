import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { entry, type timeFixture } from "./time-fixture";

type Fixture = Awaited<ReturnType<typeof timeFixture>>;
/** Explicit so the exported scenario type stays nameable (no inferred superagent types). */
type HttpResult = Awaited<ReturnType<Fixture["http"]>>;
export const MONTH = "2026-11";

/**
 * Synthetic workspace for period tests: employee Anna (staff account) and reviewer Morgan
 * (manager account), both linked to Clockify users with one November entry each.
 */
export async function periodScenario(f: Fixture) {
  const annaId = (await f.createStaff("Anna", f.staff)).id;
  const managerStaffId = (await f.createStaff("Morgan Manager", f.manager)).id;
  f.clockify.entries.set("cu-anna", [
    entry("e1", "cu-anna", "2026-11-02T08:00:00.000Z", "2026-11-02T12:00:00.000Z"),
    entry("e2", "cu-anna", "2026-11-03T08:00:00.000Z", "2026-11-03T16:00:00.000Z"),
  ]);
  f.clockify.entries.set("cu-morgan", [
    entry("m1", "cu-morgan", "2026-11-03T08:00:00.000Z", "2026-11-03T12:00:00.000Z"),
  ]);
  await f.http("put", "/time/sources/clockify", "manager", {
    clockifyWorkspaceId: "cws000000000000000000001",
    region: "global",
    apiKey: "synthetic-clockify-key-0001",
  });
  await f.http("put", `/time/sources/links/${annaId}`, "manager", { providerUserId: "cu-anna" });
  await f.http("put", `/time/sources/links/${managerStaffId}`, "manager", {
    providerUserId: "cu-morgan",
  });
  expect((await f.http("post", "/time/sources/clockify/sync")).body.created).toBe(3);

  const periodPath = (staffId: string) => `/time/periods/${staffId}/${MONTH}`;
  const period = async (staffId = annaId, token = "manager") => {
    const response = await f.http("get", periodPath(staffId), token);
    expect(response.status).toBe(200);
    return response.body;
  };
  const approve = async (
    staffId = annaId,
    options: { token?: string; key?: string; acknowledged?: string[]; body?: object } = {}
  ): Promise<HttpResult> => {
    const current = options.body ? null : await period(staffId);
    return f.http(
      "post",
      `${periodPath(staffId)}/approve`,
      options.token ?? "manager",
      options.body ?? {
        version: current.version,
        contentHash: current.contentHash,
        acknowledgedWarnings: options.acknowledged ?? [],
      },
      { key: options.key ?? randomUUID() }
    );
  };
  const returnPeriod = async (
    note: string,
    staffId = annaId,
    token = "manager"
  ): Promise<HttpResult> => {
    const current = await period(staffId);
    return f.http("post", `${periodPath(staffId)}/return`, token, {
      version: current.version,
      note,
    });
  };
  const requestAdjust = (recordId: string, startAt: string, endAt: string) =>
    f.http("post", "/time/me/corrections", "staff", {
      kind: "adjust",
      recordId,
      startAt,
      endAt,
      type: "REGULAR",
      reason: "Synthetic: timer started late",
    });
  const decide = (id: string, decision: "approve" | "reject" = "approve") =>
    f.http("post", `/time/corrections/${id}/decision`, "manager", { decision, version: 1 });
  const exportOverview = async (token = "manager"): Promise<HttpResult> =>
    f.http("get", `/time/exports?month=${MONTH}`, token);
  const createExport = (snapshotIds: string[], key = randomUUID(), token = "manager") =>
    f.http("post", "/time/exports", token, { month: MONTH, snapshotIds }, { key });
  return {
    annaId,
    managerStaffId,
    period,
    approve,
    returnPeriod,
    requestAdjust,
    decide,
    exportOverview,
    createExport,
  };
}
