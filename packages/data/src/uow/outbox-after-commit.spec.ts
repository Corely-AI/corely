import { describe, expect, it, vi } from "vitest";
import type { TransactionContext } from "@corely/kernel";
import { deferOutboxDispatch, withOutboxDispatch } from "./outbox-after-commit";

const { scheduleOutboxDispatch } = vi.hoisted(() => ({
  scheduleOutboxDispatch: vi.fn().mockResolvedValue(true),
}));
vi.mock("../outbox-dispatch-scheduler", () => ({ scheduleOutboxDispatch }));

describe("post-commit outbox dispatch", () => {
  const tx = {} as TransactionContext;
  const input = { outboxOnly: true, runAt: new Date("2030-01-01T10:00:00.000Z") };

  it("waits for the durable write to commit and coalesces identical wakeups", async () => {
    scheduleOutboxDispatch.mockClear();
    let committed = false;
    scheduleOutboxDispatch.mockImplementation(async () => committed);
    const result = await withOutboxDispatch(
      async (run) => {
        const value = await run(tx);
        expect(scheduleOutboxDispatch).not.toHaveBeenCalled();
        committed = true;
        return value;
      },
      async (context) => {
        expect(deferOutboxDispatch(context, input)).toBe(true);
        expect(deferOutboxDispatch(context, input)).toBe(true);
        return "persisted";
      }
    );
    expect(result).toBe("persisted");
    expect(scheduleOutboxDispatch).toHaveBeenCalledTimes(1);
    expect(scheduleOutboxDispatch).toHaveBeenCalledWith(input);
    expect(deferOutboxDispatch(tx, input)).toBe(false);
  });

  it("discards a scheduled wakeup if the transaction rolls back", async () => {
    scheduleOutboxDispatch.mockClear();
    await expect(
      withOutboxDispatch(
        async (run) => {
          await run(tx);
          throw new Error("rollback");
        },
        async () => {
          deferOutboxDispatch(tx, input);
        }
      )
    ).rejects.toThrow("rollback");
    expect(scheduleOutboxDispatch).not.toHaveBeenCalled();
  });
});
