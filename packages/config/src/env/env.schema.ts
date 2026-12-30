import { z } from "zod";

/**
 * Zod schema for environment variables.
 * Validates and coerces types for all required and optional env vars.
 */
export const envSchema = z.object({
  // ============================================================================
  // COMMON SETTINGS
  // ============================================================================
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ENV: z.string().default("dev"),
  LOG_LEVEL: z.enum(["error", "warn", "info", "debug", "verbose"]).default("info"),

  // ============================================================================
  // POSTGRES DATABASE
  // ============================================================================
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection string"),

  // ============================================================================
  // REDIS CACHE & QUEUE
  // ============================================================================
  REDIS_URL: z.string().url("REDIS_URL must be a valid Redis connection string").optional(),
  WORKFLOW_QUEUE_DRIVER: z.enum(["memory", "cloudtasks", "vercel"]).optional(),
  VERCEL_WORKFLOW_QUEUE_REGION: z
    .string()
    .regex(/^[a-z]{3}[0-9]+$/)
    .optional(),
  VERCEL_WORKFLOW_QUEUE_NAMESPACE: z
    .string()
    .regex(/^[a-z0-9-]{1,48}$/)
    .optional(),
  WORKFLOW_CLOUDTASKS_LOCATION: z.string().optional(),
  WORKFLOW_CLOUDTASKS_QUEUE_PREFIX: z.string().optional(),
  WORKFLOW_CLOUDTASKS_TARGET_BASE_URL: z.string().url().optional(),
  WORKFLOW_CLOUDTASKS_SERVICE_ACCOUNT: z.string().optional(),
  WORKFLOW_QUEUE_SECRET: z.string().optional(),
  JOB_SCHEDULER_DRIVER: z.enum(["noop", "cloudtasks"]).optional(),
  GCP_PROJECT_ID: z.string().optional(),
  GCP_LOCATION: z.string().optional(),
  CLOUD_TASKS_QUEUE_NAME: z.string().optional(),
  WORKER_BASE_URL: z.string().url().optional(),
  CLOUD_TASKS_INVOKER_SERVICE_ACCOUNT_EMAIL: z.string().optional(),

  // ============================================================================
  // PORTS
  // ============================================================================
  PORT: z.coerce.number().int().positive().default(3000),
  WEB_PORT: z.coerce.number().int().positive().default(8080),
  MOCK_PORT: z.coerce.number().int().positive().default(4000),
  WORKER_PORT: z.coerce.number().int().positive().default(3001),
  DIRECTORY_PUBLIC_TENANT_ID: z.string().optional(),
  DIRECTORY_PUBLIC_WORKSPACE_ID: z.string().optional(),
  DIRECTORY_LEADS_NOTIFY_EMAIL: z.string().email().optional(),

  // ============================================================================
  // WORKER
  // ============================================================================
  API_BASE_URL: z.string().url().optional(),
  WORKER_API_SERVICE_TOKEN: z.string().optional(),
  ELSTER_GATEWAY_BASE_URL: z.string().url().optional(),
  ELSTER_GATEWAY_API_KEY: z.string().optional(),
  ELSTER_GATEWAY_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  ELSTER_GATEWAY_DEFAULT_CERTIFICATE_REF: z.string().optional(),

  // Worker Tick Configuration
  WORKER_TICK_RUNNERS: z.string().optional(),
  WORKER_TICK_OVERALL_MAX_MS: z.coerce.number().int().positive().optional(),
  WORKER_TICK_RUNNER_MAX_MS: z.coerce.number().int().positive().optional(),
  WORKER_TICK_RUNNER_MAX_ITEMS: z.coerce.number().int().positive().optional(),
  WORKER_TICK_SHARD_INDEX: z.coerce.number().int().min(0).optional(),
  WORKER_TICK_SHARD_COUNT: z.coerce.number().int().positive().optional(),
  WORKER_DISABLE_POLLING: z.string().optional(),
  WORKER_TICK_LOOP_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
  WORKER_TICK_LOOP_MAX_JITTER_MS: z.coerce.number().int().min(0).default(2_000),
  WORKER_TICK_LOOP_ERROR_BACKOFF_MS: z.coerce.number().int().positive().default(30_000),
  WORKER_IDLE_BACKOFF_MIN_MS: z.coerce.number().int().positive().default(1_000),
  WORKER_IDLE_BACKOFF_MAX_MS: z.coerce.number().int().positive().default(30_000),
  WORKER_IDLE_BACKOFF_JITTER_MS: z.coerce.number().int().min(0).default(500),
  WORKER_BUSY_LOOP_DELAY_MS: z.coerce.number().int().min(0).default(250),
  WORKER_SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  OUTBOX_CONCURRENCY: z.coerce.number().int().positive().default(10),
  PDF_RENDER_CONCURRENCY: z.coerce.number().int().positive().default(2),
  OUTBOX_LEASE_DURATION_MS: z.coerce.number().int().positive().default(60_000),
  OUTBOX_LEASE_HEARTBEAT_MS: z.coerce.number().int().positive().default(15_000),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(3),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().positive().default(5_000),
  OUTBOX_RETRY_MAX_MS: z.coerce.number().int().positive().default(120_000),
  OUTBOX_RETRY_JITTER_MS: z.coerce.number().int().min(0).default(500),
  CLASSES_BILLING_RUN_ENABLED: z
    .preprocess((value) => {
      if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(normalized)) {
          return true;
        }
        if (["false", "0", "no", "n"].includes(normalized)) {
          return false;
        }
      }
      return value;
    }, z.boolean())
    .default(true),
  CLASSES_BILLING_RUN_TIME: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("02:00"),
  CLASSES_BILLING_RUN_TIMEZONE: z.string().default("Europe/Berlin"),
  INVOICE_REMINDER_RUN_ENABLED: z
    .preprocess((value) => {
      if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(normalized)) {
          return true;
        }
        if (["false", "0", "no", "n"].includes(normalized)) {
          return false;
        }
      }
      return value;
    }, z.boolean())
    .default(true),
  INVOICE_REMINDER_RUN_TIME: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("08:00"),
  INVOICE_REMINDER_RUN_TIMEZONE: z.string().default("Europe/Berlin"),

  // ============================================================================
  // AI PROVIDERS
  // ============================================================================
  AI_MODEL_PROVIDER: z.enum(["openai", "anthropic"]).default("openai"),
  AI_MODEL_ID: z.string().default("gpt-4o-mini"),
  SPEECH_TO_TEXT_PROVIDER: z.enum(["openai", "google", "none"]).optional(),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  CRM_AI_ENABLED: z
    .preprocess((value) => {
      if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(normalized)) {
          return true;
        }
        if (["false", "0", "no", "n"].includes(normalized)) {
          return false;
        }
      }
      return value;
    }, z.boolean())
    .default(false),
  CRM_LEAD_REPLY_ASSIST_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CRM_AI_V2_ANALYTICS_ENABLED: z
    .preprocess((value) => {
      if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(normalized)) {
          return true;
        }
        if (["false", "0", "no", "n"].includes(normalized)) {
          return false;
        }
      }
      return value;
    }, z.boolean())
    .default(false),
  CRM_AI_INTENT_SENTIMENT_ENABLED: z
    .preprocess((value) => {
      if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(normalized)) {
          return true;
        }
        if (["false", "0", "no", "n"].includes(normalized)) {
          return false;
        }
      }
      return value;
    }, z.boolean())
    .default(false),

  // ============================================================================
  // EMAIL PROVIDERS
  // ============================================================================
  EMAIL_PROVIDER: z.enum(["resend", "sendgrid", "ses", "postmark"]).default("resend"),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM: z.string().optional(),
  RESEND_REPLY_TO: z.string().optional(),
  // The tenant that operates Corely. Only it may send CRM mail through the RESEND_* settings above;
  // every other tenant sends through its own mail connections.
  CORELY_TENANT_ID: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.string().optional()
  ),
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  INVOICE_EMAIL_RESEND_WEBHOOK_SECRET: z.string().optional(),
  EXPENSE_EMAIL_RESEND_WEBHOOK_SECRET: z.string().optional(),
  SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET: z.string().trim().optional(),
  SUPPORT_MOBILE_INTEGRATION_REGISTRATION: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_ENABLED: z.enum(["false", "true"]).optional(),
  SUPPORT_EMAIL_OUTBOUND_TENANT_ID: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_WORKSPACE_ID: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_FROM: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_REPLY_TO: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_RESEND_API_KEY: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_LOOKUP_API_KEY: z.string().trim().optional(),
  SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET: z.string().trim().optional(),
  EXPENSE_EMAIL_DOMAIN: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() || undefined : value),
    z
      .string()
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/)
      .optional()
  ),
  INVOICE_EMAIL_DOMAIN: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() || undefined : value),
    z
      .string()
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/)
      .optional()
  ),
  SUMUP_WEBHOOK_SECRET: z.string().optional(),
  MISA_EINVOICE_SANDBOX_TOKEN: z.string().trim().min(1).optional(),
  MISA_EINVOICE_SANDBOX_TENANT_ID: z.string().trim().min(1).optional(),
  MISA_EINVOICE_SANDBOX_WORKSPACE_ID: z.string().trim().min(1).optional(),
  MISA_EINVOICE_SANDBOX_TAX_CODE: z
    .string()
    .regex(/^[0-9]{10}(?:-[0-9]{3})?$/)
    .optional(),
  MISA_EINVOICE_SANDBOX_CALLBACK_SECRET: z.string().min(32).optional(),
  INTEGRATIONS_SECRET_KEY: z.string().optional(),
  // CRM mail OAuth clients. A provider is offered only when its client ID and secret are set.
  // Redirect URIs default to `${API_BASE_URL}/integrations/oauth/<kind>/callback`.
  GOOGLE_MAIL_OAUTH_CLIENT_ID: z.string().trim().min(1).optional(),
  GOOGLE_MAIL_OAUTH_CLIENT_SECRET: z.string().trim().min(1).optional(),
  GOOGLE_MAIL_OAUTH_REDIRECT_URI: z.string().url().optional(),
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID: z.string().trim().min(1).optional(),
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: z.string().trim().min(1).optional(),
  GOOGLE_CALENDAR_OAUTH_REDIRECT_URI: z.string().url().optional(),
  MICROSOFT_MAIL_OAUTH_CLIENT_ID: z.string().trim().min(1).optional(),
  MICROSOFT_MAIL_OAUTH_CLIENT_SECRET: z.string().trim().min(1).optional(),
  MICROSOFT_MAIL_OAUTH_REDIRECT_URI: z.string().url().optional(),
  // Microsoft Entra authority: "common", "organizations", "consumers" or a directory ID.
  MICROSOFT_MAIL_OAUTH_TENANT: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9.-]+$/)
    .default("common"),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_BILLING_PRICE_STARTER_MONTHLY: z.string().optional(),
  STRIPE_BILLING_PRICE_PRO_MONTHLY: z.string().optional(),
  STRIPE_BILLING_PRICE_MULTI_LOCATION_MONTHLY: z.string().optional(),
  STRIPE_BILLING_SUCCESS_URL: z.string().url().optional(),
  STRIPE_BILLING_CANCEL_URL: z.string().url().optional(),
  STRIPE_BILLING_PORTAL_RETURN_URL: z.string().url().optional(),

  // ============================================================================
  // OBJECT STORAGE (GCS)
  // ============================================================================
  STORAGE_PROVIDER: z.enum(["gcs", "s3", "local"]).default("gcs"),
  STORAGE_BUCKET: z.string().default("uploads"),
  STORAGE_S3_BUCKET: z.string().min(1).optional(),
  STORAGE_S3_ENDPOINT: z.string().url().optional(),
  STORAGE_S3_REGION: z.string().min(1).optional(),
  STORAGE_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  INVOICE_PDF_STORAGE_PROVIDER: z.enum(["gcs", "supabase"]).default("gcs"),
  SUPABASE_STORAGE_S3_ENDPOINT: z.string().url().optional(),
  SUPABASE_STORAGE_S3_REGION: z.string().min(1).optional(),
  SUPABASE_STORAGE_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  SUPABASE_STORAGE_INVOICE_BUCKET: z.string().min(1).optional(),
  STORAGE_KEY_PREFIX: z.string().optional(),
  SIGNED_URL_UPLOAD_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  SIGNED_URL_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().optional(),

  // Google Cloud
  GOOGLE_CLOUD_PROJECT: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),

  // ============================================================================
  // OBSERVABILITY
  // ============================================================================
  OBSERVABILITY_PROVIDER: z.enum(["none", "otel", "langfuse"]).default("none"),
  OBSERVABILITY_SAMPLE_RATIO: z.coerce.number().min(0).max(1).default(1),
  OBSERVABILITY_MASKING_MODE: z.enum(["off", "standard", "strict"]).default("standard"),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),
  LANGFUSE_BASE_URL: z.string().url().optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),

  // ============================================================================
  // SECURITY & AUTH
  // ============================================================================
  JWT_SECRET: z.string().optional(),
  CORELY_LAUNCH_INVOICE_ORIGIN: z.string().url().optional(),
  CORELY_LAUNCH_INVOICE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_LAUNCH_HR_ORIGIN: z.string().url().optional(),
  CORELY_LAUNCH_LEGACY_ORIGIN: z.string().url().optional(),
  WEB_BASE_URL: z.string().url().optional(),
  COACHING_PAID_BOOKING_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  COACHING_APPOINTMENT_PREP_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  BACKOFFICE_WEBMCP_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_SSO_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_CLI_AUTH_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_CLI_AGENT_GRANTS_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_CLI_SCHEDULED_SUPPORT_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_REMOTE_MCP_TRANSPORT_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_REMOTE_MCP_GRANTS_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_REMOTE_MCP_API_ORIGIN: z.string().optional(),
  CORELY_MCP_INVOICE_READ_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_MCP_INVOICE_WRITE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_MCP_INVOICE_APPROVAL_EPOCH: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .optional(),
  CORELY_MCP_EXPENSE_READ_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_MCP_EXPENSE_WRITE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  CORELY_MCP_EXPENSE_APPROVAL_EPOCH: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .optional(),
  CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN: z.string().optional(),
  CORELY_REMOTE_MCP_CLIENTS: z.string().optional(),
  CORELY_REMOTE_MCP_SECRET: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  CORELY_SSO_REGISTRATIONS: z.string().optional(),
  CORELY_SSO_SECRET: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  CORELY_SSO_PROXY_KEY: z.string().min(32).optional(),
  /** Encrypts CRM mail unsubscribe links; 64 hex characters. Batch email needs it. */
  CRM_MAIL_UNSUBSCRIBE_SECRET: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(60),
  CORELY_PROXY_KEY_APP: z.string().min(1).optional(),
  CORELY_PROXY_KEY_POS: z.string().min(1).optional(),
  CORELY_PROXY_KEY_CRM: z.string().min(1).optional(),

  // ============================================================================
  // CLOUD RUN / K8S MARKERS (for detection only, not user-configurable)
  // ============================================================================
  K_SERVICE: z.string().optional(),
  KUBERNETES_SERVICE_HOST: z.string().optional(),
  ECS_CONTAINER_METADATA_URI: z.string().optional(),
});

/**
 * Type representing the validated environment configuration.
 */
export type Env = z.infer<typeof envSchema>;

/**
 * List of environment variable keys that should be treated as secrets
 * and excluded from logs or debug output.
 */
export const SECRET_ENV_KEYS: ReadonlySet<keyof Env> = new Set([
  "STORAGE_S3_ACCESS_KEY_ID",
  "STORAGE_S3_SECRET_ACCESS_KEY",
  "DATABASE_URL",
  "REDIS_URL",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "RESEND_API_KEY",
  "RESEND_WEBHOOK_SECRET",
  "INVOICE_EMAIL_RESEND_WEBHOOK_SECRET",
  "EXPENSE_EMAIL_RESEND_WEBHOOK_SECRET",
  "SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET",
  "SUPPORT_MOBILE_INTEGRATION_REGISTRATION",
  "SUPPORT_EMAIL_OUTBOUND_RESEND_API_KEY",
  "SUPPORT_EMAIL_OUTBOUND_LOOKUP_API_KEY",
  "SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET",
  "SUMUP_WEBHOOK_SECRET",
  "MISA_EINVOICE_SANDBOX_TOKEN",
  "MISA_EINVOICE_SANDBOX_CALLBACK_SECRET",
  "MISA_EINVOICE_SANDBOX_TAX_CODE",
  "INTEGRATIONS_SECRET_KEY",
  "GOOGLE_MAIL_OAUTH_CLIENT_SECRET",
  "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
  "MICROSOFT_MAIL_OAUTH_CLIENT_SECRET",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "JWT_SECRET",
  "CORELY_SSO_SECRET",
  "CORELY_REMOTE_MCP_SECRET",
  "CORELY_SSO_PROXY_KEY",
  "CRM_MAIL_UNSUBSCRIBE_SECRET",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
  "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
  "LANGFUSE_SECRET_KEY",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "WORKFLOW_QUEUE_SECRET",
  "WORKER_API_SERVICE_TOKEN",
  "ELSTER_GATEWAY_API_KEY",
  "CORELY_PROXY_KEY_APP",
  "CORELY_PROXY_KEY_POS",
  "CORELY_PROXY_KEY_CRM",
]);

/**
 * Validates process.env against the schema and returns a typed Env object.
 * Throws a detailed error if validation fails.
 */
export function validateEnv(env: NodeJS.ProcessEnv = process.env): Env {
  // Preprocess env to trim surrounding quotes (common issue with shell exports)
  const cleanedEnv = Object.entries(env).reduce<Record<string, string | undefined>>(
    (acc, [key, value]) => {
      if (typeof value === "string") {
        const normalizedValue = value.replace(/^["'](.+)["']$/, "$1");
        acc[key] = normalizedValue.trim() === "" ? undefined : normalizedValue;
      } else {
        acc[key] = value;
      }
      return acc;
    },
    {}
  );

  try {
    const validatedEnv = envSchema.parse(cleanedEnv);

    if (validatedEnv.NODE_ENV === "production") {
      const missingProxyKeys = [
        "CORELY_PROXY_KEY_APP",
        "CORELY_PROXY_KEY_POS",
        "CORELY_PROXY_KEY_CRM",
      ].filter((key) => !validatedEnv[key as keyof Env]);

      if (missingProxyKeys.length > 0) {
        console.warn(
          `[config] Missing trusted surface proxy keys: ${missingProxyKeys.join(
            ", "
          )}. Requests without trusted proxy keys will fall back to the platform surface.`
        );
      }
    }

    return validatedEnv;
  } catch (error) {
    if (error instanceof z.ZodError) {
      const missingOrInvalid = error.errors.map((err) => {
        const path = err.path.join(".");
        const message = err.message;
        return `  - ${path}: ${message}`;
      });

      throw new Error(
        `Environment validation failed:\n${missingOrInvalid.join("\n")}\n\n` +
          `Please check your environment variables or .env files.`
      );
    }
    throw error;
  }
}
