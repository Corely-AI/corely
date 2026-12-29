import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { DriveFolderIdSchema, type DriveFilingError } from "@corely/contracts";
import { z } from "zod";

const api = "https://www.googleapis.com/drive/v3";
const upload = "https://www.googleapis.com/upload/drive/v3/files";
const folderMime = "application/vnd.google-apps.folder";
const fields =
  "id,name,mimeType,parents,trashed,driveId,appProperties,capabilities(canAddChildren)";
const fileSchema = z.object({
  id: DriveFolderIdSchema,
  name: z.string(),
  mimeType: z.string(),
  parents: z.array(DriveFolderIdSchema).optional(),
  trashed: z.boolean().optional(),
  driveId: DriveFolderIdSchema.optional(),
  appProperties: z.record(z.string()).optional(),
  capabilities: z.object({ canAddChildren: z.boolean().optional() }).optional(),
});

export class DriveFailure extends Error {
  constructor(readonly code: DriveFilingError) {
    super(code);
  }
}

@Injectable()
export class GoogleDriveClient {
  async folder(token: string, id: string) {
    try {
      const file = await this.get(token, id);
      if (file.trashed || file.mimeType !== folderMime || !file.capabilities?.canAddChildren) {
        throw new DriveFailure("folder-unavailable");
      }
      return { id: file.id, name: file.name, sharedDrive: Boolean(file.driveId) };
    } catch (error) {
      if (error instanceof DriveFailure && error.code === "file-unavailable") {
        throw new DriveFailure("folder-unavailable");
      }
      throw error;
    }
  }

  async reserveId(token: string) {
    const response = await this.request(
      token,
      `${api}/files/generateIds?count=1&space=drive&type=files`
    );
    const { ids } = z.object({ ids: z.tuple([DriveFolderIdSchema]) }).parse(await response.json());
    return ids[0];
  }

  async verify(token: string, input: { id: string; folderId: string; marker: string }) {
    const file = await this.get(token, input.id);
    if (file.trashed || file.appProperties?.corelyFiling !== input.marker) {
      throw new DriveFailure("file-unavailable");
    }
    if (!file.parents?.includes(input.folderId)) {
      throw new DriveFailure("file-moved");
    }
  }

  async put(
    token: string,
    input: {
      id: string;
      folderId: string;
      marker: string;
      name: string;
      contentType: string;
      bytes: Buffer;
    }
  ) {
    await this.folder(token, input.folderId);
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(input.contentType)) {
      throw new DriveFailure("source-unavailable");
    }
    const boundary = `corely-${randomUUID()}`;
    const metadata = JSON.stringify({
      id: input.id,
      mimeType: input.contentType,
      name: input.name,
      parents: [input.folderId],
      appProperties: { corelyFiling: input.marker },
    });
    const preamble = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      metadata,
      `--${boundary}`,
      `Content-Type: ${input.contentType}`,
      "",
      "",
    ].join("\r\n");
    const body = Buffer.concat([
      Buffer.from(preamble),
      input.bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    await this.request(
      token,
      `${upload}?uploadType=multipart&supportsAllDrives=true&ignoreDefaultVisibility=true&fields=id`,
      {
        method: "POST",
        body: Uint8Array.from(body).buffer,
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      },
      true
    );
    // A provider collision or a retry after a lost response must match this job and its folder.
    await this.verify(token, input);
  }

  private async get(token: string, id: string) {
    const query = new URLSearchParams({ fields, supportsAllDrives: "true" });
    const response = await this.request(token, `${api}/files/${encodeURIComponent(id)}?${query}`);
    return fileSchema.parse(await response.json());
  }

  private async request(token: string, url: string, init?: RequestInit, acceptConflict = false) {
    let response: Response;
    try {
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${token}`);
      response = await fetch(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new DriveFailure("provider-unavailable");
    }
    if (response.ok || (acceptConflict && response.status === 409)) {
      return response;
    }
    if (response.status === 401) {
      throw new DriveFailure("reconnect");
    }
    if (response.status === 403 || response.status === 404) {
      throw new DriveFailure("file-unavailable");
    }
    throw new DriveFailure("provider-unavailable");
  }
}
