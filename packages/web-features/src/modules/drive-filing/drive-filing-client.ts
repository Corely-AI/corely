import {
  DriveFilingFolderSchema,
  DriveFilingPreviewSchema,
  DriveFilingRecordSchema,
  DriveFilingSettingsSchema,
  type DriveFilingSource,
  type FileInDriveSchema,
  type SaveDriveDestinationSchema,
} from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { z } from "zod";

export function driveFilingClient(workspaceId: string) {
  const request = (path: string, method = "GET", data?: unknown) =>
    apiClient.request(
      `/integrations/google-drive${path}`,
      {
        method,
        headers: { "X-Workspace-Id": workspaceId, "Content-Type": "application/json" },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
      { workspaceScope: "none" }
    );
  const sourcePath = (source: DriveFilingSource) =>
    `/sources/${source.kind}/${encodeURIComponent(source.id)}`;
  return {
    settings: async () => DriveFilingSettingsSchema.parse(await request("/settings")),
    start: async () =>
      z
        .object({
          consentUrl: z.string().url(),
          browserProof: z.string(),
        })
        .parse(await request("/consent", "POST")),
    complete: async (ticket: string, browserProof: string) =>
      DriveFilingSettingsSchema.parse(
        await request("/consent/complete", "POST", { ticket, browserProof })
      ),
    disconnect: async () => DriveFilingSettingsSchema.parse(await request("/connection", "DELETE")),
    async picker(): Promise<{ accessToken: string; appId: string; apiKey: string }> {
      const { accessToken, appId, apiKey } = z
        .object({
          accessToken: z.string().min(1),
          appId: z.string().min(1),
          apiKey: z.string().min(1),
        })
        .parse(await request("/picker", "POST"));
      if (!accessToken || !appId || !apiKey) {
        throw new Error("Missing Google Picker grant.");
      }
      return { accessToken, appId, apiKey };
    },
    folderPreview: async (folderId: string, template: string) =>
      z
        .object({ folder: DriveFilingFolderSchema, filename: z.string() })
        .parse(await request("/folder-preview", "POST", { folderId, template })),
    save: async (input: z.infer<typeof SaveDriveDestinationSchema>) =>
      DriveFilingSettingsSchema.parse(await request("/destination", "PUT", input)),
    history: async (source: DriveFilingSource) =>
      z.array(DriveFilingRecordSchema).parse(await request(sourcePath(source))),
    preview: async (source: DriveFilingSource) =>
      DriveFilingPreviewSchema.parse(await request(`${sourcePath(source)}/preview`)),
    file: async (source: DriveFilingSource, input: z.infer<typeof FileInDriveSchema>) =>
      z.array(DriveFilingRecordSchema).parse(await request(sourcePath(source), "POST", input)),
    job: async (source: DriveFilingSource, id: string, action: "retry" | "verify") =>
      DriveFilingRecordSchema.parse(
        await request(`${sourcePath(source)}/jobs/${encodeURIComponent(id)}/${action}`, "POST")
      ),
  };
}
