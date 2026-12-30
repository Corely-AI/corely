import { describe, expect, it } from "vitest";
import { createS3DocumentStorage } from "@corely/storage";
import { mock } from "vitest-mock-extended";
import type { EnvService } from "@corely/config";
import { documentObjectStorage } from "../../../shared/infrastructure/document-object-storage";
import { InvoicePdfStorage } from "../../../shared/infrastructure/invoice-pdf-storage.module";
import { FakeObjectStoragePort } from "../testkit/fakes/fake-object-storage";

describe("Native finance document S3 signing", () => {
  const storage = createS3DocumentStorage(
    {
      endpoint: "http://127.0.0.1:19000",
      region: "us-east-1",
      bucket: "synthetic-finance",
      accessKeyId: "synthetic-access",
      secretAccessKey: "synthetic-signing-secret",
    },
    "test"
  );
  const key = "test/tenant/tenant-a/workspaces/workspace-a/receipt-originals/receipt-id/checksum";

  it("uses the configured S3 endpoint and signs the existing Documents object key", async () => {
    const signed = await storage.createSignedDownloadUrl({
      tenantId: "tenant-a",
      objectKey: key,
      expiresInSeconds: 120,
    });
    const url = new URL(signed.url);
    expect(url.origin).toBe("http://127.0.0.1:19000");
    expect(url.pathname).toBe(`/synthetic-finance/${key}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("120");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects cross-tenant and traversing keys during URL signing", async () => {
    await expect(
      storage.createSignedDownloadUrl({
        tenantId: "tenant-b",
        objectKey: key,
        expiresInSeconds: 120,
      })
    ).rejects.toThrow("Document object key");
    await expect(
      storage.createSignedDownloadUrl({
        tenantId: "tenant-a",
        objectKey: "test/tenant/tenant-a/../tenant-b/receipt",
        expiresInSeconds: 120,
      })
    ).rejects.toThrow("Document object key");
  });

  it("uses a separate bucket for Finance when the installation keeps using legacy GCS", () => {
    const gcs = new FakeObjectStoragePort();
    const env = mock<EnvService>({
      STORAGE_PROVIDER: "s3",
      STORAGE_BUCKET: gcs.bucket(),
      STORAGE_KEY_PREFIX: undefined,
    });
    const config = {
      STORAGE_S3_ENDPOINT: "http://127.0.0.1:19000",
      STORAGE_S3_BUCKET: "synthetic-finance-only",
      STORAGE_S3_REGION: "us-east-1",
      STORAGE_S3_ACCESS_KEY_ID: "synthetic-access",
      STORAGE_S3_SECRET_ACCESS_KEY: "synthetic-secret",
    };
    env.getValue.mockImplementation((key) => config[key as keyof typeof config]);
    expect(documentObjectStorage(env, gcs).bucket()).toBe(config.STORAGE_S3_BUCKET);
    env.getValue.mockImplementation((key) =>
      key === "STORAGE_S3_BUCKET" ? undefined : config[key as keyof typeof config]
    );
    expect(() => documentObjectStorage(env, gcs)).toThrow("STORAGE_S3_BUCKET");
  });

  it("rejects a malformed S3 namespace at startup", () => {
    const env = mock<EnvService>({ STORAGE_PROVIDER: "s3", STORAGE_KEY_PREFIX: "stage/finance/" });
    env.getValue.mockReturnValue("synthetic-value");
    expect(() => documentObjectStorage(env, new FakeObjectStoragePort())).toThrow(
      "STORAGE_KEY_PREFIX"
    );
  });

  it("rejects an S3 bucket shared by the independent storage adapters", () => {
    const gcs = new FakeObjectStoragePort();
    const supabase = new FakeObjectStoragePort("s3");
    expect(() => new InvoicePdfStorage(gcs, supabase, true, storage)).not.toThrow();
    supabase.bucketName = storage.bucket();
    expect(() => new InvoicePdfStorage(gcs, supabase, true, storage)).toThrow(
      "distinct bucket names"
    );
  });
});
