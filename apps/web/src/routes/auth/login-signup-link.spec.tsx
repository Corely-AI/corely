import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { LoginPage } from "./login";

const { signin, countSignup } = vi.hoisted(() => ({ signin: vi.fn(), countSignup: vi.fn() }));
vi.mock("@/lib/auth-provider", () => ({ useAuth: () => ({ signin }) }));
vi.mock("@corely/web-shared/lib/signup-metrics", () => ({ countSignup }));
vi.mock("@corely/web-shared/lib/copilot-auth-fetch", () => ({
  COPILOT_AUTH_RETURN_TO_KEY: "test-return",
}));
vi.mock("@corely/api-client", () => ({ normalizeError: (error: unknown) => error }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const state = { from: { pathname: "/dashboard" } };

async function setup() {
  const user = userEvent.setup();
  const router = createMemoryRouter(
    [
      { path: "/auth/login", element: <LoginPage /> },
      { path: "/auth/signup", element: <div>Registration</div> },
      { path: "/dashboard", element: <div>Dashboard</div> },
    ],
    { initialEntries: [{ pathname: "/auth/login", state }] }
  );
  render(<RouterProvider router={router} />);
  await user.type(screen.getByTestId("login-email"), "person@example.org");
  await user.type(screen.getByTestId("login-password"), "test-only");
  return { user, router };
}

it("keeps Sign up a keyboard-accessible link without submitting the sign-in form", async () => {
  const { user, router } = await setup();
  const link = screen.getByRole("link", { name: "auth.signup.cta" });
  expect(link.getAttribute("href")).toBe("/auth/signup");
  screen.getByTestId("login-submit").focus();
  await user.tab();
  expect(document.activeElement).toBe(link);
  await user.keyboard("{Enter}");
  expect(router.state.location).toMatchObject({ pathname: "/auth/signup", state });
  expect(countSignup).toHaveBeenCalledTimes(1);
  expect(countSignup).toHaveBeenCalledWith("web", "signup_click");
  expect(signin).not.toHaveBeenCalled();
});

it("still submits Sign in when Enter is pressed in the password field", async () => {
  const { user } = await setup();
  await user.keyboard("{Enter}");
  expect(signin).toHaveBeenCalledTimes(1);
  expect(countSignup).not.toHaveBeenCalled();
});
