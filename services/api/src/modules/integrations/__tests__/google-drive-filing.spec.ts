import { randomUUID } from "node:crypto";
import type { ExtKvPort, KvEntry } from "@corely/data";
import type { AuditPort, OutboxPort, TransactionContext, UnitOfWorkPort } from "@corely/kernel";
import { describe, expect, it, vi } from "vitest";
import type { IdempotencyStoragePort } from "../../../shared/ports/idempotency-storage.port";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import {
  DRIVE_FILE_REQUESTED,
  GoogleDriveFilingService,
  driveFilename,
} from "../application/google-drive-filing.service";
import type { GoogleDriveConnection } from "../infrastructure/oauth/google-drive-connection";
import { DriveFilingStore } from "../infrastructure/prisma/drive-filing-store";
import { DriveFailure, GoogleDriveClient } from "../infrastructure/providers/google-drive-client";
import type { DriveSourceReader } from "../public/drive-filing-source";

const primary = {
  tenantId: "test-tenant",
  workspaceId: "primary-workspace",
  userId: "finance-admin",
};
const secondary = { ...primary, workspaceId: "secondary-workspace" };
const approvedBill = { kind: "vendor-bill", id: "approved-bill" } as const;
const bytes = Buffer.from("%PDF-1.7 synthetic original");
const templates = "{year}-{month}-{type}-{reference}-{kind}-{index}";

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
  const store = new DriveFilingStore(kv, uow, {} as IdempotencyStoragePort);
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
  const connections = new Map([
    [primary.workspaceId, randomUUID()],
    [secondary.workspaceId, randomUUID()],
  ]);
  const connection = {
    isConnected: async (scope: typeof primary, identity: string) =>
      connections.get(scope.workspaceId) === identity,
    async grantFor(actor: typeof primary, expected?: string) {
      const identity = connections.get(actor.workspaceId);
      if (!identity || (expected && identity !== expected)) {
        throw new DriveFailure("reconnect");
      }
      return { identity, token: `token-${actor.workspaceId}` };
    },
    async state(scope: typeof primary) {
      return {
        available: true,
        pickerAvailable: true,
        connection: connections.has(scope.workspaceId) ? "connected" : "disconnected",
        account: "test@example.invalid",
      };
    },
  } as unknown as GoogleDriveConnection;
  let revision = "approved-1";
  const source: DriveSourceReader = {
    kind: "vendor-bill",
    async approved() {
      return {
        revision,
        date: "2025-12-31",
        reference: "bill-id",
        files: [
          {
            key: "original",
            kind: "original",
            extension: "pdf",
            read: async () => ({ bytes, contentType: "application/pdf" }),
          },
          {
            key: "summary",
            kind: "bill-summary",
            extension: "pdf",
            read: async () => ({ bytes: Buffer.from("summary"), contentType: "application/pdf" }),
          },
        ],
      };
    },
  };
  const sent = new Map<string, { folderId: string; bytes: Buffer; name: string }>();
  let interrupted = false;
  const reserveId = vi.fn(async () => randomUUID());
  const drive = {
    folder: vi.fn(async (_: string, id: string) => {
      if (id === "denied") {
        throw new DriveFailure("folder-unavailable");
      }
      return { id, name: "Synthetic Drive folder", sharedDrive: id === "shared" };
    }),
    reserveId,
    put: vi.fn(
      async (_: string, input: { id: string; folderId: string; bytes: Buffer; name: string }) => {
        sent.set(input.id, input);
        if (interrupted) {
          interrupted = false;
          throw new DriveFailure("provider-unavailable");
        }
      }
    ),
    verify: vi.fn(async () => {
      throw new DriveFailure("file-moved");
    }),
  };
  const events = vi.fn<OutboxPort["enqueue"]>(async () => {});
  const outbox: OutboxPort = { enqueue: events };
  const audit: AuditPort = { log: vi.fn(async () => {}) };
  const service = new GoogleDriveFilingService(
    store,
    authorization,
    entitlements,
    connection,
    drive as unknown as GoogleDriveClient,
    [source],
    audit,
    outbox
  );

  return {
    service,
    sent,
    reserveId,
    events,
    permissions,
    connections,
    changeRevision: () => {
      revision = "approved-2";
    },
    loseUploadResponse: () => {
      interrupted = true;
    },
    configure: (actor = primary, folder = "shared", mode: "manual" | "on-approval" = "manual") =>
      service.configure(actor, {
        expectedRevision: null,
        folderId: folder,
        mode,
        confirmAutomatic: mode === "on-approval",
        template: templates,
      }),
    async request(actor = primary, parts = ["original"]) {
      const preview = await service.preview(actor, approvedBill);
      return service.request(actor, approvedBill, {
        revision: preview.revision,
        destinationRevision: preview.destinationRevision,
        files: parts,
      });
    },
  };
}

describe("Google Drive filing", () => {
  it("uses the source year and rejects unknown tokens or path separators", () => {
    const source = { date: "2025-12-31", reference: "bill-id" };
    expect(driveFilename(templates, approvedBill, source, 1, "original", "pdf")).toBe(
      "2025-12-vendor-bill-bill-id-original-1.pdf"
    );
    expect(
      driveFilename(
        templates,
        approvedBill,
        { ...source, date: "2026-01-01" },
        1,
        "original",
        "pdf"
      )
    ).toBe("2026-01-vendor-bill-bill-id-original-1.pdf");
    expect(() => driveFilename("{employee}", approvedBill, source, 1, "original", "pdf")).toThrow();
    expect(() => driveFilename("../{type}", approvedBill, source, 1, "original", "pdf")).toThrow();
  });

  it("files originals and generated copies separately across differently configured workspaces", async () => {
    const f = fixture();
    await expect(f.configure(primary, "denied")).rejects.toMatchObject({
      code: "folder-unavailable",
    });
    expect((await f.configure()).destination?.folder.sharedDrive).toBe(true);
    await f.configure(secondary, "personal");
    const [original, summary] = await f.request(primary, ["original", "summary"]);
    const [other] = await f.request(secondary);
    expect(await f.request(primary)).toEqual([original]);
    expect(f.events.mock.calls.map(([event]) => event.eventType)).toEqual([
      DRIVE_FILE_REQUESTED,
      DRIVE_FILE_REQUESTED,
      DRIVE_FILE_REQUESTED,
    ]);
    await f.service.deliver(primary, approvedBill, original.id);
    await f.service.deliver(primary, approvedBill, summary.id);
    await f.service.deliver(secondary, approvedBill, other.id);
    const uploaded = [...f.sent.values()];
    expect(uploaded[0]).toMatchObject({ bytes, folderId: "shared" });
    expect(uploaded[1]).toMatchObject({ bytes: Buffer.from("summary"), folderId: "shared" });
    expect(uploaded[2]).toMatchObject({ bytes, folderId: "personal", name: uploaded[0].name });
    expect(await f.service.history(primary, approvedBill)).toHaveLength(2);
    expect(await f.service.history(secondary, approvedBill)).toHaveLength(1);
  });

  it("reuses the reserved file ID after a lost response and checks moved files without copying", async () => {
    const f = fixture();
    await f.configure();
    const [job] = await f.request();
    f.loseUploadResponse();
    await f.service.deliver(primary, approvedBill, job.id);
    expect((await f.service.history(primary, approvedBill))[0]).toMatchObject({ status: "failed" });
    await f.service.retry(primary, approvedBill, job.id);
    await Promise.all([
      f.service.deliver(primary, approvedBill, job.id),
      f.service.deliver(primary, approvedBill, job.id),
    ]);
    expect(f.reserveId).toHaveBeenCalledTimes(1);
    expect(f.sent.size).toBe(1);
    expect((await f.service.history(primary, approvedBill))[0]).toMatchObject({ status: "filed" });
    expect(await f.service.verify(primary, approvedBill, job.id)).toMatchObject({
      status: "failed",
      error: "file-moved",
    });
    expect(f.sent.size).toBe(1);
  });

  it("supersedes queued writes when the selected folder changes", async () => {
    const f = fixture();
    const settings = await f.configure();
    const [old] = await f.request();
    await f.service.configure(primary, {
      expectedRevision: settings.destination!.revision,
      folderId: "replacement",
      mode: "manual",
      confirmAutomatic: false,
      template: templates,
    });
    await f.service.deliver(primary, approvedBill, old.id);
    expect(await f.service.history(primary, approvedBill)).toMatchObject([
      { id: old.id, status: "superseded" },
    ]);
    expect(f.sent.size).toBe(0);
    const [current] = await f.request();
    expect(current.id).not.toBe(old.id);
    await f.service.deliver(primary, approvedBill, current.id);
    expect([...f.sent.values()]).toMatchObject([{ folderId: "replacement" }]);
  });

  it("supersedes corrected revisions, stops disconnected writes and denies unauthorized replay", async () => {
    const f = fixture();
    const configured = await f.configure(primary, "shared", "on-approval");
    const [old] = await f.request();
    f.changeRevision();
    await f.service.deliver(primary, approvedBill, old.id);
    expect((await f.service.history(primary, approvedBill))[0]).toMatchObject({
      status: "superseded",
    });
    await f.service.automatic(primary, approvedBill, new Date("2000-01-01T00:00:00Z"));
    expect(await f.service.history(primary, approvedBill)).toHaveLength(1);
    expect(configured.destination?.mode).toBe("on-approval");
    await f.service.automatic(primary, approvedBill, new Date(Date.now() + 1000));
    const current = (await f.service.history(primary, approvedBill)).find(
      ({ id }) => id !== old.id
    )!;
    f.connections.delete(primary.workspaceId);
    await f.service.deliver(primary, approvedBill, current.id);
    expect(
      (await f.service.history(primary, approvedBill)).find(({ id }) => id === current.id)
    ).toMatchObject({ status: "failed", error: "reconnect" });
    expect(f.sent.size).toBe(0);
    f.permissions.delete("purchasing.write");
    await expect(f.service.retry(primary, approvedBill, current.id)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("validates the shared folder and sends exact bytes in a reserved multipart upload", async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      captured.push({ url, init });
      if (url.includes("/files/destination")) {
        return Response.json({
          id: "destination",
          name: "Drive folder",
          mimeType: "application/vnd.google-apps.folder",
          driveId: "shared",
          capabilities: { canAddChildren: true },
        });
      }
      if (url.includes("/upload/")) {
        return Response.json({ id: "reserved" });
      }
      return Response.json({
        id: "reserved",
        name: "invoice.pdf",
        mimeType: "application/pdf",
        parents: ["destination"],
        appProperties: { corelyFiling: "marker" },
      });
    });
    try {
      await new GoogleDriveClient().put("fake-token", {
        id: "reserved",
        folderId: "destination",
        marker: "marker",
        name: "invoice.pdf",
        contentType: "application/pdf",
        bytes,
      });
      expect(captured).toHaveLength(3);
      expect(captured.every(({ url }) => url.includes("supportsAllDrives=true"))).toBe(true);
      expect(captured[1].url).toContain("ignoreDefaultVisibility=true");
      expect(new Headers(captured[1].init?.headers).get("authorization")).toBe("Bearer fake-token");
      const multipart = Buffer.from(captured[1].init?.body as ArrayBuffer);
      expect(multipart.includes(bytes)).toBe(true);
      expect(multipart.includes(Buffer.from("\r\n\r\n%PDF-1.7"))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
