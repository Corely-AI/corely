import type { INestApplication } from "@nestjs/common";
import { json, type NextFunction, type Request, type Response } from "express";

/** Configure the bounded mobile body before the general API parsers. */
export function configureMobileSupportTransport(app: INestApplication): void {
  const parseJson = json({ limit: "300kb", inflate: false });
  app.use("/public/support-mobile", (request: Request, response: Response, next: NextFunction) => {
    const hasBody =
      Boolean(request.headers["transfer-encoding"]) ||
      Number(request.headers["content-length"] ?? 0) > 0;
    if ((request.method === "POST" || hasBody) && !request.is("application/json")) {
      response.status(415).end();
      return;
    }
    parseJson(request, response, (error?: unknown) => {
      const status = (error as { status?: unknown } | undefined)?.status;
      if (status === 400 || status === 413 || status === 415) {
        response.status(status).end();
      } else {
        next(error);
      }
    });
  });
}
