import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext } from "@playwright/test";
import { seedTestData } from "../../utils/testData.ts";
import { type Actor } from "../assets/assets-fixture.ts";
import { getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders, loginAsSeededUser } from "../helpers/auth.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

/**
 * One tenant with Learning, Knowledge, People and Tasks enabled, a training owner (the tenant
 * owner) and members who may read training paths: one who can also read Knowledge and one who
 * cannot. `member` and `addStaff` add further people for the assignment journeys.
 */
export async function learningFixture(request: APIRequestContext) {
  const seeded = await seedTestData();
  if (!seeded) {
    throw new Error("Test data could not be seeded");
  }
  const tenantId = seeded.tenant.id;
  const workspaceId = seeded.workspace.id;
  const owner = await loginAsSeededUser(request, seeded);
  const prisma = getPrisma();

  // Learning ships disabled. Enabling apps needs a host administrator, so the opt-in is seeded.
  await prisma.tenantFeatureOverride.create({
    data: {
      tenantId,
      featureKey: "app.learning.enabled",
      valueJson: JSON.stringify(true),
      updatedBy: seeded.user.id,
    },
  });
  await prisma.tenantAppInstall.createMany({
    data: ["people", "tasks", "knowledge", "learning"].map((appId) => ({
      tenantId,
      appId,
      enabled: true,
      installedVersion: "1.0.0",
      enabledByUserId: seeded.user.id,
      enabledAt: new Date(),
    })),
    skipDuplicates: true,
  });

  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: seeded.user.id } });
  async function member(name: string, permissionKeys: string[]): Promise<Actor> {
    const role = await prisma.role.create({ data: { tenantId, name: `${name} role` } });
    await prisma.rolePermissionGrant.createMany({
      data: permissionKeys.map((permissionKey) => ({
        tenantId,
        roleId: role.id,
        permissionKey,
        effect: "ALLOW" as const,
      })),
    });
    const email = `${randomUUID()}@example.invalid`;
    const user = await prisma.user.create({
      data: { email, name, passwordHash, status: "ACTIVE" },
    });
    await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    return {
      auth: owner,
      credentials: { email, password: seeded.user.password },
      userId: user.id,
    };
  }

  async function post(path: string, data: Record<string, unknown>) {
    const response = await request.fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { ...buildAuthHeaders(owner), "X-Idempotency-Key": randomUUID() },
      data,
    });
    expect([200, 201], await response.text()).toContain(response.status());
    return (await response.json()) as { id: string; version: number; revision?: number };
  }
  /** A page procedure in Knowledge, published unless `publish` is false. */
  async function procedure(title: string, publish = true) {
    const draft = await post("/knowledge", {
      title,
      reviewDate: "2027-12-31",
      content: { kind: "page", text: `${title}: follow the posted steps.` },
    });
    if (publish) {
      await post(`/knowledge/${draft.id}/publish`, { revision: draft.revision ?? 1 });
    }
    return draft.id;
  }
  const archiveProcedure = async (id: string) => {
    const response = await request.get(`${apiUrl}/knowledge/${id}`, {
      headers: buildAuthHeaders(owner),
    });
    const { revision } = (await response.json()) as { revision: number };
    await post(`/knowledge/${id}/archive`, { revision });
  };
  /** A People staff profile, optionally linked to a member's account and to a manager. */
  const addStaff = async (displayName: string, actor?: Actor, managerStaffId?: string) =>
    (
      await post("/people/staff", {
        displayName,
        accountId: actor?.userId ?? null,
        managerStaffId: managerStaffId ?? null,
      })
    ).id;
  const path = (data: Record<string, unknown>) => post("/learning/paths", data);
  const publishPath = (id: string, version: number) =>
    post(`/learning/paths/${id}/publish`, { version });

  return {
    owner: { auth: owner, credentials: seeded.user, userId: seeded.user.id } satisfies Actor,
    reader: await member("Riley Reader", ["learning.paths.read", "knowledge.read"]),
    readerWithoutKnowledge: await member("Noor Newcomer", ["learning.paths.read"]),
    bystander: await member("Bo Bystander", ["knowledge.read"]),
    member,
    addStaff,
    procedure,
    archiveProcedure,
    path,
    publishPath,
  };
}
