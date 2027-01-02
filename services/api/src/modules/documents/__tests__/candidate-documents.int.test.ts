import { randomUUID } from "node:crypto";
import { createGcsClient, GcsObjectStorageAdapter } from "@corely/storage";
import { expect, it } from "vitest";
import { CandidateDocumentsAdapter } from "../infrastructure/candidate-documents.adapter";

// Run against a disposable fake-gcs-server with -scheme http -backend memory.
const port = process.env.HIRING_TEST_GCS_PORT;

it.runIf(port)(
  "round trips a private PDF through GCS, then erases only its own bytes",
  async () => {
    if (!port || !/^[1-9]\d{0,4}$/.test(port)) {
      throw new Error("Expected a loopback GCS emulator port");
    }
    const client = createGcsClient({
      apiEndpoint: `http://127.0.0.1:${port}`,
      projectId: "hiring-test",
    });
    const [bucket] = await client.createBucket(`hiring-test-${randomUUID()}`);
    try {
      const files = new CandidateDocumentsAdapter(
        new GcsObjectStorageAdapter(client, bucket.name),
        {
          STORAGE_KEY_PREFIX: "test",
          MAX_UPLOAD_BYTES: undefined,
        }
      );
      const first = { tenantId: "tenant-a", workspaceId: "workspace-a" };
      const second = { ...first, workspaceId: "workspace-b" };
      const candidateId = randomUUID();
      const id = files.newId();
      const pdf = Buffer.from("%PDF-1.7 synthetic");
      await files.put(first, candidateId, id, pdf);
      await expect(files.read(first, candidateId, id)).resolves.toEqual(pdf);
      await expect(files.read(second, candidateId, id)).rejects.toMatchObject({ status: 404 });
      await files.put(second, candidateId, id, pdf);
      await Promise.all([
        files.remove(first, candidateId, id),
        files.remove(first, candidateId, id),
      ]);
      await files.remove(first, candidateId, id);
      await expect(files.read(first, candidateId, id)).rejects.toMatchObject({ status: 404 });
      await expect(files.read(second, candidateId, id)).resolves.toEqual(pdf);
      await files.remove(second, candidateId, id);
      const [remaining] = await bucket.getFiles();
      expect(remaining).toHaveLength(0);
    } finally {
      await bucket.deleteFiles();
      await bucket.delete();
    }
  },
  30_000
);
