import { z } from "zod";

/** Runtime app id and permission keys owned by the Learning module. */
export const LEARNING_APP_ID = "learning";
export const LearningPermissions = {
  pathsRead: "learning.paths.read",
  pathsManage: "learning.paths.manage",
  /** See your own assigned training. */
  ownRead: "learning.own.read",
  /** Mark steps of your own assigned training as done. */
  ownAttest: "learning.own.attest",
  /** See training records of staff who report to you. */
  recordsRead: "learning.records.read",
  /** Assign training, see every record and confirm completion. */
  recordsManage: "learning.records.manage",
} as const;
export type LearningPermission = (typeof LearningPermissions)[keyof typeof LearningPermissions];

/** Bounded sizes for one workspace's training paths (ext.kv documents). */
export const LEARNING_LIMITS = {
  /** A compact catalogue: more paths need a dedicated store and a separate decision. */
  pathsPerWorkspace: 500,
  stepsPerPath: 40,
  nameMax: 120,
  descriptionMax: 2000,
  stepTitleMax: 160,
  urlMax: 2000,
  searchMax: 160,
  pageSizeMax: 100,
  procedureOptionsMax: 20,
  /** Every assignment of a workspace is read to build a list; more needs a dedicated store. */
  assignmentsPerWorkspace: 5000,
  /** Staff chosen in one assign command. */
  assignStaffMax: 50,
  /** Records reopened by one re-attestation request; the rest is reported as remaining. */
  reattestationBatch: 200,
} as const;

export const LearningIdempotencyKeyPattern = /^[\w-]{1,160}$/;
/** Expected record version for optimistic concurrency. */
export const LearningExpectedVersionSchema = z.number().int().positive();
