import { readFile } from "node:fs/promises";
import { join } from "node:path";

const directory = process.env.SUPPORT_EMAIL_FIXTURE_DIRECTORY;
if (
  process.env.NODE_ENV !== "test" ||
  process.env.RESEND_API_KEY !== "support-989-synthetic" ||
  !directory ||
  !process.env.DATABASE_URL?.includes("/helpdesk_test_989_e2e")
) {
  throw new Error("Support email provider fixture requires the dedicated disposable E2E API");
}

const actualFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "api.resend.com") {
    return actualFetch(input, init);
  }
  const message = /^\/emails\/receiving\/([a-f0-9-]{36})$/.exec(url.pathname);
  if (!message || (init?.method ?? "GET") !== "GET") {
    return Response.json(
      { message: "Synthetic support fixture does not send mail" },
      { status: 501 }
    );
  }
  try {
    const body = await readFile(join(directory, `${message[1]}.json`), "utf8");
    return new Response(body, { headers: { "content-type": "application/json" } });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return Response.json({ message: "Synthetic email is not ready" }, { status: 404 });
  }
};
