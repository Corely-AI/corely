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

  async function send<T = { id: string; version: number; revision?: number }>(
    method: "POST" | "PATCH",
    path: string,
    data: Record<string, unknown>
  ) {
    const response = await request.fetch(`${apiUrl}${path}`, {
      method,
      headers: { ...buildAuthHeaders(owner), "X-Idempotency-Key": randomUUID() },
      data,
    });
    expect([200, 201], await response.text()).toContain(response.status());
    return (await response.json()) as T;
  }
  const post = (path: string, data: Record<string, unknown>) => send("POST", path, data);
  async function read<T>(path: string) {
    const response = await request.get(`${apiUrl}${path}`, { headers: buildAuthHeaders(owner) });
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()) as T;
  }
  const procedureFields = (title: string) => ({
    title,
    reviewDate: "2027-12-31",
    content: { kind: "page", text: `${title}: follow the posted steps.` },
  });
  /** A page procedure in Knowledge, published unless `publish` is false. */
  async function procedure(title: string, publish = true) {
    const draft = await post("/knowledge", procedureFields(title));
    if (publish) {
      await post(`/knowledge/${draft.id}/publish`, { revision: draft.revision ?? 1 });
    }
    return draft.id;
  }
  const archiveProcedure = async (id: string) => {
    const { revision } = await read<{ revision: number }>(`/knowledge/${id}`);
    await post(`/knowledge/${id}/archive`, { revision });
  };
  /** Edits and publishes again: the published version goes up by one. */
  const republishProcedure = async (id: string, title: string) => {
    const { revision } = await read<{ revision: number }>(`/knowledge/${id}`);
    const edited = await send("PATCH", `/knowledge/${id}`, { ...procedureFields(title), revision });
    await post(`/knowledge/${id}/publish`, { revision: edited.revision ?? revision + 1 });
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
  const archiveStaff = async (id: string) => {
    const { version } = await read<{ version: number }>(`/people/staff/${id}`);
    await post(`/people/staff/${id}/archive`, { version });
  };
  /** Assigns a published path as the training owner and returns each record's id by staff id. */
  const assign = async (pathId: string, staffIds: string[], dueDate: string | null = null) => {
    const result = await send<{ items: { id: string; staff: { staffId: string } }[] }>(
      "POST",
      "/learning/assignments",
      { pathId, staffIds, dueDate }
    );
    return new Map(result.items.map((item) => [item.staff.staffId, item.id]));
  };
  /** Marks steps as done on someone's behalf, as the training owner. */
  const attest = async (assignmentId: string, stepIds: string[]) => {
    for (const stepId of stepIds) {
      const { version, steps } = await read<{
        version: number;
        steps: { step: { id: string; procedureVersion?: number | null } }[];
      }>(`/learning/assignments/${assignmentId}`);
      await post(`/learning/assignments/${assignmentId}/steps/${stepId}/attest`, {
        version,
        procedureVersion:
          steps.find(({ step }) => step.id === stepId)?.step.procedureVersion ?? null,
      });
    }
  };
  /** Runs the outbox now, as the background runner does, so due follow-up tasks are created. */
  const runOutbox = async () => {
    const response = await request.post(`${apiUrl}/internal/background/outbox/run`, {
      data: { limit: 200 },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const path = (data: Record<string, unknown>) =>
    send<{ id: string; version: number; steps: { id: string }[] }>("POST", "/learning/paths", data);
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
    republishProcedure,
    archiveStaff,
    assign,
    attest,
    runOutbox,
    path,
    publishPath,
  };
}
