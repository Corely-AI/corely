import type { ExtKvPort } from "@corely/data";

type Entry = NonNullable<Awaited<ReturnType<ExtKvPort["get"]>>>;
type Key = Parameters<ExtKvPort["get"]>[0];

/** Test double with the scoping rules of the Prisma adapter. */
export class InMemoryExtKv implements ExtKvPort {
  private readonly entries = new Map<string, Entry>();

  async get(input: Key) {
    return this.entries.get(this.id(input)) ?? null;
  }

  async set(input: Parameters<ExtKvPort["set"]>[0]) {
    const now = new Date();
    const entry = { id: this.id(input), ...input, createdAt: now, updatedAt: now } as Entry;
    this.entries.set(this.id(input), entry);
    return entry;
  }

  async delete(input: Key) {
    if (!this.entries.delete(this.id(input))) {
      throw Object.assign(new Error("Record to delete does not exist."), { code: "P2025" });
    }
  }

  async list(input: Parameters<ExtKvPort["list"]>[0]) {
    return [...this.entries.values()].filter(
      (entry) =>
        entry.tenantId === input.tenantId &&
        entry.moduleId === input.moduleId &&
        (input.scope === undefined || entry.scope === input.scope)
    );
  }

  private id({ tenantId, moduleId, scope, key }: Key) {
    return JSON.stringify([tenantId, moduleId, scope, key]);
  }
}
