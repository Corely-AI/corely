import { Inject, Injectable, Optional } from "@nestjs/common";
import { EnvService } from "@corely/config";
import type { MailOAuthProvider } from "@corely/contracts";
import {
  MAIL_OAUTH_SCOPES,
  normalizeAccountAddress,
  parseScopes,
  type MailOAuthTokenGrant,
} from "../../domain/mail-oauth-credentials";
import {
  MailOAuthGrantRevokedError,
  MailOAuthProviderError,
  type MailOAuthProviderPort,
} from "../../application/ports/mail-oauth.port";

export type MailOAuthFetch = (input: string, init: RequestInit) => Promise<Response>;
/** Optional override of `fetch` (tests use a fake that never reaches the network). */
export const MAIL_OAUTH_FETCH = "integrations/mail-oauth-fetch";

const REQUEST_TIMEOUT_MS = 15_000;

interface ProviderClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
}

@Injectable()
export class HttpMailOAuthProviderAdapter implements MailOAuthProviderPort {
  private readonly fetchImpl: MailOAuthFetch;

  constructor(
    private readonly env: EnvService,
    @Optional() @Inject(MAIL_OAUTH_FETCH) fetchImpl?: MailOAuthFetch
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  isConfigured(kind: MailOAuthProvider): boolean {
    return this.client(kind) !== null;
  }

  authorizationUrl(
    kind: MailOAuthProvider,
    input: { state: string; codeChallenge: string; loginHint?: string }
  ): string {
    const client = this.require(kind);
    const url = new URL(client.authorizeUrl);
    const params: Record<string, string> = {
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      response_type: "code",
      scope: MAIL_OAUTH_SCOPES[kind].request.join(" "),
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: "S256",
      ...(input.loginHint ? { login_hint: input.loginHint } : {}),
      ...(kind === "google_gmail"
        ? // A refresh token is issued only for offline access, and again only on fresh consent.
          { access_type: "offline", prompt: "consent", include_granted_scopes: "false" }
        : { response_mode: "query", prompt: "select_account" }),
    };
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }

  exchangeCode(
    kind: MailOAuthProvider,
    input: { code: string; codeVerifier: string }
  ): Promise<MailOAuthTokenGrant> {
    const client = this.require(kind);
    return this.token(kind, client, {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: client.redirectUri,
      code_verifier: input.codeVerifier,
    });
  }

  refresh(kind: MailOAuthProvider, refreshToken: string): Promise<MailOAuthTokenGrant> {
    const client = this.require(kind);
    return this.token(kind, client, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      ...(kind === "microsoft_graph_mail"
        ? { scope: MAIL_OAUTH_SCOPES[kind].request.join(" ") }
        : {}),
    });
  }

  async accountAddress(kind: MailOAuthProvider, accessToken: string): Promise<string> {
    const url =
      kind === "google_gmail"
        ? "https://openidconnect.googleapis.com/v1/userinfo"
        : "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName";
    const body = await this.json(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    if (!body.ok) {
      throw new MailOAuthProviderError("Could not read the signed-in account", body.status);
    }
    const value = body.value;
    if (kind === "google_gmail" && value.email_verified === false) {
      throw new MailOAuthProviderError("The Google account email is not verified");
    }
    const address = normalizeAccountAddress(
      kind === "google_gmail" ? value.email : (value.mail ?? value.userPrincipalName)
    );
    if (!address) {
      throw new MailOAuthProviderError("The signed-in account has no mailbox address");
    }
    return address;
  }

  private async token(
    kind: MailOAuthProvider,
    client: ProviderClient,
    params: Record<string, string>
  ): Promise<MailOAuthTokenGrant> {
    const body = await this.json(client.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        ...params,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }).toString(),
    });
    if (!body.ok) {
      // RFC 6749 §5.2: invalid_grant means the code or refresh token is expired, revoked or reused.
      if (body.value.error === "invalid_grant") {
        throw new MailOAuthGrantRevokedError();
      }
      throw new MailOAuthProviderError(`${kind} token request failed`, body.status);
    }
    const value = body.value;
    if (typeof value.access_token !== "string" || !value.access_token) {
      throw new MailOAuthProviderError(`${kind} returned no access token`);
    }
    const expiresIn = Number(value.expires_in);
    return {
      accessToken: value.access_token,
      refreshToken:
        typeof value.refresh_token === "string" && value.refresh_token ? value.refresh_token : null,
      expiresInSeconds: Number.isFinite(expiresIn) ? expiresIn : 0,
      scopes: parseScopes(value.scope),
    };
  }

  private async json(
    url: string,
    init: RequestInit
  ): Promise<{ ok: boolean; status: number; value: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new MailOAuthProviderError("The provider could not be reached");
    }
    let value: unknown = null;
    try {
      value = await response.json();
    } catch {
      value = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      value: value && typeof value === "object" ? (value as Record<string, unknown>) : {},
    };
  }

  private require(kind: MailOAuthProvider): ProviderClient {
    const client = this.client(kind);
    if (!client) {
      throw new MailOAuthProviderError(`${kind} sign-in is not configured`);
    }
    return client;
  }

  private client(kind: MailOAuthProvider): ProviderClient | null {
    const apiBase = this.env.API_BASE_URL?.replace(/\/+$/, "");
    if (kind === "google_gmail") {
      const clientId = this.env.GOOGLE_MAIL_OAUTH_CLIENT_ID;
      const clientSecret = this.env.GOOGLE_MAIL_OAUTH_CLIENT_SECRET;
      const redirectUri =
        this.env.GOOGLE_MAIL_OAUTH_REDIRECT_URI ??
        (apiBase ? `${apiBase}/integrations/oauth/google_gmail/callback` : undefined);
      return clientId && clientSecret && redirectUri
        ? {
            clientId,
            clientSecret,
            redirectUri,
            authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
            tokenUrl: "https://oauth2.googleapis.com/token",
          }
        : null;
    }
    const clientId = this.env.MICROSOFT_MAIL_OAUTH_CLIENT_ID;
    const clientSecret = this.env.MICROSOFT_MAIL_OAUTH_CLIENT_SECRET;
    const redirectUri =
      this.env.MICROSOFT_MAIL_OAUTH_REDIRECT_URI ??
      (apiBase ? `${apiBase}/integrations/oauth/microsoft_graph_mail/callback` : undefined);
    const authority = `https://login.microsoftonline.com/${encodeURIComponent(
      this.env.MICROSOFT_MAIL_OAUTH_TENANT || "common"
    )}/oauth2/v2.0`;
    return clientId && clientSecret && redirectUri
      ? {
          clientId,
          clientSecret,
          redirectUri,
          authorizeUrl: `${authority}/authorize`,
          tokenUrl: `${authority}/token`,
        }
      : null;
  }
}
