import type { EnvService } from "@corely/config";
import type { ObjectStoragePort } from "@corely/kernel";
import { createS3DocumentStorage, type GcsObjectStorageAdapter } from "@corely/storage";

export const FINANCE_OBJECT_STORAGE = Symbol("FINANCE_OBJECT_STORAGE");
export const FINANCE_PRIVATE_ORIGINALS = Symbol("FINANCE_PRIVATE_ORIGINALS");

export type DocumentObjectStorage = ObjectStoragePort &
  Pick<GcsObjectStorageAdapter, "deleteObjectsByPrefix">;

/** Finance documents use the configured provider through the existing ObjectStoragePort. */
export function documentObjectStorage(
  env: EnvService,
  gcs: DocumentObjectStorage
): DocumentObjectStorage {
  const provider = env.STORAGE_PROVIDER ?? "gcs";
  if (provider === "gcs") {
    return gcs;
  }
  const endpoint = env.getValue("STORAGE_S3_ENDPOINT");
  // Existing local environments without an S3 endpoint keep their current storage seam.
  if (provider === "local" && !endpoint) {
    return gcs;
  }
  const bucket = env.getValue("STORAGE_S3_BUCKET");
  const region = env.getValue("STORAGE_S3_REGION");
  const accessKeyId = env.getValue("STORAGE_S3_ACCESS_KEY_ID");
  const secretAccessKey = env.getValue("STORAGE_S3_SECRET_ACCESS_KEY");
  if (!endpoint || !bucket || !region || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "S3 document storage requires an endpoint, STORAGE_S3_BUCKET, region and credentials"
    );
  }
  const keyPrefix = env.STORAGE_KEY_PREFIX;
  if (
    keyPrefix &&
    keyPrefix
      .split("/")
      .some((part) => !part || part === "." || part === ".." || part.includes("\\"))
  ) {
    throw new Error(
      "S3 document STORAGE_KEY_PREFIX must contain nonempty segments without leading or trailing slashes"
    );
  }
  return createS3DocumentStorage(
    { endpoint, region, accessKeyId, secretAccessKey, bucket },
    keyPrefix
  );
}
