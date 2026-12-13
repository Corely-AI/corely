import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { assetsFixture, assetsTestDatabase, type AssetsFixture } from "./assets-fixture";

const url = assetsTestDatabase();
const pdf = (text = "warranty") => Buffer.from(`%PDF-1.4 ${text}`).toString("base64");

describe.skipIf(!url)(
  "Equipment register against disposable PostgreSQL",
  { timeout: 60000 },
  () => {
    let prisma: PrismaService;
    let f: AssetsFixture;
    let counter = 0;
    const input = (overrides: object = {}) => ({
      assetTag: `LT-${String(++counter).padStart(4, "0")}`,
      name: "Laptop 14",
      ...overrides,
    });
    const create = async (overrides: object = {}, options: object = {}) => {
      const response = await f.send("post", "", { body: input(overrides), ...options });
      expect(response.status).toBe(201);
      return response.body as {
        id: string;
        version: number;
        assetTag: string;
        documents: { documentId: string }[];
      };
    };
    const fields = (record: object, overrides: object = {}) => {
      const {
        id: _id,
        access: _access,
        held: _held,
        documents: _documents,
        ...rest
      } = record as Record<string, unknown>;
      const { createdAt: _c, updatedAt: _u, archivedAt: _a, ...editable } = rest;
      return { ...editable, ...overrides };
    };

    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      prisma = new PrismaService();
      await prisma.$connect();
      f = await assetsFixture(prisma);
    });
    afterAll(async () => {
      await f?.cleanup();
      await prisma?.$disconnect();
    });

    it("registers, lists, looks up by a hand-typed identifier and keeps change history", async () => {
      const laptop = await create({
        assetTag: "REG-0042",
        serialNumber: "SN 55/A",
        location: "Berlin office",
        warrantyStartDate: "2026-01-01",
        warrantyEndDate: "2028-12-31",
      });
      expect(laptop).toMatchObject({
        version: 1,
        condition: "GOOD",
        status: "IN_SERVICE",
        documents: [],
        archivedAt: null,
        access: { canManage: true },
      });

      const list = await f.send("get", "?q=reg0042");
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({ total: 1, page: 1, access: { canManage: true } });
      expect(list.body.items[0].id).toBe(laptop.id);

      for (const [identifier, matchedOn] of [
        ["reg 0042", "assetTag"],
        ["sn-55a", "serialNumber"],
      ]) {
        const lookup = await f.send("get", `/lookup?identifier=${encodeURIComponent(identifier)}`);
        expect(lookup.body).toMatchObject({ match: { id: laptop.id }, matchedOn });
      }
      expect((await f.send("get", "/lookup?identifier=NOPE-1")).body).toEqual({
        match: null,
        matchedOn: null,
      });

      const updated = await f.send("patch", `/${laptop.id}`, {
        body: fields(laptop, {
          condition: "DAMAGED",
          location: "Repair shelf",
          status: "IN_REPAIR",
        }),
      });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ version: 2, condition: "DAMAGED" });

      const history = await f.send("get", `/${laptop.id}/history`);
      expect(history.body.items.map((entry: { kind: string }) => entry.kind)).toEqual([
        "UPDATED",
        "CREATED",
      ]);
      expect(history.body.items[0]).toMatchObject({
        version: 2,
        actorUserId: f.users.manager,
        changes: [
          { field: "location", from: "Berlin office", to: "Repair shelf" },
          { field: "condition", from: "GOOD", to: "DAMAGED" },
          { field: "status", from: "IN_SERVICE", to: "IN_REPAIR" },
        ],
      });
      const audits = await prisma.auditLog.findMany({
        where: { tenantId: f.tenantA, entityId: laptop.id },
        orderBy: { createdAt: "asc" },
      });
      expect(audits.map((row) => row.action)).toEqual([
        "assets.equipment.created",
        "assets.equipment.updated",
      ]);
      // Audit metadata names changed fields but never carries their free-text values.
      expect(JSON.stringify(audits)).not.toContain("Repair shelf");
    });

    it("rejects duplicate tags and serial numbers within a workspace only", async () => {
      const first = await create({ assetTag: "DUP-1", serialNumber: "S-100" });
      const sameTag = await f.send("post", "", { body: input({ assetTag: "dup 1" }) });
      expect(sameTag.status).toBe(409);
      expect(sameTag.body.code).toBe("Assets:DUPLICATE_ASSET_TAG");
      const sameSerial = await f.send("post", "", { body: input({ serialNumber: "s100" }) });
      expect(sameSerial.status).toBe(409);
      expect(sameSerial.body.code).toBe("Assets:DUPLICATE_SERIAL_NUMBER");

      // Another workspace of the tenant and another tenant may reuse the identifier.
      expect(
        (
          await f.send("post", "", {
            body: input({ assetTag: "DUP-1" }),
            workspaceId: f.workspaceA2,
          })
        ).status
      ).toBe(201);
      expect(
        (await f.send("post", "", { body: input({ assetTag: "DUP-1" }), actor: "outsider" })).status
      ).toBe(201);

      // Renaming onto a taken tag is refused; renaming away frees the old tag.
      const second = await create({ assetTag: "DUP-2" });
      const clash = await f.send("patch", `/${second.id}`, {
        body: fields(second, { assetTag: "DUP-1" }),
      });
      expect(clash.status).toBe(409);
      const renamed = await f.send("patch", `/${first.id}`, {
        body: fields(first, { assetTag: "DUP-9" }),
      });
      expect(renamed.status).toBe(200);
      expect((await f.send("post", "", { body: input({ assetTag: "DUP-1" }) })).status).toBe(201);

      // An archived record still holds its identifiers.
      const archived = await f.send("post", `/${second.id}/archive`, {
        body: { version: second.version },
      });
      expect(archived.status).toBe(201);
      expect((await f.send("post", "", { body: input({ assetTag: "DUP-2" }) })).status).toBe(409);
    });

    it("requires a kind when the tag and serial number belong to different records", async () => {
      const tag = await create({ assetTag: "SHARED-55" });
      const serial = await create({ serialNumber: "Shared 55" });
      const path = "/lookup?identifier=shared55";
      const ambiguous = await f.send("get", path);
      expect(ambiguous.status).toBe(409);
      expect(ambiguous.body.code).toBe("Assets:AMBIGUOUS_IDENTIFIER");
      expect((await f.send("get", path + "&kind=assetTag")).body).toMatchObject({
        match: { id: tag.id },
        matchedOn: "assetTag",
      });
      expect((await f.send("get", path + "&kind=serialNumber")).body).toMatchObject({
        match: { id: serial.id },
        matchedOn: "serialNumber",
      });

      await prisma.extKv.updateMany({
        where: {
          tenantId: f.tenantA,
          moduleId: "assets",
          scope: `workspace:${f.workspaceA}:identifiers`,
          key: "assetTag:SHARED55",
        },
        data: { value: { equipmentId: serial.id } },
      });
      expect((await f.send("get", path + "&kind=assetTag")).body).toEqual({
        match: null,
        matchedOn: null,
      });
    });

    it("matches legacy Unicode keys and reserves their canonical equivalent", async () => {
      const record = await create({ assetTag: "ᄀ-ᅡ" });
      const index = {
        tenantId: f.tenantA,
        moduleId: "assets",
        scope: `workspace:${f.workspaceA}:identifiers`,
      };
      expect(
        await prisma.extKv.updateMany({
          where: { ...index, key: "assetTag:가" },
          data: { key: "assetTag:가" },
        })
      ).toEqual({ count: 1 });
      const path = `/lookup?identifier=${encodeURIComponent("가")}`;
      expect((await f.send("get", path)).body).toMatchObject({ match: { id: record.id } });
      expect((await f.send("post", "", { body: input({ assetTag: "가" }) })).status).toBe(409);
      expect(
        (
          await f.send("patch", `/${record.id}`, {
            body: fields(record, { assetTag: "UNI-NEW" }),
          })
        ).status
      ).toBe(200);
      expect(await prisma.extKv.count({ where: { ...index, key: "assetTag:가" } })).toBe(0);
      expect((await f.send("get", path)).body.match).toBeNull();
      await create({ assetTag: "가" });
    });

    it("lets only one of two concurrent registrations take an identifier", async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => f.send("post", "", { body: input({ assetTag: "RACE-1" }) }))
      );
      expect(results.map((response) => response.status).sort()).toEqual([
        201, 409, 409, 409, 409, 409,
      ]);
      expect((await f.send("get", "?q=RACE-1")).body.total).toBe(1);
    });

    it("replays a retried command and refuses a reused key or a stale version", async () => {
      const key = randomUUID();
      const body = input({ assetTag: "RETRY-1" });
      const first = await f.send("post", "", { body, key });
      const second = await f.send("post", "", { body, key });
      expect(second.status).toBe(201);
      expect(second.body.id).toBe(first.body.id);
      expect((await f.send("get", "?q=RETRY-1")).body.total).toBe(1);
      const reused = await f.send("post", "", { body: input({ assetTag: "RETRY-2" }), key });
      expect(reused.status).toBe(409);
      expect(reused.body.code).toBe("Assets:IDEMPOTENCY_KEY_REUSED");
      expect((await f.send("post", "", { body, key: "not a key!" })).status).toBe(400);

      const change = (name: string) =>
        f.send("patch", `/${first.body.id}`, { body: fields(first.body, { name }) });
      const [one, two] = await Promise.all([change("One"), change("Two")]);
      expect([one.status, two.status].sort()).toEqual([200, 409]);
      const stale = one.status === 409 ? one : two;
      expect(stale.body.code).toBe("Assets:STALE_VERSION");
      const latest = one.status === 200 ? one : two;
      const replay = await f.send("post", "", { body, key });
      expect(replay.status).toBe(201);
      expect(replay.body).toEqual(latest.body);
    });

    it("rolls the whole command back when the audit write fails", async () => {
      f.failNextAuditWrite();
      const body = input({ assetTag: "ROLLBACK-1" });
      const key = randomUUID();
      expect((await f.send("post", "", { body, key })).status).toBe(500);
      expect((await f.send("get", "?q=ROLLBACK-1")).body.total).toBe(0);
      // The identifier and the idempotency key are free again.
      expect((await f.send("post", "", { body, key })).status).toBe(201);
    });

    it("archives without deleting, hides archived records by default and restores them", async () => {
      const record = await create({ assetTag: "ARC-1" });
      const archived = await f.send("post", `/${record.id}/archive`, { body: { version: 1 } });
      expect(archived.body.archivedAt).toBeTruthy();
      expect((await f.send("get", "?q=ARC-1")).body.total).toBe(0);
      expect((await f.send("get", "?q=ARC-1&archived=archived")).body.total).toBe(1);
      expect((await f.send("get", `/${record.id}`)).status).toBe(200);
      expect((await f.send("get", "/lookup?identifier=ARC-1")).body.match.id).toBe(record.id);
      const blocked = await f.send("patch", `/${record.id}`, {
        body: fields(archived.body, { name: "Changed" }),
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe("Assets:EQUIPMENT_ARCHIVED");
      const restored = await f.send("post", `/${record.id}/restore`, { body: { version: 2 } });
      expect(restored.body).toMatchObject({ version: 3, archivedAt: null });
      const history = await f.send("get", `/${record.id}/history`);
      expect(history.body.items.map((entry: { kind: string }) => entry.kind)).toEqual([
        "RESTORED",
        "ARCHIVED",
        "CREATED",
      ]);
    });

    it("rejects invalid input and fields outside the register", async () => {
      for (const body of [
        { name: "No tag" },
        { assetTag: "--", name: "Bad tag" },
        input({ warrantyStartDate: "2027-02-01", warrantyEndDate: "2027-01-01" }),
        input({ warrantyEndDate: "2027-02-30" }),
        input({ purchasePrice: 1200 }),
        input({ quantity: 5 }),
        input({ condition: "EXCELLENT" }),
      ]) {
        expect((await f.send("post", "", { body })).status).toBe(400);
      }
      expect((await f.send("get", "?pageSize=1000")).status).toBe(400);
    });

    it("separates read from manage and refuses users without Assets permissions", async () => {
      const record = await create({ assetTag: "PERM-1" });
      const viewed = await f.send("get", `/${record.id}`, { actor: "viewer" });
      expect(viewed.status).toBe(200);
      expect(viewed.body.access).toEqual({
        canManage: false,
        canReadCustody: false,
        canManageCustody: false,
      });
      expect((await f.send("get", "", { actor: "viewer" })).body.access).toEqual(
        viewed.body.access
      );
      const attempts = (actor: "viewer" | "writerOnly" | "bystander") => [
        f.send("post", "", { actor, body: input() }),
        f.send("patch", `/${record.id}`, { actor, body: fields(record, { name: "x" }) }),
        f.send("post", `/${record.id}/archive`, { actor, body: { version: 1 } }),
        f.send("post", `/${record.id}/documents`, {
          actor,
          body: { version: 1, filename: "w.pdf", contentType: "application/pdf", base64: pdf() },
        }),
      ];
      for (const actor of ["viewer", "writerOnly", "bystander"] as const) {
        for (const response of await Promise.all(attempts(actor))) {
          expect(response.status).toBe(403);
        }
      }
      for (const actor of ["writerOnly", "bystander"] as const) {
        for (const path of [
          "",
          `/${record.id}`,
          `/${record.id}/history`,
          "/lookup?identifier=PERM-1",
        ]) {
          expect((await f.send("get", path, { actor })).status).toBe(403);
        }
      }
      expect((await f.send("get", "").set("Authorization", "Bearer nobody")).status).toBe(401);
    });

    it("isolates workspaces and tenants", async () => {
      const record = await create({ assetTag: "ISO-1" });
      for (const options of [{ workspaceId: f.workspaceA2 }, { actor: "outsider" as const }]) {
        expect((await f.send("get", `/${record.id}`, options)).status).toBe(404);
        expect((await f.send("get", `/${record.id}/history`, options)).status).toBe(404);
        expect((await f.send("get", "?q=ISO-1", options)).body.total).toBe(0);
        expect((await f.send("get", "/lookup?identifier=ISO-1", options)).body.match).toBeNull();
        expect(
          (
            await f.send("patch", `/${record.id}`, {
              ...options,
              body: fields(record, { name: "x" }),
            })
          ).status
        ).toBe(404);
        expect(
          (await f.send("post", `/${record.id}/archive`, { ...options, body: { version: 1 } }))
            .status
        ).toBe(404);
      }
      // A workspace the caller is not a member of is refused before any lookup.
      expect((await f.send("get", "", { workspaceId: f.workspaceB })).status).toBe(403);
      expect((await f.send("get", `/${record.id}`)).body.name).toBe("Laptop 14");
    });

    it("keeps private documents with the record and re-authorizes every download", async () => {
      const record = await create({ assetTag: "DOC-1" });
      const upload = (body: object, options: object = {}) =>
        f.send("post", `/${record.id}/documents`, { body, ...options });
      const valid = {
        version: 1,
        filename: "warranty.pdf",
        contentType: "application/pdf",
        base64: pdf(),
      };
      for (const body of [
        { ...valid, contentType: "image/png" },
        { ...valid, contentType: "text/html" },
        { ...valid, filename: "../x.pdf" },
        { ...valid, base64: Buffer.alloc(1024 * 1024 + 1, 1).toString("base64") },
      ]) {
        expect((await upload(body)).status).toBe(400);
      }
      const key = randomUUID();
      const added = await upload(valid, { key });
      expect(added.status).toBe(201);
      expect(added.body).toMatchObject({ version: 2 });
      expect(added.body.documents).toHaveLength(1);
      // A retried upload does not store a second file.
      expect((await upload(valid, { key })).body.documents).toHaveLength(1);
      const documentId = added.body.documents[0].documentId as string;
      expect(documentId.startsWith("equipment-private-")).toBe(true);

      const path = `/${record.id}/documents/${documentId}`;
      const download = await f.send("get", path, { actor: "viewer" });
      expect(download.status).toBe(200);
      expect(download.headers["content-disposition"]).toContain("warranty.pdf");
      expect(download.headers["x-content-type-options"]).toBe("nosniff");
      expect(download.headers["cache-control"]).toContain("no-store");
      const { roleId } = await prisma.membership.findFirstOrThrow({
        where: { tenantId: f.tenantA, userId: f.users.viewer },
      });
      const grant = { tenantId: f.tenantA, roleId, permissionKey: "assets.equipment.read" };
      expect(await prisma.rolePermissionGrant.deleteMany({ where: grant })).toEqual({ count: 1 });
      try {
        expect((await f.send("get", path, { actor: "viewer" })).status).toBe(403);
      } finally {
        await prisma.rolePermissionGrant.create({ data: { ...grant, effect: "ALLOW" } });
      }
      expect((await f.send("get", path, { actor: "bystander" })).status).toBe(403);
      expect((await f.send("get", path, { workspaceId: f.workspaceA2 })).status).toBe(404);
      expect((await f.send("get", path, { actor: "outsider" })).status).toBe(404);
      // The document id does not open through another equipment record.
      const other = await create({ assetTag: "DOC-2" });
      expect((await f.send("get", `/${other.id}/documents/${documentId}`)).status).toBe(404);

      expect((await f.send("delete", path, { actor: "viewer", body: { version: 2 } })).status).toBe(
        403
      );
      const removed = await f.send("delete", path, { body: { version: 2 } });
      expect(removed.status).toBe(200);
      expect(removed.body.documents).toEqual([]);
      expect((await f.send("get", path)).status).toBe(404);
      const stored = await prisma.document.findUnique({ where: { id: documentId } });
      expect(stored?.archivedAt).toBeTruthy();
      const history = await f.send("get", `/${record.id}/history`);
      expect(history.body.items.slice(0, 2)).toMatchObject([
        { kind: "DOCUMENT_REMOVED", documentId },
        { kind: "DOCUMENT_ADDED", documentId },
      ]);
    });

    it("cleans up a rolled-back upload without removing a committed copy of the same bytes", async () => {
      const record = await create();
      const path = `/${record.id}/documents`;
      const body = {
        version: 1,
        filename: "card.pdf",
        contentType: "application/pdf",
        base64: pdf(),
      };
      const added = await f.send("post", path, { body });
      expect(added.status).toBe(201);
      const documentId = added.body.documents[0].documentId;
      const before = [...f.objectStorage.objects.keys()];
      const key = randomUUID();
      const retry = { body: { ...body, version: 2 }, key };

      f.failNextAuditWrite();
      expect((await f.send("post", path, retry)).status).toBe(500);
      expect([...f.objectStorage.objects.keys()]).toEqual(before);
      const current = await f.send("get", `/${record.id}`);
      expect(current.body.documents).toEqual(added.body.documents);
      expect((await f.send("get", `${path}/${documentId}`)).status).toBe(200);
      const retried = await f.send("post", path, retry);
      expect(retried.status).toBe(201);
      expect(retried.body.documents).toHaveLength(2);
      expect(f.objectStorage.objects.size).toBe(before.length + 1);
    });

    it("refuses every endpoint while the Assets app is disabled for the tenant", async () => {
      const record = await create({ assetTag: "OFF-1" });
      await f.setEnabled(f.tenantA, false);
      try {
        expect((await f.send("get", "")).status).toBe(403);
        expect((await f.send("get", `/${record.id}`)).status).toBe(403);
        expect((await f.send("post", "", { body: input() })).status).toBe(403);
        // Another tenant is unaffected.
        expect((await f.send("get", "", { actor: "outsider" })).status).toBe(200);
      } finally {
        await f.setEnabled(f.tenantA, true);
      }
      expect((await f.send("get", `/${record.id}`)).status).toBe(200);
    });

    it("stores nothing but ext.kv rows under the assets module id", async () => {
      const rows = await prisma.extKv.groupBy({
        by: ["moduleId"],
        where: { tenantId: { in: [f.tenantA, f.tenantB] }, moduleId: "assets" },
        _count: true,
      });
      expect(rows).toHaveLength(1);
      const scopes = await prisma.extKv.findMany({
        where: { tenantId: f.tenantA, moduleId: "assets" },
        select: { scope: true },
        distinct: ["scope"],
      });
      expect(new Set(scopes.map((row) => row.scope.split(":")[2]))).toEqual(
        new Set(["equipment", "identifiers", "history", "replays"])
      );
    });
  }
);
