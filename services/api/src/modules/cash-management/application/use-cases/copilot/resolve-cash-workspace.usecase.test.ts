import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResolveCashWorkspaceUseCase } from "./resolve-cash-workspace.usecase";
import { ConflictError } from "@corely/kernel";

describe("ResolveCashWorkspaceUseCase", () => {
  let useCase: ResolveCashWorkspaceUseCase;

  let workspaceRepo: any;
  let unitOfWork: any;
  let agentRunCreate: any;
  let registers: { findRegisterById: ReturnType<typeof vi.fn> };
  let conversations: { isOwned: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();

    workspaceRepo = {
      createWorkspace: vi.fn(),
      findCanonicalWorkspace: vi.fn(),
      findWorkspaceByConversationId: vi.fn(),
      bindRegister: vi.fn(),
    };

    agentRunCreate = vi.fn().mockResolvedValue(undefined);
    unitOfWork = {
      withinTransaction: vi
        .fn()
        .mockImplementation(async (fn: (tx: object) => Promise<unknown>) => fn({})),
    };

    registers = { findRegisterById: vi.fn() };
    conversations = { isOwned: vi.fn(), create: agentRunCreate };

    useCase = new ResolveCashWorkspaceUseCase(workspaceRepo, unitOfWork, registers, conversations);
  });

  it("creates a new workspace and conversation atomically", async () => {
    registers.findRegisterById.mockResolvedValue({ id: "reg-1" });
    workspaceRepo.createWorkspace.mockResolvedValue({
      id: "ws-1",
      conversationId: "conv-1",
      registerId: "reg-1",
      type: "GENERAL_HELP",
    });

    const result = await useCase.execute(
      { type: "GENERAL_HELP", registerId: "reg-1" },
      { tenantId: "tenant-1", workspaceId: "ws-1", userId: "user-1" }
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.workspace.registerId).toBe("reg-1");
    }
    expect(agentRunCreate).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "ws-1", userId: "user-1" }),
      expect.any(Object)
    );
    expect(workspaceRepo.createWorkspace.mock.calls[0][1]).toBe(agentRunCreate.mock.calls[0][1]);
  });

  it("returns existing workspace idempotently for same conversationId and registerId", async () => {
    registers.findRegisterById.mockResolvedValue({ id: "reg-1" });
    conversations.isOwned.mockResolvedValue(true);
    workspaceRepo.findWorkspaceByConversationId.mockResolvedValue({
      id: "ws-1",
      conversationId: "conv-1",
      registerId: "reg-1",
      type: "GENERAL_HELP",
    });

    const result = await useCase.execute(
      { type: "GENERAL_HELP", conversationId: "conv-1", registerId: "reg-1" },
      { tenantId: "tenant-1", workspaceId: "ws-1", userId: "user-1" }
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.workspace.registerId).toBe("reg-1");
    }
    expect(workspaceRepo.createWorkspace).not.toHaveBeenCalled();
  });

  it("returns ConflictError when attempting to rebind conversation to a different register", async () => {
    registers.findRegisterById.mockResolvedValue({ id: "reg-2" });
    conversations.isOwned.mockResolvedValue(true);
    workspaceRepo.findWorkspaceByConversationId.mockResolvedValue({
      id: "ws-1",
      conversationId: "conv-1",
      registerId: "reg-1",
      type: "GENERAL_HELP",
    });

    const result = await useCase.execute(
      { type: "GENERAL_HELP", conversationId: "conv-1", registerId: "reg-2" },
      { tenantId: "tenant-1", workspaceId: "ws-1", userId: "user-1" }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(ConflictError);
    }
  });

  it("rejects binding a conversation that is not owned in the Copilot workspace scope", async () => {
    registers.findRegisterById.mockResolvedValue({ id: "reg-1" });
    conversations.isOwned.mockResolvedValue(false);

    const result = await useCase.execute(
      { type: "GENERAL_HELP", conversationId: "other-users-conversation", registerId: "reg-1" },
      { tenantId: "tenant-1", workspaceId: "ws-1", userId: "user-1" }
    );

    expect(result.ok).toBe(false);
    expect(workspaceRepo.createWorkspace).not.toHaveBeenCalled();
    expect(unitOfWork.withinTransaction).not.toHaveBeenCalled();
    expect(conversations.isOwned).toHaveBeenCalledWith(
      "other-users-conversation",
      "ws-1",
      "user-1"
    );
  });

  it("returns the canonical workspace after a concurrent create conflict", async () => {
    registers.findRegisterById.mockResolvedValue({ id: "reg-1" });
    unitOfWork.withinTransaction.mockRejectedValue({ code: "P2002" });
    workspaceRepo.findCanonicalWorkspace.mockResolvedValue({
      id: "ws-existing",
      conversationId: "conv-existing",
      registerId: "reg-1",
      type: "DAILY_CASH_DAY",
    });

    const result = await useCase.execute(
      { type: "DAILY_CASH_DAY", registerId: "reg-1", businessDate: "2026-03-14" },
      { tenantId: "tenant-1", workspaceId: "ws-1", userId: "user-1" }
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.workspace.id).toBe("ws-existing");
    }
  });
});
