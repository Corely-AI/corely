import { createHash } from "node:crypto";
import type { EnvService } from "@corely/config";
import type { MailOAuthFetch } from "../infrastructure/oauth/http-mail-oauth-provider.adapter";

/** Synthetic OAuth client settings; never real credentials. */
export function fakeMailOAuthEnv(overrides: Partial<Record<string, string>> = {}): EnvService {
  return {
    INTEGRATIONS_SECRET_KEY: "synthetic-integrations-key",
    API_BASE_URL: "https://api.example.test",
    WEB_BASE_URL: "https://app.example.test",
    GOOGLE_MAIL_OAUTH_CLIENT_ID: "synthetic-google-client",
    GOOGLE_MAIL_OAUTH_CLIENT_SECRET: "synthetic-google-secret",
    MICROSOFT_MAIL_OAUTH_CLIENT_ID: "synthetic-microsoft-client",
    MICROSOFT_MAIL_OAUTH_CLIENT_SECRET: "synthetic-microsoft-secret",
    MICROSOFT_MAIL_OAUTH_TENANT: "organizations",
    ...overrides,
  } as unknown as EnvService;
}

const GOOGLE_SCOPES =
  "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly";
const MICROSOFT_SCOPES = "openid email profile User.Read Mail.Send Mail.Read";

export interface RecordedRequest {
  url: string;
  method: string;
  form: Record<string, string>;
  authorization: string | null;
}

/**
 * In-memory stand-in for Google / Microsoft token and profile endpoints. Codes are single-use and
 * PKCE is checked: the code is accepted only with the verifier whose S256 hash was registered.
 */
export class FakeMailOAuthServer {
  readonly requests: RecordedRequest[] = [];
  readonly revokedRefreshTokens = new Set<string>();
  address = "owner@example.test";
  grantedScopes: string | null = null;
  issueRefreshToken = true;
  rotateRefreshTokens = true;
  failNextTokenRequestWith: number | null = null;
  /** Runs while a refresh request is "in flight", to simulate a concurrent writer. */
  duringRefresh: (() => Promise<void>) | null = null;
  private readonly challenges = new Map<string, string>();
  private readonly usedCodes = new Set<string>();
  private counter = 0;

  /** Registers the code the "provider" will redirect with, bound to the PKCE challenge. */
  issueCode(codeChallenge: string, code = "synthetic-code-" + ++this.counter) {
    this.challenges.set(code, codeChallenge);
    return code;
  }

  readonly fetch: MailOAuthFetch = async (input, init) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const form = Object.fromEntries(new URLSearchParams(String(init.body ?? "")));
    this.requests.push({
      url: url.origin + url.pathname,
      method: init.method ?? "GET",
      form,
      authorization: headers.get("Authorization"),
    });
    const provider =
      url.hostname === "oauth2.googleapis.com" || url.hostname === "openidconnect.googleapis.com"
        ? "google"
        : "microsoft";
    if (url.pathname.endsWith("/token")) {
      if (form.grant_type === "refresh_token" && this.duringRefresh) {
        const during = this.duringRefresh;
        this.duringRefresh = null;
        await during();
      }
      return this.token(provider, form);
    }
    if (url.hostname === "openidconnect.googleapis.com") {
      return json(200, { sub: "synthetic-sub", email: this.address, email_verified: true });
    }
    if (url.hostname === "graph.microsoft.com") {
      return json(200, { mail: this.address, userPrincipalName: this.address });
    }
    return json(404, { error: "not_found" });
  };

  private token(provider: "google" | "microsoft", form: Record<string, string>) {
    if (this.failNextTokenRequestWith) {
      const status = this.failNextTokenRequestWith;
      this.failNextTokenRequestWith = null;
      return json(status, { error: "temporarily_unavailable" });
    }
    const scope = this.grantedScopes ?? (provider === "google" ? GOOGLE_SCOPES : MICROSOFT_SCOPES);
    const access = `synthetic-access-${provider}-${++this.counter}`;
    if (form.grant_type === "authorization_code") {
      const challenge = this.challenges.get(form.code);
      if (
        !challenge ||
        this.usedCodes.has(form.code) ||
        createHash("sha256")
          .update(form.code_verifier ?? "")
          .digest("base64url") !== challenge
      ) {
        return json(400, { error: "invalid_grant" });
      }
      this.usedCodes.add(form.code);
      return json(200, {
        access_token: access,
        expires_in: 3599,
        scope,
        token_type: "Bearer",
        ...(this.issueRefreshToken
          ? { refresh_token: `synthetic-refresh-${provider}-${this.counter}` }
          : {}),
      });
    }
    if (form.grant_type === "refresh_token") {
      if (!form.refresh_token || this.revokedRefreshTokens.has(form.refresh_token)) {
        return json(400, { error: "invalid_grant", error_description: "Token has been revoked." });
      }
      return json(200, {
        access_token: access,
        expires_in: 3599,
        scope,
        token_type: "Bearer",
        ...(this.rotateRefreshTokens
          ? { refresh_token: `synthetic-refresh-${provider}-${this.counter}` }
          : {}),
      });
    }
    return json(400, { error: "unsupported_grant_type" });
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
