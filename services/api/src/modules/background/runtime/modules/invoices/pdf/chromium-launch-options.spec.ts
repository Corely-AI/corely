import { describe, expect, it } from "vitest";
import {
  INVOICE_RENDER_PAGE_OPTIONS,
  buildChromiumEnv,
  buildChromiumLaunchOptions,
} from "./chromium-launch-options";

const apiEnv = {
  PATH: "/usr/local/bin:/usr/bin",
  HOME: "/root",
  TZ: "Europe/Berlin",
  DATABASE_URL: "postgresql://user:secret@db:5432/corely",
  OPENAI_API_KEY: "sk-secret",
  JWT_SECRET: "jwt-secret",
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: "/usr/bin/chromium",
};

describe("buildChromiumEnv", () => {
  it("passes only the allowlisted variables to Chromium", () => {
    expect(buildChromiumEnv(apiEnv)).toEqual({
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/root",
      TZ: "Europe/Berlin",
    });
  });

  it("omits allowlisted variables that are unset or empty", () => {
    expect(buildChromiumEnv({ PATH: "/usr/bin", HOME: "", TZ: undefined })).toEqual({
      PATH: "/usr/bin",
    });
  });
});

describe("buildChromiumLaunchOptions", () => {
  it("uses the packaged executable and withholds API secrets", () => {
    const options = buildChromiumLaunchOptions(apiEnv);

    expect(options.headless).toBe(true);
    expect(options.executablePath).toBe("/usr/bin/chromium");
    expect(options.chromiumSandbox).toBe(false);
    expect(options.env).not.toHaveProperty("DATABASE_URL");
    expect(options.env).not.toHaveProperty("OPENAI_API_KEY");
    expect(options.env).not.toHaveProperty("JWT_SECRET");
  });

  it("falls back to Playwright's browser when no executable is configured", () => {
    expect(buildChromiumLaunchOptions({ PATH: "/usr/bin" }).executablePath).toBeUndefined();
  });

  it("enables the Chromium sandbox only when explicitly requested", () => {
    expect(
      buildChromiumLaunchOptions({ PLAYWRIGHT_CHROMIUM_SANDBOX: "true" }).chromiumSandbox
    ).toBe(true);
    expect(buildChromiumLaunchOptions({ PLAYWRIGHT_CHROMIUM_SANDBOX: "1" }).chromiumSandbox).toBe(
      false
    );
  });
});

describe("INVOICE_RENDER_PAGE_OPTIONS", () => {
  it("renders without JavaScript or network access", () => {
    expect(INVOICE_RENDER_PAGE_OPTIONS).toEqual({ javaScriptEnabled: false, offline: true });
  });
});
