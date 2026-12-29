import { z } from "zod";
import {
  RegisterBookSchema,
  RegisterSheetHeadersSchema,
  SheetDigestSchema,
  SheetPreviewSchema,
  SheetRecordSchema,
  SheetSettingsSchema,
  type SheetSource,
  type SheetConfigureSchema,
  type SheetPublishSchema,
} from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";

export function sheetRegisterClient(workspaceId: string) {
  const request = (path: string, method = "GET", data?: unknown) =>
    apiClient.request(
      `/integrations/google-sheets${path}`,
      {
        method,
        headers: { "X-Workspace-Id": workspaceId, "Content-Type": "application/json" },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
      { workspaceScope: "none" }
    );
  const forSource = ({ id, kind }: SheetSource) => `/sources/${kind}/${encodeURIComponent(id)}`;
  return {
    settings: async () => SheetSettingsSchema.parse(await request("/settings")),
    start: async () =>
      z
        .object({ consentUrl: z.string().url(), browserProof: z.string() })
        .parse(await request("/consent", "POST")),
    complete: async (ticket: string, browserProof: string) =>
      SheetSettingsSchema.parse(
        await request("/consent/complete", "POST", { ticket, browserProof })
      ),
    disconnect: async () => SheetSettingsSchema.parse(await request("/connection", "DELETE")),
    async picker(): Promise<{ accessToken: string; apiKey: string; appId: string }> {
      const { accessToken, apiKey, appId } = z
        .object({
          accessToken: z.string().min(1),
          apiKey: z.string().min(1),
          appId: z.string().min(1),
        })
        .parse(await request("/picker", "POST"));
      if (!accessToken || !apiKey || !appId) throw new Error("Missing Google Picker grant.");
      return { accessToken, apiKey, appId };
    },
    inspect: async (id: string) =>
      RegisterBookSchema.parse(await request(`/workbook/${encodeURIComponent(id)}`)),
    headers: async (input: { workbookId: string; tabId: number; headerRow: number }) =>
      z
        .object({
          headers: RegisterSheetHeadersSchema,
          headersVersion: SheetDigestSchema,
          workbook: z.string(),
          tab: z.string(),
        })
        .parse(await request("/headers", "POST", input)),
    save: async (mapping: z.infer<typeof SheetConfigureSchema>) =>
      SheetSettingsSchema.parse(await request("/mapping", "PUT", mapping)),
    history: async (source: SheetSource) =>
      z.array(SheetRecordSchema).parse(await request(forSource(source))),
    preview: async (source: SheetSource) =>
      SheetPreviewSchema.parse(await request(`${forSource(source)}/preview`)),
    publish: async (source: SheetSource, command: z.infer<typeof SheetPublishSchema>) =>
      SheetRecordSchema.parse(await request(forSource(source), "POST", command)),
  };
}
