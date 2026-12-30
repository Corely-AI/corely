import { resolvePublicApiBaseUrl } from "@corely/public-api-client";

const maxBytes = 300 * 1024;
const failure = (status: number) => new Response(null, { status });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(request.url).origin !== origin) return failure(403);
  if (request.headers.get("content-type") !== "application/json" || !request.body)
    return failure(415);
  let length = 0;
  const chunks: Uint8Array[] = [];
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      return failure(413);
    }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks);
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((value) => value.trim())
    .filter((value) => /^corely_support_chat_[a-f0-9]{16}=[A-Za-z0-9_-]{43}$/.test(value))
    .slice(0, 50)
    .join("; ");
  try {
    const upstream = await fetch(new URL("/public/support-chat", resolvePublicApiBaseUrl()), {
      method: "POST",
      headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const headers = new Headers({
      "content-type": "application/json",
      "cache-control": "private, no-store",
    });
    const issued = upstream.headers.get("set-cookie");
    if (issued && /^corely_support_chat_[a-f0-9]{16}=/.test(issued))
      headers.set("set-cookie", issued);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return failure(503);
  }
}
