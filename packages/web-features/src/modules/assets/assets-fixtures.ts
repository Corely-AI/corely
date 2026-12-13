import { vi } from "vitest";
import type {
  CustodyAssignmentView,
  CustodyList,
  EquipmentCustody,
  EquipmentHistory,
  EquipmentList,
  EquipmentView,
  FollowUpItem,
  FollowUpList,
} from "@corely/contracts";
import type { AssetsClient } from "./assets-client";

export const equipmentId = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const userId = "user-manager";

export const equipmentView = (overrides: Partial<EquipmentView> = {}): EquipmentView => ({
  id: equipmentId,
  version: 2,
  assetTag: "LT-0042",
  serialNumber: "SN-55A",
  name: "Laptop 14",
  category: "Laptops",
  description: null,
  location: "Berlin office",
  condition: "GOOD",
  status: "IN_SERVICE",
  warrantyStartDate: "2026-01-01",
  warrantyEndDate: "2028-12-31",
  warrantyNote: null,
  documents: [
    {
      documentId: "equipment-private-1",
      filename: "warranty.pdf",
      contentType: "application/pdf",
      sizeBytes: 2048,
      createdAt: "2026-12-10T09:00:00.000Z",
    },
  ],
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
  archivedAt: null,
  held: false,
  access: { canManage: true, canReadCustody: false, canManageCustody: false },
  ...overrides,
});

export const equipmentList = (overrides: Partial<EquipmentList> = {}): EquipmentList => {
  const { access: _access, held: _held, ...laptop } = equipmentView();
  return {
    items: [
      laptop,
      {
        ...laptop,
        id: "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
        assetTag: "TOOL-7",
        serialNumber: null,
        name: "Cordless drill",
        category: null,
        location: null,
        condition: "DAMAGED",
        status: "IN_REPAIR",
        warrantyStartDate: null,
        warrantyEndDate: null,
        documents: [],
      },
    ],
    page: 1,
    pageSize: 25,
    total: 2,
    access: { canManage: true, canReadCustody: false, canManageCustody: false },
    ...overrides,
  };
};

export const equipmentHistory = (): EquipmentHistory => ({
  items: [
    {
      equipmentId,
      version: 2,
      kind: "UPDATED",
      at: "2026-12-10T09:00:00.000Z",
      actorUserId: "someone-else",
      changes: [
        { field: "condition", from: "NEW", to: "GOOD" },
        { field: "location", from: null, to: "Berlin office" },
      ],
      documentId: null,
    },
    {
      equipmentId,
      version: 1,
      kind: "CREATED",
      at: "2026-12-01T09:00:00.000Z",
      actorUserId: userId,
      changes: [],
      documentId: null,
    },
  ],
});

export const assignmentId = "8f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
export const custodyView = (
  overrides: Partial<CustodyAssignmentView> = {}
): CustodyAssignmentView => ({
  id: assignmentId,
  version: 1,
  equipmentId,
  staffId: "staff-lena",
  status: "ACTIVE",
  assignedAt: "2026-12-10T09:00:00.000Z",
  conditionAtHandover: "GOOD",
  expectedReturnDate: "2027-01-31",
  requestId: null,
  note: null,
  handedOverFromId: null,
  acknowledgedAt: null,
  returnedAt: null,
  conditionAtReturn: null,
  returnNote: null,
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
  custodian: { staffId: "staff-lena", displayName: "Lena", departed: false },
  equipment: { id: equipmentId, assetTag: "LT-0042", name: "Laptop 14", archivedAt: null },
  mine: false,
  ...overrides,
});
export const equipmentCustody = (overrides: Partial<EquipmentCustody> = {}): EquipmentCustody => ({
  current: null,
  past: [],
  access: { canManage: true },
  ...overrides,
});
export const custodyList = (overrides: Partial<CustodyList> = {}): CustodyList => ({
  items: [custodyView()],
  page: 1,
  pageSize: 25,
  total: 1,
  outstandingFromDeparted: 0,
  access: { canManage: true },
  ...overrides,
});

export const followUpItem = (overrides: Partial<FollowUpItem> = {}): FollowUpItem => ({
  kind: "RETURN",
  equipment: { id: equipmentId, assetTag: "LT-0042", name: "Laptop 14", archivedAt: null },
  dueDate: "2026-12-10",
  overdue: true,
  source: {
    recordType: "custody-assignment",
    recordId: assignmentId,
    field: "expectedReturnDate",
    recordedAt: "2026-12-01T09:00:00.000Z",
  },
  custodian: { staffId: "staff-lena", displayName: "Lena", departed: false },
  reminder: null,
  canRemind: true,
  canCancel: false,
  ...overrides,
});
export const followUpList = (overrides: Partial<FollowUpList> = {}): FollowUpList => ({
  items: [followUpItem()],
  page: 1,
  pageSize: 25,
  total: 1,
  asOf: "2026-12-12",
  access: { canReadCustody: true, canUseTasks: true },
  ...overrides,
});

export function mockClient(overrides: Partial<AssetsClient> = {}): AssetsClient {
  return {
    list: vi.fn(async () => equipmentList()),
    lookup: vi.fn(async () => ({ match: null, matchedOn: null })),
    detail: vi.fn(async () => equipmentView()),
    history: vi.fn(async () => equipmentHistory()),
    command: vi.fn(async () => equipmentView()),
    downloadDocument: vi.fn(async () => new Blob(["x"])),
    custody: vi.fn(async () => equipmentCustody()),
    custodyCommand: vi.fn(async () => equipmentCustody()),
    staffOptions: vi.fn(async () => ({
      items: [
        { staffId: "staff-ben", displayName: "Ben" },
        { staffId: "staff-lena", displayName: "Lena" },
      ],
    })),
    custodyList: vi.fn(async () => custodyList()),
    myCustody: vi.fn(async () => ({ staffLinked: true, items: [custodyView({ mine: true })] })),
    acknowledge: vi.fn(async () => ({ staffLinked: true, items: [] })),
    followUps: vi.fn(async () => followUpList()),
    followUpsCsv: vi.fn(async () => new Blob(["x"])),
    reminderCommand: vi.fn<AssetsClient["reminderCommand"]>(async () => ({
      reminder: { version: 1, status: "TASK_CREATED", remindOn: "2026-12-12", taskId: null },
    })),
    returnChecklist: vi.fn<AssetsClient["returnChecklist"]>(async () => ({
      equipment: { id: equipmentId, assetTag: "LT-0042", name: "Laptop 14", archivedAt: null },
      custodian: { staffId: "staff-lena", displayName: "Lena", departed: false },
      assignedAt: "2026-12-01T09:00:00.000Z",
      expectedReturnDate: "2026-12-10",
      steps: [
        { code: "CHECK_IDENTIFIERS", assetTag: "LT-0042", serialNumber: "SN-55A" },
        { code: "COMPARE_CONDITION", conditionAtHandover: "GOOD" },
        { code: "RECORD_RETURN" },
      ],
      sources: [],
      preparedAt: "2026-12-12T09:00:00.000Z",
    })),
    purchaseReference: vi.fn<AssetsClient["purchaseReference"]>(async () => ({
      status: "none",
      version: 0,
    })),
    setPurchaseReference: vi.fn<AssetsClient["setPurchaseReference"]>(async () => ({
      status: "none",
      version: 1,
    })),
    ...overrides,
  };
}
