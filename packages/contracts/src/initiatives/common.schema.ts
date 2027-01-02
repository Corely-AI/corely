import { z } from "zod";

/**
 * Runtime app id and permission keys owned by the Initiatives module (catalog app #06,
 * "Corely Projects"). `projects` is deliberately not used: Portfolio already has public showcase
 * projects with that name.
 */
export const INITIATIVES_APP_ID = "initiatives";
export const InitiativesPermissions = {
  /** Opens the app. Each initiative is still visible to its owner and members only. */
  read: "initiatives.read",
  /** Creates initiatives and reads and changes every initiative of the workspace. */
  manage: "initiatives.manage",
} as const;
export type InitiativesPermission =
  (typeof InitiativesPermissions)[keyof typeof InitiativesPermissions];

/** Bounded sizes for one workspace's register (ext.kv documents). */
export const INITIATIVES_LIMITS = {
  initiativesPerWorkspace: 1000,
  membersPerInitiative: 50,
  nameMax: 120,
  descriptionMax: 2000,
  pageSizeMax: 100,
  milestonesPerInitiative: 50,
  tasksPerInitiative: 500,
} as const;

/** Civil calendar date (`YYYY-MM-DD`). */
export const InitiativesLocalDateSchema = z.string().date();
export const InitiativesIdempotencyKeyPattern = /^[\w-]{1,160}$/;
/** Expected record version for optimistic concurrency. */
export const InitiativesExpectedVersionSchema = z.number().int().positive();
