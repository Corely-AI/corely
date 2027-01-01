import { isOk, type TransactionContext } from "@corely/kernel";
import { expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { CoachingSessionRecord } from "../../domain/coaching.types";
import { GenerateCoachingExportBundleUseCase } from "./generate-coaching-export-bundle.usecase";

type Deps = ConstructorParameters<typeof GenerateCoachingExportBundleUseCase>[0];
type Engagement = NonNullable<Awaited<ReturnType<Deps["repo"]["findEngagementById"]>>>;
type Bundle = NonNullable<Awaited<ReturnType<Deps["repo"]["findLatestArtifactBundle"]>>>;

it.each([
  ["ready", "2027-01-10T09:00:00.000Z"],
  ["pending", "2027-01-20T09:00:00.000Z"],
])("returns a %s export when a session last changed on %s", async (status, changedAt) => {
  const deps = {
    logger: mock<Deps["logger"]>(),
    repo: mock<Deps["repo"]>(),
    idGenerator: mock<Deps["idGenerator"]>(),
    clock: { now: () => new Date("2027-01-21T09:00:00.000Z") },
    audit: mock<Deps["audit"]>(),
    outbox: mock<Deps["outbox"]>(),
    idempotency: mock<Deps["idempotency"]>(),
    uow: mock<Deps["uow"]>(),
  };
  deps.uow.withinTransaction.mockImplementation((run) => run({} as TransactionContext));
  deps.repo.findEngagementById.mockResolvedValue({
    id: "engagement",
    coachUserId: "coach",
  } as Engagement);
  deps.repo.findLatestArtifactBundle.mockResolvedValue({
    status: "ready",
    documentId: "document",
    completedAt: new Date("2027-01-15T09:00:00.000Z"),
  } as Bundle);
  deps.repo.listEngagementSessions.mockResolvedValue([
    { updatedAt: new Date(changedAt) },
  ] as CoachingSessionRecord[]);

  const result = await new GenerateCoachingExportBundleUseCase(deps).execute(
    { engagementId: "engagement" },
    { tenantId: "tenant", workspaceId: "workspace", userId: "coach", roles: [] }
  );
  expect(isOk(result) && result.value.status).toBe(status);
  expect(deps.outbox.enqueue).toHaveBeenCalledTimes(status === "ready" ? 0 : 1);
});
