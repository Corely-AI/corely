import type { DriveFilingSourceKind } from "@corely/contracts";

export type DriveSourceActor = { tenantId: string; workspaceId: string; userId: string };

export type DriveOriginal = {
  key: string;
  extension: string;
  kind: "original" | "bill-summary";
  read: () => Promise<{ bytes: Buffer; contentType: string } | null>;
};

/** The owning domain supplies current eligible revisions and access to their exact originals. */
export type DriveSourceRevision = {
  revision: string;
  approvalVersion?: number;
  date: string;
  reference: string;
  files: DriveOriginal[];
};

export type DriveSourceReader = {
  readonly kind: DriveFilingSourceKind;
  approved(scope: DriveSourceActor, id: string): Promise<DriveSourceRevision | null>;
};
