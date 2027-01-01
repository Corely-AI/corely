import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const keyring = [
  'const { Entry } = await import("@napi-rs/keyring");',
  'const entry = new Entry("Corely CLI", process.env.CORELY_URL);',
  "if (process.env.FINANCE_FIXTURE_TOKEN) entry.setPassword(process.env.FINANCE_FIXTURE_TOKEN);",
  "else entry.deletePassword();",
].join("\n");

// Expose the local disposable API through the same URL boundary used by the packed CLI.
// The provider URL is handled with synthetic bytes, without giving it the CLI credential.
const transport = [
  "const original = globalThis.fetch;",
  "globalThis.fetch = async (input, options) => {",
  "  const url = new URL(input instanceof Request ? input.url : input);",
  "  const headers = new Headers(options?.headers);",
  '  if (url.hostname === "download.test") {',
  '    if (headers.has("authorization") || headers.has("cookie")) throw new Error("Credentials reached storage");',
  '    return new Response(Buffer.from(process.env.FINANCE_FIXTURE_FILE, "base64"));',
  "  }",
  '  if (url.origin !== process.env.CORELY_URL || !url.pathname.startsWith("/sso/cli/")) {',
  '    throw new Error("Packed fixture blocked an external request");',
  "  }",
  '  const path = url.pathname.endsWith("/account") ? url.pathname : url.pathname.slice("/sso/cli".length);',
  '  headers.set("x-corely-sso-origin", url.origin);',
  '  headers.set("x-corely-sso-proxy-key", process.env.FINANCE_FIXTURE_PROXY_KEY);',
  "  return original(process.env.FINANCE_FIXTURE_API + path + url.search, { ...options, headers });",
  "};",
].join("\n");

export async function packedFinanceCli(input: {
  bin: string;
  origin: string;
  api: string;
  token: string;
  proxyKey: string;
  bytes: Buffer;
}) {
  const directory = await mkdtemp(join(tmpdir(), "corely-packed-finance-"));
  const preload = join(directory, "local-transport.mjs");
  await writeFile(preload, transport, { flag: "wx" });
  const env = {
    ...process.env,
    CORELY_URL: input.origin,
    FINANCE_FIXTURE_API: input.api,
    FINANCE_FIXTURE_PROXY_KEY: input.proxyKey,
    FINANCE_FIXTURE_FILE: input.bytes.toString("base64"),
  };
  const cwd = dirname(input.bin);
  try {
    await execute(process.execPath, ["--input-type=module", "-e", keyring], {
      cwd,
      env: { ...env, FINANCE_FIXTURE_TOKEN: input.token },
    });
  } catch {
    await rm(directory, { recursive: true, force: true });
    throw new Error("Could not initialize the disposable packed CLI keyring entry");
  }
  return {
    directory,
    async run(...args: string[]) {
      let output: string;
      try {
        const { stdout } = await execute(
          process.execPath,
          ["--import", pathToFileURL(preload).href, input.bin, ...args, "--json"],
          {
            cwd,
            env,
            timeout: 65_000,
          }
        );
        output = stdout;
      } catch (error) {
        if (!(error instanceof Error) || !("stdout" in error) || typeof error.stdout !== "string") {
          throw new Error("The packed CLI did not return a JSON result");
        }
        output = error.stdout;
        if (!output.trim()) {
          const code =
            "stderr" in error && typeof error.stderr === "string"
              ? error.stderr.match(/ERR_[A-Z_]+/)?.[0]
              : undefined;
          throw new Error(`The packed CLI failed before writing JSON${code ? ` (${code})` : ""}`);
        }
      }
      return JSON.parse(output) as unknown;
    },
    async close() {
      try {
        await execute(process.execPath, ["--input-type=module", "-e", keyring], { cwd, env });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}
