import type { INestApplication } from "@nestjs/common";
import { json, urlencoded, type Request, type Response, type NextFunction } from "express";
import {
  REMOTE_MCP_CONNECTION_PATH,
  REMOTE_MCP_ISSUER_METADATA,
  REMOTE_MCP_ISSUER_PATH,
  REMOTE_MCP_RESOURCE_METADATA,
} from "../../application/services/remote-mcp-registration";

export function isRemoteMcpOAuthPath(rawPath: string) {
  const path = rawPath.toLowerCase().replace(/\/$/, "");
  return (
    path === REMOTE_MCP_RESOURCE_METADATA ||
    path === REMOTE_MCP_ISSUER_METADATA ||
    path.startsWith(`${REMOTE_MCP_ISSUER_PATH}/`)
  );
}

function isConnectionPath(rawPath: string) {
  const path = rawPath.toLowerCase();
  return (
    path === `/${REMOTE_MCP_CONNECTION_PATH}` || path.startsWith(`/${REMOTE_MCP_CONNECTION_PATH}/`)
  );
}

export function configureRemoteMcpOAuthTransport(app: INestApplication) {
  const parseForm = urlencoded({ limit: "8kb", extended: false, parameterLimit: 32 });
  const parseJson = json({ limit: "4kb" });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const rawPath = req.path;
    const pathname = new URL(req.originalUrl ?? req.url, "http://local").pathname;
    const workspace = pathname.match(/^(.*?)\/w\/[^/]+(\/.*)?$/);
    const unwrapped = workspace ? `${workspace[1]}${workspace[2] ?? "/"}` : pathname;
    const wrappedConnection = /^\/api\/bff\/identity\/mcp-connections(?:\/|$)/i.test(unwrapped);
    if (
      workspace &&
      (isRemoteMcpOAuthPath(unwrapped) || isConnectionPath(unwrapped) || wrappedConnection)
    ) {
      res.set("Cache-Control", "no-store").status(404).end();
      return;
    }
    const protocol = isRemoteMcpOAuthPath(rawPath);
    if (!protocol && !isConnectionPath(rawPath)) {
      return next();
    }
    res.set({
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
    if (req.url.length > 4096) {
      res.status(414).json({ error: "invalid_request" });
      return;
    }
    if (protocol && req.method === "POST" && req.headers.origin !== undefined) {
      res.status(403).json({ error: "invalid_request" });
      return;
    }
    const parse = protocol ? parseForm : parseJson;
    parse(req, res, (error) => {
      if (error) {
        const status =
          typeof error === "object" && "status" in error && error.status === 413 ? 413 : 400;
        res.status(status).json({ error: "invalid_request" });
        return;
      }
      next();
    });
  });
}
