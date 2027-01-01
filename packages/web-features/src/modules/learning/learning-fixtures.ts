import { vi } from "vitest";
import type {
  MyTraining,
  TrainingAssignOptions,
  TrainingAssignmentList,
  TrainingAssignmentListItem,
  TrainingAssignmentView,
  TrainingPathList,
  TrainingPathView,
  TrainingProcedureOptions,
  TrainingStaff,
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
  reviewerStaffId: null,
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
  reviewer: null,
  access: { canManage: true, canAssign: true },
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
  access: { canManage: true, canAssign: true },
  ...overrides,
});

export const assignmentId = "3a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const lena: TrainingStaff = {
  staffId: "staff-lena",
  displayName: "Lena Example",
  archived: false,
};
export const rita: TrainingStaff = {
  staffId: "staff-rita",
  displayName: "Rita Reviewer",
  archived: false,
};

export const assignmentItem = (
  overrides: Partial<TrainingAssignmentListItem> = {}
): TrainingAssignmentListItem => ({
  id: assignmentId,
  version: 2,
  path: { id: pathId, name: "Opening the shop", status: "published" },
  staff: lena,
  mine: true,
  status: "inProgress",
  dueDate: "2027-01-20",
  overdue: false,
  progress: { done: 1, total: 2 },
  reviewer: null,
  assignedAt: "2027-01-04T10:00:00.000Z",
  completedAt: null,
  ...overrides,
});

/** Lena's own record: the procedure step is done, the link is still open. */
export const assignmentView = (
  overrides: Partial<TrainingAssignmentView> = {}
): TrainingAssignmentView => ({
  ...assignmentItem(),
  assignedBy: { userId: ownerId, name: "Olivia Owner" },
  confirmation: null,
  withdrawnAt: null,
  steps: [
    {
      step: pathView().steps[0],
      done: {
        attestedAt: "2027-01-05T09:30:00.000Z",
        attestedBy: { userId: "user-lena", name: "Lena Example" },
        procedureVersion: 3,
      },
    },
    { step: pathView().steps[1], done: null },
  ],
  followUp: { status: "none", taskId: null },
  access: { canAttest: true, canConfirm: false, canWithdraw: false },
  ...overrides,
});

export const myTraining = (overrides: Partial<MyTraining> = {}): MyTraining => ({
  staffLinked: true,
  items: [assignmentItem()],
  toConfirm: [],
  asOf: "2027-01-06",
  ...overrides,
});

export const recordList = (
  overrides: Partial<TrainingAssignmentList> = {}
): TrainingAssignmentList => ({
  items: [
    assignmentItem({ mine: false, overdue: true, dueDate: "2027-01-02" }),
    assignmentItem({
      id: "4a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      mine: false,
      staff: { staffId: "staff-ben", displayName: "Ben Example", archived: true },
      status: "awaitingConfirmation",
      dueDate: null,
      progress: { done: 2, total: 2 },
      reviewer: rita,
    }),
  ],
  page: 1,
  pageSize: 25,
  total: 2,
  asOf: "2027-01-06",
  access: { canManage: true },
  ...overrides,
});

export const assignOptions = (
  overrides: Partial<TrainingAssignOptions> = {}
): TrainingAssignOptions => ({
  paths: [
    { id: pathId, name: "Opening the shop", stepCount: 2, reviewer: null },
    {
      id: "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      name: "Closing checklist",
      stepCount: 1,
      reviewer: rita,
    },
  ],
  staff: [{ staffId: "staff-ben", displayName: "Ben Example", archived: false }, lena],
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
    staffOptions: vi.fn(async () => ({ items: [lena, rita] })),
    myTraining: vi.fn(async () => myTraining()),
    assignments: vi.fn(async () => recordList()),
    assignment: vi.fn(async () => assignmentView()),
    assignOptions: vi.fn(async () => assignOptions()),
    assign: vi.fn(async () => ({ items: [assignmentItem()], created: 1, existing: 0 })),
    assignmentCommand: vi.fn(async () => assignmentView()),
    pathCommand: vi.fn(async () => pathView()),
    ...overrides,
  };
}

/** A failure shaped like the API client's HTTP error. */
export const apiFailure = (status: number, code?: string) => ({
  status,
  ...(code ? { body: { code } } : {}),
});
