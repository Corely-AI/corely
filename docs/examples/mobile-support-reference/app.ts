import { createMobileSupportClient } from "../../../packages/api-client/src/mobile-support";
import { createMobileSupportOutbox } from "../../../packages/api-client/src/mobile-support-outbox";

type DemoSession = {
  account: "A" | "B";
  accessToken: string;
  accountBinding: string;
  expiresAt: string;
};
const ui = {
  signIn: document.querySelector<HTMLElement>("#sign-in")!,
  signedIn: document.querySelector<HTMLElement>("#signed-in")!,
  signOut: document.querySelector<HTMLButtonElement>("#sign-out")!,
  history: document.querySelector<HTMLElement>("#history")!,
  emptyHistory: document.querySelector<HTMLElement>("#empty-history")!,
  messages: document.querySelector<HTMLElement>("#messages")!,
  status: document.querySelector<HTMLElement>("#status")!,
  composer: document.querySelector<HTMLFormElement>("#composer")!,
  message: document.querySelector<HTMLTextAreaElement>("#message")!,
  retry: document.querySelector<HTMLButtonElement>("#retry")!,
  refresh: document.querySelector<HTMLButtonElement>("#refresh")!,
  new: document.querySelector<HTMLButtonElement>("#new")!,
};
let active: ReturnType<typeof support> | null = null;
let threadId: string | null = null;
let loadSequence = 0;

async function allPages<T>(
  fetchPage: (after?: number) => Promise<{ items: T[]; nextAfter: number | null }>
) {
  const items: T[] = [];
  let after: number | undefined;
  for (;;) {
    const page = await fetchPage(after);
    items.push(...page.items);
    if (page.nextAfter === null) return items;
    if (page.nextAfter <= (after ?? 0)) throw new Error("Invalid support page cursor");
    after = page.nextAfter;
  }
}

function support(session: DemoSession) {
  let credential = session;
  let refresh: Promise<DemoSession> | undefined;
  const client = createMobileSupportClient({
    apiOrigin: location.origin,
    integrationId: "synthetic",
    accountBinding: session.accountBinding,
    session: async () => {
      if (Date.parse(credential.expiresAt) > Date.now() + 5_000) return credential;
      refresh ??= fetch("/fixture/session").then(async (response) => {
        if (!response.ok) throw new Error("Sign in to restore mobile support");
        const renewed = (await response.json()) as DemoSession;
        if (
          renewed.account !== session.account ||
          renewed.accountBinding !== session.accountBinding
        ) {
          throw new Error("The product account changed");
        }
        return renewed;
      });
      try {
        credential = await refresh;
        return credential;
      } finally {
        refresh = undefined;
      }
    },
  });
  // Only synthetic fixture messages use browser storage. A native integration supplies
  // account-scoped protected persistence and keeps its access token in memory.
  const key = "corely-fixture-pending:synthetic:" + session.accountBinding;
  const outbox = createMobileSupportOutbox(client, {
    load: async () => JSON.parse(localStorage.getItem(key) ?? "[]"),
    save: async (entries) => {
      localStorage.setItem(key, JSON.stringify(entries));
    },
  });
  return { client, outbox };
}

function signedOut() {
  active = null;
  threadId = null;
  ui.history.replaceChildren();
  ui.messages.replaceChildren();
  ui.emptyHistory.hidden = true;
  ui.retry.hidden = true;
  ui.signIn.hidden = false;
  ui.signedIn.hidden = true;
  ui.message.value = "";
  ui.status.textContent = "";
}

async function load(id: string | null = threadId) {
  const current = active;
  if (!current) return;
  const sequence = ++loadSequence;
  const [status, conversations, messages, pending] = await Promise.all([
    current.client.status(),
    allPages(async (after) => {
      const { threads, nextAfter } = await current.client.list({ after });
      return { items: threads, nextAfter };
    }),
    id
      ? allPages(async (after) => {
          const { messages, nextAfter } = await current.client.read(id, { after });
          return { items: messages, nextAfter };
        })
      : [],
    current.outbox.list(),
  ]);
  if (active !== current || sequence !== loadSequence) return;
  threadId = id;
  ui.new.disabled = !status.accepting;
  ui.retry.hidden = pending.length === 0;
  ui.message.disabled = !status.accepting;
  ui.composer.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled = !status.accepting;
  ui.emptyHistory.hidden = conversations.length > 0;
  ui.history.replaceChildren(
    ...conversations.map((thread, index) => {
      const button = document.createElement("button");
      button.className = "secondary";
      button.type = "button";
      button.dataset.threadId = thread.id;
      button.textContent = `Conversation ${index + 1}`;
      button.setAttribute("aria-pressed", String(thread.id === id));
      button.addEventListener("click", () => void run(() => load(thread.id)));
      return button;
    })
  );
  ui.messages.replaceChildren(
    ...messages.map((message) => {
      const item = document.createElement("li");
      item.dataset.direction = message.direction;
      const author = document.createElement("strong");
      const body = document.createElement("p");
      author.textContent = message.direction === "OUTBOUND" ? "Support" : "You";
      body.textContent = message.state === "VISIBLE" ? message.body : "Message is under review.";
      item.append(author, body);
      return item;
    })
  );
  ui.status.textContent = !status.accepting
    ? "New messages are paused. You can still read your conversations or use email."
    : pending.length
      ? "A message is saved on this device. Retry when connected."
      : "";
}

async function run(action: () => Promise<unknown>) {
  try {
    await action();
  } catch {
    ui.status.textContent =
      "Could not connect. Saved messages can be retried. Email support is available.";
    if (active) ui.retry.hidden = (await active.outbox.list()).length === 0;
  }
}

async function flush() {
  const current = active;
  if (!current) return;
  const delivered = await current.outbox.flush();
  if (active === current) await load(delivered.at(-1)?.thread.id ?? threadId);
}

async function signIn(account?: string) {
  const response = await fetch("/fixture/session", {
    method: account ? "POST" : "GET",
    ...(account && {
      body: JSON.stringify({ account }),
      headers: { "Content-Type": "application/json" },
    }),
  });
  if (!response.ok) return signedOut();
  active = support((await response.json()) as DemoSession);
  threadId = null;
  ui.signIn.hidden = true;
  ui.signedIn.hidden = false;
  await load();
}

for (const button of ui.signIn.querySelectorAll<HTMLButtonElement>("button[data-account]")) {
  button.addEventListener("click", () => void run(() => signIn(button.dataset.account)));
}
ui.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  void run(async () => {
    if (!active) return;
    const body = ui.message.value.trim();
    if (!body) return;
    await active.outbox.enqueue({ threadId, input: { body, idempotencyKey: crypto.randomUUID() } });
    ui.message.value = "";
    await flush();
  });
});
ui.retry.addEventListener("click", () => void run(flush));
ui.refresh.addEventListener("click", () => void run(() => load()));
ui.new.addEventListener("click", () => void run(() => load(null)));
ui.signOut.addEventListener("click", () => {
  void run(async () => {
    const response = await fetch("/fixture/session", { method: "DELETE" });
    if (!response.ok) throw new Error("Could not revoke the fixture session");
    signedOut();
  });
});
void run(() => signIn());
