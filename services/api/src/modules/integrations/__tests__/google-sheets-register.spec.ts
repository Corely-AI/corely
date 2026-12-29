import { randomUUID } from "node:crypto";
import type { ExtKvPort, KvEntry } from "@corely/data";
import type { AuditPort, OutboxPort, TransactionContext, UnitOfWorkPort } from "@corely/kernel";
import { describe, expect, it, vi } from "vitest";
import type { IdempotencyStoragePort } from "../../../shared/ports/idempotency-storage.port";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import { GoogleSheetsRegisterService } from "../application/google-sheets-register.service";
import { daysSinceSheetsEpoch } from "../application/sheet-register-plan";
import type { GoogleSheetsConnection } from "../infrastructure/oauth/google-sheets-connection";
import { SheetRegisterStore } from "../infrastructure/prisma/sheet-register-store";
import {
  GoogleSheetsClient,
  SheetFailure,
  type SheetGrid,
  type SheetWriteCell,
} from "../infrastructure/providers/google-sheets-client";
import type { RegisterFacts, RegisterSourceReader } from "../public/register-source";

const primary = { tenantId: "test-tenant", workspaceId: "workspace-a", userId: "finance-admin" };
const secondary = { ...primary, workspaceId: "workspace-b" };
const source = { kind: "vendor-bill", id: "fake-bill" } as const;
const first = {
  type: 0,
  category: 1,
  reference: 2,
  received: 3,
  amount: 4,
  currency: 5,
  status: 6,
  link: null,
};
const second = {
  type: 6,
  category: 0,
  reference: 3,
  received: 5,
  amount: 1,
  currency: 2,
  status: 4,
  link: null,
};
const labels = { approved: "Reviewed", posted: "Booked", paid: "Settled" };
const literal = (value: string | number | boolean) => {
  const part =
    typeof value === "number"
      ? { numberValue: value }
      : typeof value === "boolean"
        ? { boolValue: value }
        : { stringValue: value };
  return { userEnteredValue: part, effectiveValue: part };
};
const formula = {
  userEnteredValue: { formulaValue: "=SUM(D4:D15)" },
  effectiveValue: { numberValue: 15 },
};
const headers = [
  "Type",
  "Category",
  "Reference",
  "Received",
  "Amount",
  "Currency",
  "Status",
  "Finance formula",
];
const newGrid = (name: string, headerRow: number): SheetGrid => ({
  workbook: name,
  tab: "Register",
  columnCount: 12,
  rowCount: 500,
  rows: new Map([[headerRow - 1, new Map(headers.map((label, index) => [index, literal(label)]))]]),
  markers: [],
  protected: [],
});

function fixture() {
  const values = new Map<string, KvEntry>();
  const address = ({
    tenantId,
    moduleId,
    scope,
    key,
  }: Pick<KvEntry, "tenantId" | "moduleId" | "scope" | "key">) =>
    JSON.stringify([tenantId, moduleId, scope, key]);
  const kv: ExtKvPort = {
    async get(record) {
      return values.get(address(record)) ?? null;
    },
    async set(record) {
      const row = { ...record, id: randomUUID(), createdAt: new Date(), updatedAt: new Date() };
      values.set(address(record), row);
      return row;
    },
    async delete(record) {
      values.delete(address(record));
    },
    async list({ tenantId, moduleId, scope }) {
      return [...values.values()].filter(
        (row) =>
          row.tenantId === tenantId && row.moduleId === moduleId && (!scope || scope === row.scope)
      );
    },
  };
  let transaction = Promise.resolve();
  const uow: UnitOfWorkPort = {
    withinTransaction(work) {
      const result = transaction.then(() => work({} as TransactionContext));
      transaction = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  };
  const store = new SheetRegisterStore(kv, uow, {} as IdempotencyStoragePort);
  const permissions = new Set([
    "settings.integrations.manage",
    "purchasing.read",
    "purchasing.write",
  ]);
  const authorization = {
    execute: async () => ({
      permissions: { allowed: [...permissions], denied: [], allowAll: false },
    }),
  } as unknown as GetWorkspacePermissionsUseCase;
  const entitlements = {
    getTenantEntitlement: async () => ({ isAppEnabled: () => true }),
  } as unknown as TenantEntitlementService;
  const defaultFacts: RegisterFacts = {
    identity: "approved-revision",
    type: "Invoice",
    category: "Purchasing",
    reference: "=1+2",
    received: "2026-12-31",
    minor: 12345,
    scale: 2,
    currency: "EUR",
    status: "approved",
    path: "/purchasing/vendor-bills/fake-bill",
  };
  const facts = new Map<string, RegisterFacts>([
    [primary.workspaceId, defaultFacts],
    [
      secondary.workspaceId,
      {
        ...defaultFacts,
        reference: "VN-2027",
        currency: "VND",
        minor: 200000,
        scale: 0,
        received: "2027-01-01",
      },
    ],
  ]);
  const reader: RegisterSourceReader = {
    kind: "vendor-bill",
    async read(actor) {
      return facts.get(actor.workspaceId) ?? null;
    },
  };
  const identities = new Map([
    [primary.workspaceId, randomUUID()],
    [secondary.workspaceId, randomUUID()],
  ]);
  const connection = {
    async grantFor(actor: typeof primary, expected?: string) {
      const identity = identities.get(actor.workspaceId);
      if (!identity || (expected && identity !== expected)) throw new SheetFailure("reconnect");
      return { identity, token: actor.workspaceId };
    },
    async state(scope: typeof primary) {
      return {
        available: true,
        pickerAvailable: true,
        connection: identities.has(scope.workspaceId) ? "connected" : "disconnected",
        account: "fake@example.invalid",
      };
    },
    async isConnected(scope: typeof primary, identity: string) {
      return identities.get(scope.workspaceId) === identity;
    },
  } as unknown as GoogleSheetsConnection;
  const a = newGrid("Register A", 1);
  const b = newGrid("Register B", 4);
  let interrupted = false;
  const write = vi.fn(
    async (
      _: string,
      target: { workbookId: string },
      input: { row: number; marker: string; metadataId: number; insert: SheetWriteCell[] | null }
    ) => {
      const grid = target.workbookId === "book_a" ? a : b;
      if (grid.markers.some(({ metadataId }) => metadataId === input.metadataId))
        throw new SheetFailure("conflict");
      if (input.insert) {
        grid.rows = new Map(
          [...grid.rows].map(([row, value]) => [row >= input.row ? row + 1 : row, value])
        );
        grid.markers = grid.markers.map((marker) => ({
          ...marker,
          row: marker.row >= input.row ? marker.row + 1 : marker.row,
        }));
        grid.rows.set(
          input.row,
          new Map(input.insert.map(({ column, value }) => [column, literal(value)]))
        );
      }
      grid.markers.push({ marker: input.marker, row: input.row, metadataId: input.metadataId });
      if (interrupted) {
        interrupted = false;
        throw new SheetFailure("provider-unavailable");
      }
    }
  );
  const provider = {
    grid: async (token: string, id: string) => {
      if ((token === primary.workspaceId) !== (id === "book_a"))
        throw new SheetFailure("workbook-unavailable");
      return id === "book_a" ? a : b;
    },
    write,
  } as unknown as GoogleSheetsClient;
  const outbox: OutboxPort = { enqueue: vi.fn(async () => {}) };
  const audit: AuditPort = { log: vi.fn(async () => {}) };
  const env = { WEB_BASE_URL: "https://app.example.invalid" } as ConstructorParameters<
    typeof GoogleSheetsRegisterService
  >[0];
  const service = new GoogleSheetsRegisterService(
    env,
    authorization,
    entitlements,
    connection,
    provider,
    store,
    [reader],
    outbox,
    audit
  );

  return {
    service,
    store,
    a,
    b,
    facts,
    write,
    permissions,
    identities,
    outbox,
    loseReply: () => {
      interrupted = true;
    },
    async configure(actor = primary) {
      const input =
        actor.workspaceId === primary.workspaceId
          ? { workbookId: "book_a", tabId: 1, headerRow: 1, columns: first }
          : { workbookId: "book_b", tabId: 9, headerRow: 4, columns: second };
      const { headersVersion } = await service.headers(actor, input);
      return service.configure(actor, { ...input, labels, expectedVersion: null, headersVersion });
    },
    async deliver(actor = primary) {
      const jobs = await store.jobs(actor, source);
      const pending = jobs.find(({ outcome }) => outcome === "pending")!;
      await service.deliver(actor, source, pending.id);
    },
  };
}

describe("Google Sheets register", () => {
  it("uses mapped columns, date serials, numeric decimals and whole units across two workspaces", async () => {
    const f = fixture();
    await f.configure();
    await f.configure(secondary);
    const a = await f.service.preview(primary, source);
    const b = await f.service.preview(secondary, source);
    expect(a.values.find(({ field }) => field === "received")?.value).toBe(
      daysSinceSheetsEpoch("2026-12-31")
    );
    expect(b.values.find(({ field }) => field === "received")?.value).toBe(
      daysSinceSheetsEpoch("2026-12-31") + 1
    );
    expect(a.values.find(({ field }) => field === "amount")?.value).toBe(123.45);
    expect(b.values.find(({ field }) => field === "amount")?.value).toBe(200000);
    await f.service.publish(primary, source, { action: "append", snapshot: a.snapshot });
    await f.service.publish(secondary, source, { action: "append", snapshot: b.snapshot });
    await f.deliver();
    await f.deliver(secondary);
    expect(f.a.rows.get(1)?.get(first.reference)?.userEnteredValue).toEqual({
      stringValue: "=1+2",
    });
    expect(f.b.rows.get(4)?.get(second.amount)?.userEnteredValue).toEqual({ numberValue: 200000 });
  });

  it("links only the confirmed ambiguous row and preserves the Finance-owned formula", async () => {
    const f = fixture();
    await f.configure();
    f.a.rows.set(
      5,
      new Map([
        [first.reference, literal("=1+2")],
        [7, formula],
      ])
    );
    f.a.rows.set(
      8,
      new Map([
        [first.reference, literal("=1+2")],
        [7, formula],
      ])
    );
    const plan = await f.service.preview(primary, source);
    expect(plan.state).toBe("match");
    expect(plan.candidates.map(({ row }) => row)).toEqual([6, 9]);
    await expect(
      f.service.publish(primary, source, { action: "append", snapshot: plan.snapshot })
    ).rejects.toThrow();
    const [candidate] = plan.candidates;
    await f.service.publish(primary, source, {
      action: "match",
      snapshot: plan.snapshot,
      candidate: { row: candidate.row, signature: candidate.signature },
    });
    await f.deliver();
    expect(f.a.rows.get(5)?.get(7)).toEqual(formula);
    expect(f.a.rows.get(8)?.get(7)).toEqual(formula);
    expect(f.a.markers).toHaveLength(1);
    expect((await f.service.history(primary, source))[0].outcome).toBe("matched");
    expect((await f.service.preview(primary, source)).state).toBe("published");
  });

  it("recovers a lost write response and preserves identity when a row is sorted or moved", async () => {
    const f = fixture();
    await f.configure();
    const plan = await f.service.preview(primary, source);
    const command = { action: "append", snapshot: plan.snapshot } as const;
    const records = await Promise.all([
      f.service.publish(primary, source, command),
      f.service.publish(primary, source, command),
    ]);
    expect(records[0]).toEqual(records[1]);
    expect(f.outbox.enqueue).toHaveBeenCalledTimes(1);
    f.loseReply();
    await f.deliver();
    const row = f.a.rows.get(1)!;
    f.a.rows.delete(1);
    f.a.rows.set(20, row);
    f.a.markers[0].row = 20;
    expect((await f.service.preview(primary, source)).state).toBe("published");
    expect(f.a.markers).toHaveLength(1);
    expect(f.write).toHaveBeenCalledTimes(1);
  });

  it("reports protected cells, moved headers, changed source facts and missing rows", async () => {
    const f = fixture();
    await f.configure();
    f.a.protected = [{ startRowIndex: 1, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 1 }];
    const plan = await f.service.preview(primary, source);
    await f.service.publish(primary, source, { action: "append", snapshot: plan.snapshot });
    await f.deliver();
    expect((await f.service.history(primary, source))[0]).toMatchObject({
      outcome: "failed",
      error: "protected",
    });
    expect(f.write).not.toHaveBeenCalled();
    f.a.protected = [];
    await f.service.publish(primary, source, { action: "append", snapshot: plan.snapshot });
    await f.deliver();
    f.facts.get(primary.workspaceId)!.minor = 2345;
    const corrected = await f.service.preview(primary, source);
    expect(corrected.state).toBe("corrected");
    await f.service.publish(primary, source, {
      action: "correction",
      snapshot: corrected.snapshot,
    });
    await f.deliver();
    expect(f.a.markers).toHaveLength(2);
    expect(f.a.rows.get(2)?.get(first.amount)?.effectiveValue).toEqual({ numberValue: 123.45 });
    f.a.markers = [];
    expect((await f.service.preview(primary, source)).state).toBe("missing");
    f.a.rows.get(0)?.set(first.type, literal("Moved header"));
    await expect(f.service.preview(primary, source)).rejects.toMatchObject({
      code: "configuration",
    });
  });

  it("uses a single atomic Sheets batch and sets formula-like input using stringValue", async () => {
    const fetch = vi.fn(async (): Promise<Response> => Response.json({ replies: [] }));
    vi.stubGlobal("fetch", fetch);
    try {
      await new GoogleSheetsClient().write(
        "synthetic-oauth-token",
        { workbookId: "workbook", tabId: 10 },
        {
          row: 1,
          rowCount: 100,
          marker: "fake-marker",
          metadataId: 24,
          insert: [
            { column: 0, value: "=1+2" },
            { column: 4, value: 46387, date: true },
          ],
        }
      );
      const call = (fetch.mock.calls as unknown as Array<[string, RequestInit]>)[0];
      expect(call[0]).toContain("sheets.googleapis.com/v4/spreadsheets/workbook:batchUpdate");
      const { requests } = JSON.parse(String(call[1].body));
      expect(requests).toHaveLength(4);
      expect(requests[1].updateCells.rows[0].values[0].userEnteredValue).toEqual({
        stringValue: "=1+2",
      });
      expect(requests[2].updateCells.rows[0].values[0].userEnteredFormat.numberFormat.type).toBe(
        "DATE"
      );
      expect(
        requests[3].createDeveloperMetadata.developerMetadata.location.dimensionRange.startIndex
      ).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
