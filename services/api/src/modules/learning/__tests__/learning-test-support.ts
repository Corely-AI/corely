/** Only an explicitly named disposable database is accepted. */
export function learningTestDatabase(): string | undefined {
  const url = process.env.LEARNING_TEST_DATABASE_URL;
  return url && /^postgres(?:ql)?:\/\/[^/]+\/learning_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
    ? url
    : undefined;
}

/** Entitlement changes run in SERIALIZABLE transactions; parallel test files retry conflicts. */
export async function retryWriteConflict<T>(action: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      const conflict =
        (error as { code?: string })?.code === "P2034" ||
        message.includes("TransactionWriteConflict") ||
        message.includes("write conflict or a deadlock");
      if (!conflict || attempt >= attempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

const manage = ["learning.paths.read", "learning.paths.manage"];
const knowledge = ["knowledge.read", "knowledge.manage"];
export const roleKeys = {
  /** Training owner who also maintains Knowledge. */
  owner: [...manage, ...knowledge],
  /** A second training owner. */
  colleague: [...manage, "knowledge.read"],
  /** Training owner without Knowledge access. */
  ownerWithoutKnowledge: manage,
  reader: ["learning.paths.read", "knowledge.read"],
  /** Sees published paths but may not open Knowledge. */
  readerWithoutKnowledge: ["learning.paths.read"],
  /** Holds manage without read: every endpoint must still refuse. */
  writerOnly: ["learning.paths.manage", "knowledge.read"],
  bystander: ["knowledge.read"],
  outsider: [...manage, ...knowledge],
} as const;
export type LearningActor = keyof typeof roleKeys;

/** Response shapes read by the tests. */
export interface StepBody {
  id: string;
  kind: "procedure" | "link";
  procedureId?: string;
  title?: string | null;
  url?: string;
  available?: boolean;
  procedureVersion?: number | null;
}
export interface PathBody {
  id: string;
  version: number;
  name: string;
  description: string | null;
  ownerUserId: string;
  ownerName: string | null;
  status: string;
  steps: StepBody[];
  reviewer: { staffId: string; displayName: string; archived: boolean } | null;
  access: { canManage: boolean; canAssign: boolean };
}

export interface LearningSendOptions<A extends string = LearningActor> {
  actor?: A;
  workspaceId?: string;
  body?: object;
  key?: string;
}
