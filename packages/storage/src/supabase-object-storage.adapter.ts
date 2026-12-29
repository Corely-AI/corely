import {
  GetObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ObjectStoragePort } from "@corely/kernel";
import { Readable } from "node:stream";
import { readBoundedObject } from "./read-bounded-object";

export class SupabaseObjectStorageAdapter implements ObjectStoragePort {
  constructor(
    private readonly client: S3Client,
    private readonly bucketName: string,
    private readonly documentKeyPrefix?: string
  ) {}

  provider() {
    return "s3" as const;
  }

  bucket() {
    return this.bucketName;
  }

  async createSignedUploadUrl(args: Parameters<ObjectStoragePort["createSignedUploadUrl"]>[0]) {
    const command = new PutObjectCommand({ ...this.location(args), ContentType: args.contentType });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: args.expiresInSeconds,
      signableHeaders: new Set(["content-type"]),
    });
    return {
      url,
      method: "PUT" as const,
      requiredHeaders: { "content-type": args.contentType },
      expiresAt: new Date(Date.now() + args.expiresInSeconds * 1000),
    };
  }

  async createSignedDownloadUrl(args: Parameters<ObjectStoragePort["createSignedDownloadUrl"]>[0]) {
    const url = await getSignedUrl(this.client, new GetObjectCommand(this.location(args)), {
      expiresIn: args.expiresInSeconds,
    });
    return { url, expiresAt: new Date(Date.now() + args.expiresInSeconds * 1000) };
  }

  async headObject(args: Parameters<ObjectStoragePort["headObject"]>[0]) {
    try {
      const result = await this.client.send(new HeadObjectCommand(this.location(args)));
      return {
        exists: true,
        ...(result.ContentLength === undefined ? {} : { sizeBytes: result.ContentLength }),
        ...(result.ContentType === undefined ? {} : { contentType: result.ContentType }),
        ...(result.ETag === undefined ? {} : { etag: result.ETag }),
      };
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
        return { exists: false };
      }
      throw error;
    }
  }

  async putObject(args: Parameters<ObjectStoragePort["putObject"]>[0]) {
    const result = await this.client.send(
      new PutObjectCommand({
        ...this.location(args),
        Body: args.bytes,
        ContentType: args.contentType,
      })
    );
    return {
      sizeBytes: args.bytes.length,
      ...(result.ETag === undefined ? {} : { etag: result.ETag }),
    };
  }

  async getObject(args: Parameters<ObjectStoragePort["getObject"]>[0]) {
    const result = await this.client.send(new GetObjectCommand(this.location(args)));
    if (!result.Body) {
      throw new Error("Supabase Storage returned an empty response body");
    }
    if (args.maxBytes !== undefined) {
      if (!(result.Body instanceof Readable)) {
        throw new Error("A Node.js object stream is required for bounded reads");
      }
      return readBoundedObject(result.Body, args.maxBytes);
    }
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async deleteObjectsByPrefix(args: { tenantId: string; prefix: string }) {
    if (this.documentKeyPrefix === undefined || !args.prefix.endsWith("/")) {
      throw new Error("An owning document prefix is required");
    }
    this.location({ tenantId: args.tenantId, objectKey: `${args.prefix}staged-upload` });
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: args.prefix,
          ContinuationToken: token,
        })
      );
      const keys = (page.Contents ?? []).flatMap(({ Key }) =>
        Key?.startsWith(args.prefix) ? [{ Key }] : []
      );
      if (keys.length) {
        const result = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucketName,
            Delete: { Objects: keys },
          })
        );
        if (result.Errors?.length) {
          throw new Error("Could not remove a staged document");
        }
      }
      token = page.NextContinuationToken;
    } while (token);
  }

  private location(args: { tenantId: string; objectKey: string }) {
    const parts = args.objectKey.split("/");
    if (this.documentKeyPrefix !== undefined) {
      const expected = `${this.documentKeyPrefix}tenant/${args.tenantId}/`;
      if (
        !args.tenantId ||
        args.tenantId.includes("/") ||
        !args.objectKey.startsWith(expected) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))
      ) {
        throw new Error("Document object key does not belong to the requested storage scope");
      }
      return { Bucket: this.bucketName, Key: args.objectKey };
    }
    const [scope, owner, type, invoice, filename] = parts.slice(-5);
    if (
      scope !== "tenant" ||
      !args.tenantId ||
      owner !== args.tenantId ||
      type !== "invoices" ||
      !invoice ||
      filename !== "invoice.pdf" ||
      parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))
    ) {
      throw new Error("Invoice PDF object key does not belong to the requested workspace");
    }
    return { Bucket: this.bucketName, Key: args.objectKey };
  }
}

type CompatibleStorageOptions = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

function createS3Storage(options: CompatibleStorageOptions, documentKeyPrefix?: string) {
  return new SupabaseObjectStorageAdapter(
    new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    }),
    options.bucket,
    documentKeyPrefix
  );
}

export function createSupabaseInvoiceStorage(options: CompatibleStorageOptions) {
  return createS3Storage(options);
}

export function createS3DocumentStorage(options: CompatibleStorageOptions, keyPrefix = "") {
  return createS3Storage(options, keyPrefix ? `${keyPrefix.replace(/\/+$/, "")}/` : "");
}
