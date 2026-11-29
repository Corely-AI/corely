import type { EnvService } from "@corely/config";
import { ForbiddenException } from "@nestjs/common";

export function financeBackofficeOrigin(env: EnvService): string | undefined {
  const configured = env.getValue("CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN") ?? env.WEB_BASE_URL;
  if (!configured || !URL.canParse(configured)) {
    return undefined;
  }
  const url = new URL(configured);
  return url.protocol === "http:" || url.protocol === "https:" ? url.origin : undefined;
}

export function financeBackofficeLink(env: EnvService, path: string): URL {
  const origin = financeBackofficeOrigin(env);
  if (!origin) {
    throw new ForbiddenException("Backoffice origin unavailable");
  }
  const url = new URL(path, origin);
  if (url.origin !== origin) {
    throw new ForbiddenException("Invalid Backoffice source");
  }
  return url;
}
