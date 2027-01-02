import { vi } from "vitest";
import type {
  TrainingPathList,
  TrainingPathView,
  TrainingProcedureOptions,
} from "@corely/contracts";
import type { LearningClient } from "./learning-client";

export const pathId = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const ownerId = "user-owner";
export const procedureId = "9a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const procedureStepId = "1a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const linkStepId = "2a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

const summary = {
  id: pathId,
  version: 3,
  name: "Opening the shop",
  description: "What new staff need before their first shift.",
  ownerUserId: ownerId,
  ownerName: "Olivia Owner",
  status: "draft",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
  publishedAt: null,
  archivedAt: null,
} satisfies Partial<TrainingPathView>;

export const pathView = (overrides: Partial<TrainingPathView> = {}): TrainingPathView => ({
  ...summary,
  steps: [
    {
      id: procedureStepId,
      kind: "procedure",
      procedureId,
      available: true,
      title: "Open the till",
      procedureVersion: 4,
    },
    {
      id: linkStepId,
      kind: "link",
      title: "Fire safety video",
      url: "https://example.com/fire-safety",
    },
  ],
  access: { canManage: true },
  ...overrides,
});

export const pathList = (overrides: Partial<TrainingPathList> = {}): TrainingPathList => ({
  items: [
    { ...summary, stepCount: 2 },
    {
      ...summary,
      id: "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      name: "Closing checklist",
      description: null,
      ownerName: null,
      status: "published",
      publishedAt: "2026-12-11T09:00:00.000Z",
      stepCount: 1,
    },
  ],
  page: 1,
  pageSize: 25,
  total: 2,
  access: { canManage: true },
  ...overrides,
});

export const procedureOptions = (
  overrides: Partial<TrainingProcedureOptions> = {}
): TrainingProcedureOptions => ({
  knowledgeAvailable: true,
  items: [
    { procedureId, title: "Open the till", procedureVersion: 4 },
    {
      procedureId: "8b1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      title: "Count the float",
      procedureVersion: 1,
    },
  ],
  limited: false,
  ...overrides,
});

export function mockClient(overrides: Partial<LearningClient> = {}): LearningClient {
  return {
    listPaths: vi.fn(async () => pathList()),
    path: vi.fn(async () => pathView()),
    procedureOptions: vi.fn(async () => procedureOptions()),
    pathCommand: vi.fn(async () => pathView()),
    ...overrides,
  };
}

/** A failure shaped like the API client's HTTP error. */
export const apiFailure = (status: number, code?: string) => ({
  status,
  ...(code ? { body: { code } } : {}),
});
