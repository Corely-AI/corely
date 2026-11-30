import { EnvService } from "@corely/config";
import { remoteMcpTasksScope } from "@corely/contracts";
import { Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";

export const REMOTE_MCP_CRYPTO = Symbol("identity/remote-mcp-crypto");
export const REMOTE_MCP_RESOURCE_METADATA = "/.well-known/oauth-protected-resource/mcp";
export const REMOTE_MCP_ISSUER_PATH = "/oauth/mcp";
export const REMOTE_MCP_ISSUER_METADATA = `/.well-known/oauth-authorization-server${REMOTE_MCP_ISSUER_PATH}`;
export const REMOTE_MCP_CONNECTION_PATH = "identity/mcp-connections";

const origin = z
  .string()
  .url()
  .max(256)
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" && value === url.origin;
  });

const redirect = z
  .string()
  .url()
  .max(512)
  .refine((value) => {
    const url = new URL(value);
    return (
      !url.hash &&
      !url.username &&
      !url.password &&
      !["code", "state", "error", "iss"].some((key) => url.searchParams.has(key)) &&
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))
    );
  });

const client = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(80),
    redirectUris: z.array(redirect).min(1).max(8),
  })
  .strict();

@Injectable()
export class RemoteMcpRegistration {
  readonly enabled: boolean;
  readonly environment: string;
  readonly apiOrigin: string;
  readonly backofficeOrigin: string;
  readonly issuer: string;
  readonly resource: string;
  readonly secret: string;
  private readonly clients: Map<string, z.infer<typeof client>>;

  constructor(env: EnvService) {
    this.enabled = env.getValue("CORELY_REMOTE_MCP_GRANTS_ENABLED");
    this.environment = env.APP_ENV;
    this.apiOrigin = "";
    this.backofficeOrigin = "";
    this.issuer = "";
    this.resource = "";
    this.secret = "";
    this.clients = new Map();
    if (!this.enabled) {
      return;
    }
    try {
      this.apiOrigin = origin.parse(env.getValue("CORELY_REMOTE_MCP_API_ORIGIN"));
      this.backofficeOrigin = origin.parse(env.getValue("CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN"));
      this.secret = z
        .string()
        .regex(/^[a-f0-9]{64}$/i)
        .parse(env.getValue("CORELY_REMOTE_MCP_SECRET"));
      const clients = z
        .array(client)
        .min(1)
        .max(16)
        .parse(JSON.parse(env.getValue("CORELY_REMOTE_MCP_CLIENTS") ?? "[]"));
      for (const entry of clients) {
        if (this.clients.has(entry.id)) {
          throw new Error("Duplicate client");
        }
        this.clients.set(entry.id, entry);
      }
    } catch {
      throw new Error("Set valid remote MCP API and Backoffice origins, registrations and secret");
    }
    this.issuer = `${this.apiOrigin}${REMOTE_MCP_ISSUER_PATH}`;
    this.resource = `${this.apiOrigin}/mcp`;
  }

  assertEnabled() {
    if (!this.enabled) {
      throw new NotFoundException();
    }
  }

  client(id: string, redirectUri: string) {
    const entry = this.clients.get(id);
    return entry?.redirectUris.includes(redirectUri) ? entry : undefined;
  }

  resourceMetadata() {
    this.assertEnabled();
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      scopes_supported: [remoteMcpTasksScope],
      bearer_methods_supported: ["header"],
    };
  }

  issuerMetadata() {
    this.assertEnabled();
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/authorize`,
      token_endpoint: `${this.issuer}/token`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [remoteMcpTasksScope],
    };
  }
}
