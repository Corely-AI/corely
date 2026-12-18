import React, { StrictMode } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import SignupPage from "./signup";

const { signup, navigate } = vi.hoisted(() => ({ signup: vi.fn(), navigate: vi.fn() }));
vi.mock("@/lib/auth-provider", () => ({ useAuth: () => ({ signup }) }));
vi.mock("@corely/api-client", () => ({ normalizeError: (err: unknown) => err }));
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: "/auth/signup" }),
  Link: "a",
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@corely/ui", () => ({
  Button: "button",
  Input: "input",
  Label: "label",
  Card: "div",
  CardContent: "div",
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["confirmed", "response_error", "network_error"])(
  "counts %s only after an attempt",
  async (outcome) => {
    vi.stubEnv("VITE_SIGNUP_METRICS_ENABLED", "true");
    vi.stubEnv("VITE_SIGNUP_METRICS_API_URL", "http://localhost:3000");
    const stages: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        expect(Object.keys(body).sort()).toEqual(["stage", "surface"]);
        stages.push(body.stage);
      })
    );
    if (outcome !== "confirmed") {
      signup.mockRejectedValueOnce({ isNetworkError: outcome === "network_error" });
    }
    const { container } = render(
      <StrictMode>
        <SignupPage />
      </StrictMode>
    );
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    expect(signup).not.toHaveBeenCalled();
    expect(stages).toEqual(["form_view", "validation_error"]);
    fireEvent.change(container.querySelector("#email")!, {
      target: { value: "sample@example.invalid" },
    });
    fireEvent.change(container.querySelector("#password")!, { target: { value: "local-fixture" } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(stages).toEqual(["form_view", "validation_error", "submitted", outcome])
    );
    expect(signup).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledTimes(outcome === "confirmed" ? 1 : 0);
  }
);
