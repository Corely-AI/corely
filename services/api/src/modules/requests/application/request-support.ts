import { ConflictException, HttpException } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  AddOperationalRequestAttachmentSchema,
  ApplyOperationalRequestSchema,
  ApplyShiftRequestSchema,
  LinkOperationalRequestProcedureSchema,
  OperationalRequestDraftSchema,
  OperationalRequestListQuerySchema,
  OperationalRequestVersionSchema,
  ShiftRequestRejectionSchema,
  UpdateOperationalRequestSchema,
  isShiftRequestKind,
  type AddOperationalRequestAttachment,
  type OperationalRequestDraft,
  type OperationalRequestQueueStatus,
  type OperationalRequestReviewEntry,
  type OperationalRequestsPage,
  type ShiftRequestRejection,
} from "@corely/contracts";
import { z } from "zod";
import type { RequestScope } from "./ports/request-repository.port";
import type { OperationalRequestRecord } from "./request-record";

/** Shared, framework-light helpers of the Requests use cases. */
export const PAGE_SIZE = 25;
export const idKeySchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[\w-]+$/);
/** Absences need a time zone; a shift request retry needs only the expected version. */
export const ApplyRequestInputSchema = z.union([
  ApplyOperationalRequestSchema,
  ApplyShiftRequestSchema,
]);

export type RequestAuthorization = {
  scope: RequestScope;
  userId: string;
  can: (key: string) => boolean;
};

export type Command =
  | { kind: "create"; draft: OperationalRequestDraft }
  | { kind: "update"; id: string; version: number; draft: OperationalRequestDraft }
  | { kind: "submit" | "withdraw"; id: string; version: number }
  | { kind: "link-procedure"; id: string; version: number; procedureId: string | null }
  | { kind: "attach"; id: string; input: AddOperationalRequestAttachment };

export type MutationKind = Command["kind"] | "decide" | "apply" | "apply-failed";
export type FailedApplication = {
  status: "FAILED";
  failure: "REJECTED_BY_PEOPLE" | "REJECTED_BY_SHIFTS" | "TEMPORARILY_UNAVAILABLE";
  shiftsReason?: ShiftRequestRejection;
};

export function isAssignedReviewer(record: OperationalRequestRecord, auth: RequestAuthorization) {
  return (
    record.requesterUserId !== auth.userId &&
    record.approval?.reviewerUserId === auth.userId &&
    auth.can("requests.review")
  );
}

/** Approved absences and shift requests are applied by their owning module. */
export function canApplyRecord(record: OperationalRequestRecord) {
  return (
    (record.kind === "ABSENCE" || isShiftRequestKind(record.kind)) &&
    record.status === "APPROVED" &&
    (record.application?.status === "PENDING" || record.application?.status === "FAILED")
  );
}

/** Maps an owning module's refusal to the request's failed application. */
export function failedApplication(
  record: OperationalRequestRecord,
  error: unknown
): FailedApplication {
  const rejected = error instanceof HttpException && error.getStatus() < 500;
  if (!rejected) {
    return { status: "FAILED", failure: "TEMPORARILY_UNAVAILABLE" };
  }
  if (!isShiftRequestKind(record.kind)) {
    return { status: "FAILED", failure: "REJECTED_BY_PEOPLE" };
  }
  const reason = shiftsReason(error);
  return {
    status: "FAILED",
    failure: "REJECTED_BY_SHIFTS",
    ...(reason ? { shiftsReason: reason } : {}),
  };
}

function shiftsReason(error: HttpException): ShiftRequestRejection | undefined {
  if (error.getStatus() === 403) {
    return "NOT_PERMITTED";
  }
  const response = error.getResponse();
  const code =
    typeof response === "object" && response !== null && "code" in response
      ? String(response.code)
      : "";
  const parsed = ShiftRequestRejectionSchema.safeParse(code.replace(/^Shifts:/, ""));
  return parsed.success ? parsed.data : undefined;
}

export function nextVersion(record: OperationalRequestRecord): OperationalRequestRecord {
  return { ...record, version: record.version + 1, updatedAt: new Date().toISOString() };
}

export function appendReview(
  record: OperationalRequestRecord,
  entry: OperationalRequestReviewEntry
) {
  if (record.review.length >= 250) {
    throw new ConflictException("The request review history limit was reached");
  }
  return [...record.review, entry];
}

export function followingDay(date: string) {
  const end = new Date(date);
  end.setUTCDate(end.getUTCDate() + 1);
  return end.toISOString().slice(0, 10);
}

export function grants(
  permissions: { allowed?: string[]; denied?: string[]; allowAll?: boolean },
  key: string
) {
  return (
    !permissions.denied?.includes(key) &&
    Boolean(permissions.allowAll || permissions.allowed?.includes(key))
  );
}

export function parseCommand(kind: Command["kind"], id: string, raw: unknown): Command {
  switch (kind) {
    case "create":
      return { kind, draft: OperationalRequestDraftSchema.parse(raw) };
    case "update": {
      const { version, draft } = UpdateOperationalRequestSchema.parse(raw);
      return { kind, id, version, draft: draft as OperationalRequestDraft };
    }
    case "attach":
      return { kind, id, input: AddOperationalRequestAttachmentSchema.parse(raw) };
    case "link-procedure": {
      const { version, procedureId } = LinkOperationalRequestProcedureSchema.parse(raw);
      return { kind, id, version, procedureId: procedureId ?? null };
    }
    default:
      return { kind, id, version: OperationalRequestVersionSchema.parse(raw).version };
  }
}

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function beginsWithMediaSignature(
  bytes: Buffer,
  mediaType: AddOperationalRequestAttachment["mediaType"]
) {
  const signatures = {
    "application/pdf": Buffer.from("%PDF-"),
    "image/png": Buffer.from("89504e470d0a1a0a", "hex"),
    "image/jpeg": Buffer.from("ffd8ff", "hex"),
  };
  const signature = signatures[mediaType];
  return bytes.subarray(0, signature.length).equals(signature);
}

/** Paged queue projection shared by "my requests" and the reviewer inbox. */
export function queuePage(
  records: OperationalRequestRecord[],
  query: unknown,
  auth: RequestAuthorization,
  reviewQueue = false
): OperationalRequestsPage {
  const { page, status: filter } = OperationalRequestListQuerySchema.parse(query);
  const now = new Date();
  const counts: Partial<Record<OperationalRequestQueueStatus, number>> = {};
  const items = records
    .map((record) => {
      const { id, kind, status, submittedAt, createdAt, updatedAt, application } = record;
      const queueStatus: OperationalRequestQueueStatus =
        application?.status === "PENDING"
          ? "PENDING_APPLICATION"
          : application?.status === "FAILED"
            ? "FAILED_APPLICATION"
            : application?.status === "APPLIED"
              ? "APPLIED"
              : status;
      counts[queueStatus] = (counts[queueStatus] ?? 0) + 1;
      const since =
        status === "SUBMITTED"
          ? (submittedAt ?? updatedAt)
          : status === "DRAFT"
            ? createdAt
            : updatedAt;
      return {
        id,
        kind,
        status,
        queueStatus,
        submittedAt,
        updatedAt,
        ageSeconds: Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / 1000)),
      };
    })
    .filter((record) => !filter || filter === record.queueStatus);
  items.sort(
    (first, second) =>
      (reviewQueue
        ? second.ageSeconds - first.ageSeconds
        : second.updatedAt.localeCompare(first.updatedAt)) || first.id.localeCompare(second.id)
  );
  return {
    items: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    counts,
    total: items.length,
    evaluatedAt: now.toISOString(),
    hasMore: items.length > page * PAGE_SIZE,
    canSubmit: auth.can("requests.own.submit"),
    canManageRouting: auth.can("requests.routing.manage"),
    canReview: auth.can("requests.review"),
  };
}
