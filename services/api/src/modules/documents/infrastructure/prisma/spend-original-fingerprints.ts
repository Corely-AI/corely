import { getPrismaClient, PrismaService } from "@corely/data";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import type { SpendScope } from "../../../../shared/spend-safety/facts";

const prefixes = {
  BILL: { id: VENDOR_BILL_DOCUMENT_PREFIX, path: "bill-originals" },
  RECEIPT: { id: EXPENSE_RECEIPT_DOCUMENT_PREFIX, path: "receipt-originals" },
} as const;

@Injectable()
export class SpendOriginalFingerprints {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    scope: SpendScope,
    kind: keyof typeof prefixes,
    filter: { ids: string[] } | { hashes: string[] },
    tx?: TransactionContext
  ) {
    const prefix = prefixes[kind];
    const originalPath = `tenant/${scope.tenantId}/workspaces/${scope.workspaceId}/${prefix.path}/`;
    const filterClause =
      "ids" in filter
        ? { documentId: { in: filter.ids.map((id) => prefix.id + id) } }
        : {
            OR: [
              { sha256: { in: filter.hashes } },
              ...filter.hashes.map((hash) => ({ objectKey: { endsWith: "/" + hash } })),
            ],
          };
    const rows = await getPrismaClient(this.prisma, tx).file.findMany({
      where: {
        ...filterClause,
        tenantId: scope.tenantId,
        kind: "ORIGINAL",
        isPublic: false,
        document: { archivedAt: null, status: "READY", id: { startsWith: prefix.id } },
        // Legacy registrations embed the digest in the verified, server-built private key.
        objectKey: { contains: originalPath },
      },
      select: { documentId: true, sha256: true, objectKey: true },
    });
    return new Map(
      rows.flatMap(({ documentId, sha256, objectKey }) => {
        const digest = sha256 ?? objectKey.split("/").at(-1);
        return digest && /^[0-9a-f]{64}$/.test(digest)
          ? [[documentId.slice(prefix.id.length), digest] as const]
          : [];
      })
    );
  }
}
