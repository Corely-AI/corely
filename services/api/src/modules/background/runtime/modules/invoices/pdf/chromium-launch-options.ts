import type { BrowserContextOptions, LaunchOptions } from "playwright";

/**
 * Environment variables Chromium needs to start and render fonts. Everything else in the API
 * process environment (database URLs, API keys, signing secrets) is withheld from the browser
 * process, so a compromised renderer cannot read it from its own environment.
 */
const CHROMIUM_ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TZ",
  "LANG",
  "LC_ALL",
  "FONTCONFIG_FILE",
  "FONTCONFIG_PATH",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
] as const;

type Env = Record<string, string | undefined>;

export function buildChromiumEnv(env: Env): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of CHROMIUM_ENV_ALLOWLIST) {
    const value = env[key];
    if (value) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Chromium's sandbox needs a non-root user and namespace support from the container runtime,
 * which the default API image does not provide. Deployments that do provide it opt in with
 * PLAYWRIGHT_CHROMIUM_SANDBOX=true.
 */
export function buildChromiumLaunchOptions(env: Env): LaunchOptions {
  return {
    headless: true,
    executablePath: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    chromiumSandbox: env.PLAYWRIGHT_CHROMIUM_SANDBOX === "true",
    env: buildChromiumEnv(env),
  };
}

/**
 * Invoice HTML is generated server-side and is fully self-contained: it has no scripts and no
 * external resources. Rendering pages therefore run without JavaScript and without network access.
 */
export const INVOICE_RENDER_PAGE_OPTIONS: BrowserContextOptions = {
  javaScriptEnabled: false,
  offline: true,
};
