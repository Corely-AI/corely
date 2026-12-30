import type { INestApplication } from "@nestjs/common";
import { json, urlencoded, type Request, type Response, type NextFunction } from "express";
import { isSsoRoute } from "./sso-http-security";
import { isRemoteMcpOAuthPath } from "./remote-mcp-oauth-transport";

/** Install before the legacy body parsers. Keep credentialed legacy CORS off SSO. */
export function configureSsoHttpTransport(app: INestApplication) {
  const parseJson = json({ limit: "4kb" });
  const parseSupportProposal = json({ limit: "128kb" });
  const parseForm = urlencoded({ limit: "4kb", extended: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    // Match the public-workspace middleware, including prefixes and URL
    // normalization, before it can rewrite a protocol URL or log its proofs.
    const pathname = new URL(req.originalUrl ?? req.url, "http://local").pathname;
    const workspace = pathname.match(/^(.*?)\/w\/[^/]+(\/.*)?$/);
    const unwrapped = workspace ? `${workspace[1]}${workspace[2] ?? "/"}` : pathname;
    if (workspace && isSsoRoute(unwrapped)) {
      res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.status(404).end();
      return;
    }
    if (!isSsoRoute(req.path)) {
      return next();
    }
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    const parseBody =
      req.method === "POST" &&
      req.path === "/sso/cli/scheduled-support/operations/support.reply.propose"
        ? parseSupportProposal
        : parseJson;
    parseBody(req, res, (error) => {
      if (error) {
        return res.status(400).json({ message: "Invalid or oversized sign-in request" });
      }
      parseForm(req, res, (formError) => {
        if (formError) {
          return res.status(400).json({ message: "Invalid or oversized sign-in request" });
        }
        next();
      });
    });
  });
  app.enableCors((req: Request, callback) => {
    const path = (req.originalUrl ?? req.url).split("?")[0];
    const restricted = isSsoRoute(path) || isRemoteMcpOAuthPath(path);
    callback(null, { origin: !restricted, credentials: !restricted });
  });
}
