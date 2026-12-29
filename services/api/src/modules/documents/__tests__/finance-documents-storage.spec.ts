import { describe, expect, it } from "vitest";
import { createS3DocumentStorage } from "@corely/storage";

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
  });

  it("refuses a different tenant or a traversing path before requesting storage", async () => {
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
});
