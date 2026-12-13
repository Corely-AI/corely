import { z } from "zod";

/** Runtime app id and permission keys owned by the Assets module. */
export const ASSETS_APP_ID = "assets";
export const AssetsPermissions = {
  equipmentRead: "assets.equipment.read",
  equipmentManage: "assets.equipment.manage",
  custodyRead: "assets.custody.read",
  custodyManage: "assets.custody.manage",
  selfRead: "assets.self.read",
} as const;
export type AssetsPermission = (typeof AssetsPermissions)[keyof typeof AssetsPermissions];

/** Bounded sizes for one workspace's equipment register (ext.kv documents). */
export const ASSETS_LIMITS = {
  /** A compact register: larger fleets need a dedicated store and a separate decision. */
  equipmentPerWorkspace: 2000,
  documentsPerEquipment: 10,
  assignmentsPerEquipment: 200,
  identifierMax: 64,
  nameMax: 120,
  categoryMax: 80,
  locationMax: 120,
  descriptionMax: 1000,
  noteMax: 280,
  pageSizeMax: 100,
} as const;

/** Civil calendar date (`YYYY-MM-DD`) that exists in the proleptic Gregorian calendar. */
export const AssetsLocalDateSchema = z.string().date();
export const AssetsIdempotencyKeyPattern = /^[\w-]{1,160}$/;
/** Expected record version for optimistic concurrency. */
export const AssetsExpectedVersionSchema = z.number().int().positive();

/**
 * Human-entered identifier (asset tag or serial number). Stored as entered (trimmed); compared
 * through {@link normalizeAssetIdentifier}, so `lt-0042` and `LT 0042` are the same identifier.
 */
export const AssetIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(ASSETS_LIMITS.identifierMax)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._\-/#]*$/u, "Use letters, digits, spaces and . _ - / #")
  .refine(
    (value) => normalizeAssetIdentifier(value).length > 0,
    "Use at least one letter or digit"
  );

/** Comparison form, including characters that compose after separator removal. */
export function normalizeAssetIdentifier(value: string): string {
  return legacyAssetIdentifierKey(value).normalize("NFKC");
}

/** Storage key produced before the final normalization step was added. */
export function legacyAssetIdentifierKey(value: string): string {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export type AssetsLocalDate = z.infer<typeof AssetsLocalDateSchema>;
