import { COPILOT_AUTH_RETURN_TO_KEY } from "@corely/web-shared/lib/copilot-auth-fetch";
import { countSignup } from "@corely/web-shared/lib/signup-metrics";
import React, { useEffect, useState } from "react";
import { useNavigate, Link, useSearchParams, useLocation } from "react-router-dom";
import { authReturnPath } from "../../app/router/auth-return-path";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth-provider";
import { Button } from "@corely/ui";
import { Input } from "@corely/ui";
import { Label } from "@corely/ui";
import { Card, CardContent } from "@corely/ui";
import { normalizeError } from "@corely/api-client";

/**
 * Login Page
 */
export const LoginPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { signin } = useAuth();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [tenantId, setTenantId] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [forceHostLogin, setForceHostLogin] = useState(false);

  // Load remembered credentials on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem("corely-remember-login");
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as { email?: string; password?: string; tenantId?: string };
      if (parsed.email) {
        setEmail(parsed.email);
      }
      if (parsed.password) {
        setPassword(parsed.password);
      }
      if (parsed.tenantId) {
        setTenantId(parsed.tenantId);
      }
      setRememberMe(true);
    } catch {
      // ignore corrupt storage
    }
  }, []);

  useEffect(() => {
    const tenantParam = searchParams.get("tenant");
    if (!tenantParam) {
      return;
    }
    if (tenantParam === "null" || tenantParam === "host") {
      setTenantId("");
      setForceHostLogin(true);
      return;
    }
    setTenantId(tenantParam);
    setForceHostLogin(false);
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    try {
      const normalizedTenantId = forceHostLogin ? null : tenantId || undefined;
      await signin({
        email,
        password,
        tenantId: normalizedTenantId,
      });

      // Persist credentials if requested
      if (rememberMe) {
        localStorage.setItem(
          "corely-remember-login",
          JSON.stringify({
            email,
            password,
            tenantId: normalizedTenantId ?? undefined,
          })
        );
      } else {
        localStorage.removeItem("corely-remember-login");
      }

      const savedPath = sessionStorage.getItem(COPILOT_AUTH_RETURN_TO_KEY);
      sessionStorage.removeItem(COPILOT_AUTH_RETURN_TO_KEY);
      const fallback = authReturnPath({ from: { pathname: savedPath ?? "" } });
      navigate(authReturnPath(location.state, fallback), { replace: true });
    } catch (err) {
      const apiError = normalizeError(err);
      const message = apiError.isNetworkError
        ? t("auth.errors.networkError")
        : apiError.detail || t("auth.errors.loginFailed");
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const displayError = error;

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8 animate-fade-in">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            {t("common.appName")}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("common.tagline")}</p>
        </div>

        <Card className="border shadow-lg">
          <CardContent className="pt-6">
            <div className="mb-6">
              <h2 className="text-xl font-semibold text-foreground text-center">
                {t("auth.signin.title")}
              </h2>
            </div>

            <form className="space-y-4" onSubmit={handleSubmit}>
              {displayError && (
                <div className="rounded-md bg-destructive/10 p-3">
                  <p className="text-sm text-destructive text-center">{displayError}</p>
                </div>
              )}

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">{t("auth.fields.email")}</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    data-testid="login-email"
                    placeholder={t("auth.placeholders.email")}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">{t("auth.fields.password")}</Label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    data-testid="login-password"
                    placeholder={t("auth.placeholders.password")}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <label className="flex items-center space-x-2 text-sm text-muted-foreground cursor-pointer group">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-border text-accent focus:ring-accent accent-accent"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span className="group-hover:text-foreground transition-colors">
                    {t("auth.signin.rememberMe")}
                  </span>
                </label>
                <Link
                  to="/auth/forgot-password"
                  className="text-sm font-medium text-accent hover:underline underline-offset-4"
                >
                  {t("auth.signin.forgotPassword")}
                </Link>
              </div>

              <Button
                type="submit"
                data-testid="login-submit"
                disabled={isLoading}
                variant="accent"
                className="w-full h-11 text-foreground dark:text-primary-foreground focus-visible:ring-foreground"
              >
                {isLoading ? t("auth.signin.signingIn") : t("auth.signin.cta")}
              </Button>

              <Button
                asChild
                variant="outline"
                className="w-full h-auto min-h-11 whitespace-normal border-foreground-muted hover:border-foreground focus-visible:ring-foreground"
              >
                <Link
                  to="/auth/signup"
                  onClick={() => countSignup("web", "signup_click")}
                  state={location.state}
                >
                  {t("auth.signup.cta")}
                </Link>
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default LoginPage;
