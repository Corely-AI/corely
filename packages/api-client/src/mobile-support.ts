import {
  CustomerChannelMessageInputSchema,
  CustomerThreadIdSchema,
  CustomerThreadListSchema,
  CustomerThreadPageSchema,
  MobileSupportAttachmentSchema,
  MobileSupportIntegrationIdSchema,
  MobileSupportStatusSchema,
  type CustomerChannelMessageInput,
  type CustomerChannelPageQuery,
} from "@corely/contracts";
import { request, type RequestOptions } from "./http/request";

type MobileSupportConfig = {
  apiOrigin: string;
  integrationId: string;
  accessToken(): Promise<string>;
};

export function createMobileSupportClient(config: MobileSupportConfig) {
  const origin = new URL(config.apiOrigin);
  if (
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
      ))
  ) {
    throw new Error("Provide an HTTPS mobile support API origin");
  }
  const id = MobileSupportIntegrationIdSchema.parse(config.integrationId);
  const root = origin.origin + "/public/support-mobile/" + id;
  function pageSuffix(page?: CustomerChannelPageQuery) {
    const query = new URLSearchParams();
    if (page?.after !== undefined) query.set("after", String(page.after));
    if (page?.limit !== undefined) query.set("limit", String(page.limit));
    const encoded = query.toString();
    return encoded ? "?" + encoded : "";
  }
  const call = async (
    path: string,
    options: Pick<RequestOptions, "method" | "body" | "parseJson"> = {}
  ) =>
    request({
      ...options,
      url: root + path,
      accessToken: await config.accessToken(),
      credentials: "omit",
      redirect: "error",
      // The durable outbox explicitly retries writes using the original idempotency key.
      retry: { maxAttempts: 1 },
    });
  const thread = (id: string) => "/threads/" + CustomerThreadIdSchema.parse(id);
  const write = (path: string, input: CustomerChannelMessageInput) =>
    call(path, { method: "POST", body: CustomerChannelMessageInputSchema.parse(input) });
  return {
    status: async () => MobileSupportStatusSchema.parse(await call("/status")),
    list: async (page?: CustomerChannelPageQuery) =>
      CustomerThreadListSchema.parse(await call("/threads" + pageSuffix(page))),
    read: async (id: string, page?: CustomerChannelPageQuery) =>
      CustomerThreadPageSchema.parse(await call(thread(id) + pageSuffix(page))),
    start: async (input: CustomerChannelMessageInput) =>
      CustomerThreadPageSchema.parse(await write("/threads", input)),
    followUp: async (id: string, input: CustomerChannelMessageInput) =>
      CustomerThreadPageSchema.parse(await write(thread(id) + "/messages", input)),
    attachment: async (id: string, attachmentId: string) =>
      MobileSupportAttachmentSchema.parse(
        await call(thread(id) + "/attachments/" + CustomerThreadIdSchema.parse(attachmentId))
      ),
    logout: async () => {
      await call("/session", { method: "DELETE", parseJson: false });
    },
  };
}

export type MobileSupportClient = ReturnType<typeof createMobileSupportClient>;
