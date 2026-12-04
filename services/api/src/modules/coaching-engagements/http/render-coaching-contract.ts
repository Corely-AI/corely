import type { GetCoachingContractViewOutput } from "@corely/contracts";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderCoachingContract(
  contract: GetCoachingContractViewOutput,
  engagementId: string,
  token: string
): string {
  const title = escapeHtml(contract.request.contractTitle);
  const recipientEmail = contract.request.recipientEmail
    ? escapeHtml(contract.request.recipientEmail)
    : "";
  const engagementTitle = escapeHtml(
    contract.engagement.offer.title[contract.engagement.locale] ??
      contract.engagement.offer.title[contract.engagement.offer.localeDefault] ??
      contract.request.contractTitle
  );
  const contractBody = escapeHtml(contract.contractBody);
  const actionUrl = escapeHtml(`/coaching/public/contracts/${engagementId}/${token}/sign`);

  return `<!doctype html>
<html lang="${escapeHtml(contract.engagement.locale)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      :root { color-scheme: light; }
      body { font-family: Georgia, "Times New Roman", serif; margin: 0; background: #f4efe6; color: #1f1a17; }
      main { max-width: 860px; margin: 0 auto; padding: 40px 20px 64px; }
      .card { background: rgba(255,255,255,0.92); border: 1px solid #dbcab4; border-radius: 18px; padding: 24px; box-shadow: 0 20px 50px rgba(87, 60, 29, 0.08); }
      h1 { margin: 0 0 8px; font-size: 2rem; line-height: 1.1; }
      p { margin: 0 0 12px; line-height: 1.6; }
      .meta { color: #6d5a46; margin-bottom: 24px; }
      pre { white-space: pre-wrap; word-break: break-word; font: inherit; line-height: 1.7; background: #fffaf2; border: 1px solid #e7d7c4; border-radius: 14px; padding: 20px; }
      form { display: grid; gap: 12px; margin-top: 24px; }
      label { display: grid; gap: 6px; font-size: 0.95rem; }
      input { border: 1px solid #c7b299; border-radius: 10px; padding: 12px 14px; font: inherit; }
      button { border: 0; border-radius: 999px; background: #1f1a17; color: #fffaf2; padding: 12px 18px; font: inherit; cursor: pointer; }
      .status { min-height: 24px; color: #6d5a46; }
    </style>
  </head>
  <body>
    <main>
      <div class="card">
        <h1>${title}</h1>
        <p class="meta">Booking: ${engagementTitle}${recipientEmail ? ` • Intended signer: ${recipientEmail}` : ""}</p>
        <pre>${contractBody}</pre>
        <form id="sign-form">
          <label>
            Signer name
            <input name="signerName" type="text" required />
          </label>
          <label>
            Signer email
            <input name="signerEmail" type="email" value="${recipientEmail}" />
          </label>
          <button type="submit">Sign agreement</button>
          <p id="status" class="status"></p>
        </form>
      </div>
    </main>
    <script>
      const form = document.getElementById("sign-form");
      const status = document.getElementById("status");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        status.textContent = "Submitting signature...";
        const formData = new FormData(form);
        const payload = {
          signerName: String(formData.get("signerName") || ""),
          signerEmail: String(formData.get("signerEmail") || "") || undefined,
        };
        const response = await fetch("${actionUrl}", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          status.textContent = data.message || "Unable to complete signature.";
          return;
        }
        form.reset();
        status.textContent = "Agreement signed. You can close this page.";
      });
    </script>
  </body>
</html>`;
}
