import type { ObjectStoragePort, SignedDownload, SignedUpload, HeadObject } from "@corely/kernel";
import type { GcsClient } from "./gcs.client";
import { readBoundedObject } from "./read-bounded-object";

export class GcsObjectStorageAdapter implements ObjectStoragePort {
  constructor(
    private readonly client: GcsClient,
    private readonly bucketName: string
  ) {}

  provider(): "gcs" {
    return "gcs";
  }

  bucket(): string {
    return this.bucketName;
  }

  async createSignedUploadUrl(args: {
    tenantId: string;
    objectKey: string;
    contentType: string;
    expiresInSeconds: number;
  }): Promise<SignedUpload> {
    const expires = Date.now() + args.expiresInSeconds * 1000;
    const [url] = await this.client.bucket(this.bucketName).file(args.objectKey).getSignedUrl({
      version: "v4",
      action: "write",
      expires,
      contentType: args.contentType,
    });
    return {
      url,
      method: "PUT",
      requiredHeaders: { "content-type": args.contentType },
      expiresAt: new Date(expires),
    };
  }

  async createSignedDownloadUrl(args: {
    tenantId: string;
    objectKey: string;
    expiresInSeconds: number;
  }): Promise<SignedDownload> {
    const expires = Date.now() + args.expiresInSeconds * 1000;
    const [url] = await this.client.bucket(this.bucketName).file(args.objectKey).getSignedUrl({
      version: "v4",
      action: "read",
      expires,
    });
    return { url, expiresAt: new Date(expires) };
  }

  async headObject(args: { tenantId: string; objectKey: string }): Promise<HeadObject> {
    const file = this.client.bucket(this.bucketName).file(args.objectKey);
    const [exists] = await file.exists();
    if (!exists) {
      return { exists: false };
    }
    const [metadata] = await file.getMetadata();
    return {
      exists: true,
      ...(metadata.size ? { sizeBytes: Number(metadata.size) } : {}),
      ...(metadata.contentType ? { contentType: metadata.contentType } : {}),
      ...(metadata.etag ? { etag: metadata.etag } : {}),
    };
  }

  async putObject(args: {
    tenantId: string;
    objectKey: string;
    contentType: string;
    bytes: Buffer;
  }): Promise<{ etag?: string; sizeBytes: number }> {
    const file = this.client.bucket(this.bucketName).file(args.objectKey);
    await file.save(args.bytes, { contentType: args.contentType, resumable: false });
    return { sizeBytes: args.bytes.length };
  }

  async deleteObjectsByPrefix(args: { tenantId: string; prefix: string }): Promise<void> {
    if (
      !args.tenantId ||
      !args.prefix.endsWith("/") ||
      !args.prefix.includes("tenant/" + args.tenantId + "/workspaces/")
    ) {
      throw new Error("A scoped artifact prefix is required");
    }
    await this.client.bucket(this.bucketName).deleteFiles({ prefix: args.prefix, force: true });
  }

  async getObject(args: Parameters<ObjectStoragePort["getObject"]>[0]): Promise<Buffer> {
    const file = this.client.bucket(this.bucketName).file(args.objectKey);
    if (args.maxBytes !== undefined) {
      return readBoundedObject(file.createReadStream(), args.maxBytes);
    }
    const [buffer] = await file.download();
    return buffer;
  }
}
