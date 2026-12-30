import "reflect-metadata";
import { configureSsoSessionTransport } from "./modules/identity/adapters/http/sso-session-transport";
import { configureRemoteMcpHttpTransport } from "./modules/remote-mcp/adapters/http/remote-mcp-http-transport";
import { loadEnv } from "@corely/config";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import * as path from "path";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { json, urlencoded, type ErrorRequestHandler } from "express";
import { configureSsoHttpTransport } from "./modules/identity/adapters/http/sso-http-transport";
import { configureRemoteMcpOAuthTransport } from "./modules/identity/adapters/http/remote-mcp-oauth-transport";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";
import { configureMobileSupportTransport } from "./modules/issues/http/mobile-support-transport";
import { ProblemDetailsExceptionFilter } from "./shared/exceptions/problem-details.filter";
import { setupTracing, shutdownTracing } from "./shared/observability/setup-tracing";

// Load env files before anything else
loadEnv();

async function bootstrap() {
  const logger = new Logger("Bootstrap");
  const startedAt = Date.now();

  await setupTracing("corely-api");

  logger.log("Starting Nest factory");
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ["log", "error", "warn", "debug", "verbose"],
    bodyParser: false,
  });

  configureRemoteMcpHttpTransport(app);
  configureRemoteMcpOAuthTransport(app);
  configureSsoSessionTransport(app);
  configureSsoHttpTransport(app);
  // This public counter accepts only a tiny, uncompressed JSON payload.
  app.use("/auth/signup-metrics", json({ limit: 256, inflate: false }));
  const supportChatBodyError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    const status = (error as { status?: unknown } | null)?.status;
    if (status === 400 || status === 413 || status === 415) {
      res.status(status).end();
    } else {
      next(error);
    }
  };
  app.use(
    "/public/support-chat",
    json({ limit: "300kb", inflate: false, type: () => true }),
    supportChatBodyError
  );
  configureMobileSupportTransport(app);

  app.use(
    json({
      limit: "50mb",
      verify: (req, _res, buf) => {
        (req as any).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use(
    urlencoded({
      limit: "50mb",
      extended: true,
      verify: (req, _res, buf) => {
        (req as any).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use(cookieParser());

  logger.log(
    `Nest application created in ${Date.now() - startedAt}ms; configuring CORS and Swagger`
  );

  // Register global exception filter (converts all errors to ProblemDetails)
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());

  if (process.env.NODE_ENV !== "production") {
    app.useStaticAssets(path.join(process.cwd(), "pdfs"), {
      prefix: "/__local/pdfs",
    });
  }

  // Swagger configuration
  const config = new DocumentBuilder()
    .setTitle("Corely API")
    .setDescription("Corely - AI-native workflows → ERP kernel")
    .setVersion("1.0")
    .addBearerAuth()
    .build();

  logger.log("Creating Swagger document");
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, document);

  logger.log("Initializing Nest application");
  await app.init();

  // Cloud Run injects PORT; fallback to 3000 for local dev
  const port = parseInt(process.env.PORT || "3000", 10);
  logger.log(`Starting HTTP server on port ${port}`);
  await app.listen(port, "0.0.0.0");

  logger.log(`[api] listening on http://localhost:${port}`);
  logger.log(`[api] swagger docs at http://localhost:${port}/docs`);
}

bootstrap().catch((err) => {
  const logger = new Logger("Bootstrap");
  logger.error("Bootstrap failed", err instanceof Error ? err.stack : `${err}`);
  void shutdownTracing();
  throw err;
});
