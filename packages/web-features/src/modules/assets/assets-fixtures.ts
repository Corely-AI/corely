import { vi } from "vitest";
import type { EquipmentHistory, EquipmentList, EquipmentView } from "@corely/contracts";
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
  access: { canManage: true },
  ...overrides,
});

export const equipmentList = (overrides: Partial<EquipmentList> = {}): EquipmentList => {
  const { access: _access, ...laptop } = equipmentView();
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
    access: { canManage: true },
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

export function mockClient(overrides: Partial<AssetsClient> = {}): AssetsClient {
  return {
    list: vi.fn(async () => equipmentList()),
    lookup: vi.fn(async () => ({ match: null, matchedOn: null })),
    detail: vi.fn(async () => equipmentView()),
    history: vi.fn(async () => equipmentHistory()),
    command: vi.fn(async () => equipmentView()),
    downloadDocument: vi.fn(async () => new Blob(["x"])),
    ...overrides,
  };
}
