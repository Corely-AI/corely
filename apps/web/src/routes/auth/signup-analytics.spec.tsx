import React, { StrictMode } from "react";
import { ApiError } from "@corely/api-client";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SignupPage from "./signup";
import { receiveSignupVisit, trackSignup } from "./signup-analytics";

const { signup } = vi.hoisted(() => ({ signup: vi.fn() }));
vi.mock("@/lib/auth-provider", () => ({ useAuth: () => ({ signup }) }));
vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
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

const visit = "0f0f0f0f-1111-4222-8333-444444444444";
const send = vi.fn();

function open(path: string, referrer = "https://corely.one/") {
  vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
  window.history.replaceState(null, "", path);
  receiveSignupVisit();
}

// auth-client rejects with an error it has already normalized.
const failure = (status: number, code = "Synthetic") =>
  new ApiError({
    status,
    code,
    detail: "private-canary",
    message: "private-canary",
    isNetworkError: status === 0,
  });

const events = () => send.mock.calls.map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  send.mockResolvedValue({});
  vi.stubGlobal("fetch", send);
  vi.stubEnv("VITE_LANDING_POSTHOG_APPROVED", "true");
  vi.stubEnv("VITE_LANDING_POSTHOG_HOST", "https://eu.i.posthog.com");
  vi.stubEnv("VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN", "phc_OnlySyntheticSignupTestingKey01");
  document.documentElement.lang = "de";
});

afterEach(() => {
  cleanup();
  // An invalid handover also forgets the visit from the previous test.
  open("/auth/signup#visit=none");
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends only allowlisted fields and clears the visit from the address bar", () => {
  open(`/auth/signup?src=hero&lang=de#visit=${visit}`);
  expect(window.location.hash).toBe("");
  expect(window.location.search).toBe("?src=hero&lang=de");
  trackSignup("signup_form_view");
  expect(send.mock.calls[0][0]).toBe("https://eu.i.posthog.com/i/v0/e/");
  expect(send.mock.calls[0][1]).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
  });
  expect(events()).toEqual([
    {
      api_key: "phc_OnlySyntheticSignupTestingKey01",
      event: "signup_form_view",
      distinct_id: visit,
      timestamp: expect.any(String),
      properties: {
        locale: "de",
        src: "hero",
        $process_person_profile: false,
        $geoip_disable: true,
      },
    },
  ]);
});

it.each(["/auth/signup?src=hero", "/auth/signup?src=hero#visit=someone@example.org"])(
  "sends nothing for %s",
  (path) => {
    open(path);
    trackSignup("signup_form_view");
    expect(window.location.hash).toBe("");
    expect(send).not.toHaveBeenCalled();
  }
);

it.each(["", "https://corely.one.example.org/", "https://example.org/"])(
  "ignores a visit in a link opened from '%s' instead of the landing site",
  (referrer) => {
    open(`/auth/signup?src=hero#visit=${visit}`, referrer);
    trackSignup("signup_form_view");
    expect(window.location.hash).toBe("");
    expect(send).not.toHaveBeenCalled();
  }
);

it("sends nothing until the EU project is approved", () => {
  vi.stubEnv("VITE_LANDING_POSTHOG_APPROVED", "false");
  open(`/auth/signup#visit=${visit}`);
  trackSignup("signup_form_view");
  expect(send).not.toHaveBeenCalled();
});

it("drops an unknown source and survives blocked analytics", () => {
  open(`/auth/signup?src=private-canary#visit=${visit}`);
  trackSignup("signup_form_view");
  expect(JSON.stringify(events())).not.toContain("canary");
  send.mockImplementation(() => {
    throw Error("blocked");
  });
  expect(() => trackSignup("signup_submit")).not.toThrow();
});

it.each([
  { error: undefined, last: "signup_completed", reason: undefined },
  { error: failure(409, "conflict"), last: "signup_error", reason: "email_taken" },
  { error: failure(409, "Common:Conflict"), last: "signup_error", reason: "other" },
  { error: failure(0), last: "signup_error", reason: "network" },
  { error: failure(500), last: "signup_error", reason: "other" },
])("follows the form to $last ($reason) without form values", async ({ error, last, reason }) => {
  if (error) {
    signup.mockRejectedValueOnce(error);
  }
  open(`/auth/signup?src=header#visit=${visit}`);
  const { container } = render(
    <StrictMode>
      <SignupPage />
    </StrictMode>
  );
  const form = container.querySelector("form")!;
  fireEvent.submit(form);
  fireEvent.input(container.querySelector("#email")!, {
    target: { value: "canary@example.invalid" },
  });
  fireEvent.input(container.querySelector("#password")!, { target: { value: "canary-password" } });
  fireEvent.submit(form);
  await waitFor(() =>
    expect(events().map(({ event }) => event)).toEqual([
      "signup_form_view",
      "signup_error",
      "signup_form_start",
      "signup_submit",
      last,
    ])
  );
  expect(events()[1].properties.reason).toBe("validation");
  expect(events()[4].properties.reason).toBe(reason);
  const showsEmailTaken = /emailTaken|already registered/.test(container.textContent ?? "");
  expect(showsEmailTaken).toBe(reason === "email_taken");
  expect(JSON.stringify(events())).not.toContain("canary");
});
