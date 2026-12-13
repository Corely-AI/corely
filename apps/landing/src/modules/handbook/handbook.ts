import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import { setupHandbookFeed } from "./handbook-feed";

const euro = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function setupQuoteComparison() {
  const form = document.querySelector<HTMLFormElement>("#quote-form");
  const fieldset = form?.querySelector("fieldset");
  const staff = form?.querySelector<HTMLInputElement>("#staff");
  const result = document.querySelector("#quote-result");
  const totalA = document.querySelector("#quote-a");
  const totalB = document.querySelector("#quote-b");
  if (!form || !fieldset || !staff || !result || !totalA || !totalB) {
    return;
  }
  const inputs = Array.from(fieldset.querySelectorAll("input"));

  const annualCost = (side: "a" | "b") => {
    const cents = (fee: string) => {
      const field = form.elements.namedItem(fee + "-" + side) as HTMLInputElement;
      return Math.round(field.valueAsNumber * 100);
    };
    return (
      12 * (cents("monthly") + cents("payroll") * staff.valueAsNumber) +
      cents("annual") +
      cents("other")
    );
  };

  const update = () => {
    if (inputs.some((input) => !input.validity.valid)) {
      totalA.textContent = totalB.textContent = "—";
      result.textContent = "Nhập số không âm ở tất cả các ô. Số nhân viên cần là số nguyên.";
      return;
    }
    const a = annualCost("a");
    const b = annualCost("b");
    totalA.textContent = euro.format(a / 100);
    totalB.textContent = euro.format(b / 100);
    const difference = euro.format(Math.abs(a - b) / 100);
    result.textContent =
      a === b
        ? "Hai bên có cùng tổng chi phí mỗi năm."
        : `Bên ${a < b ? "A" : "B"} thấp hơn ${difference} mỗi năm.`;
  };

  fieldset.disabled = false;
  form.addEventListener("input", update);
  form.addEventListener("reset", () => requestAnimationFrame(update));
  form.addEventListener("submit", (event) => event.preventDefault());
}

function setupMonthlyChecklist() {
  const select = document.querySelector<HTMLSelectElement>("#handbook-month");
  const fieldset = document.querySelector<HTMLFieldSetElement>("#month-checklist");
  const controls = document.querySelector<HTMLElement>("#month-controls");
  const progress = document.querySelector("#month-progress");
  const storageNote = document.querySelector("#month-storage");
  if (!select || !fieldset || !controls || !progress || !storageNote) {
    return;
  }
  const checkboxes = Array.from(fieldset.querySelectorAll<HTMLInputElement>("input"));
  const sessionProgress = new Map<string, string[]>();

  const berlinMonth = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
  });
  const monthLabel = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
  });
  const [year, month] = berlinMonth.format(new Date()).split("-").map(Number);

  for (let offset = 0; offset < 13; offset++) {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    const key = date.toISOString().slice(0, 7);
    select.add(new Option(monthLabel.format(date), key));
  }

  const key = () => "corely-handbook-checklist:" + select.value;

  const showStorageUnavailable = () => {
    storageNote.textContent = "Trình duyệt không lưu được dấu tích sau khi đóng trang.";
  };

  const showProgress = () => {
    const checkedCount = checkboxes.filter((input) => input.checked).length;
    progress.textContent = `${checkedCount}/${checkboxes.length} việc đã xong`;
  };

  function restore() {
    const monthKey = key();
    let checked = sessionProgress.get(monthKey);
    if (!checked) {
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(monthKey) ?? "[]");
        if (Array.isArray(saved)) {
          checked = saved.filter((value): value is string => typeof value === "string");
        }
      } catch {
        showStorageUnavailable();
      }
    }
    for (const input of checkboxes) {
      input.checked = checked?.includes(input.name) ?? false;
    }
    showProgress();
  }

  select.addEventListener("change", restore);
  fieldset.addEventListener("change", () => {
    const checked = checkboxes.filter((input) => input.checked).map((input) => input.name);
    const monthKey = key();
    sessionProgress.set(monthKey, checked);
    try {
      if (checked.length > 0) {
        localStorage.setItem(monthKey, JSON.stringify(checked));
      } else {
        localStorage.removeItem(monthKey);
      }
    } catch {
      showStorageUnavailable();
    }
    showProgress();
  });

  restore();
  fieldset.disabled = false;
  controls.hidden = false;
}

function setupTemplates() {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-copy-template]");
  for (const button of buttons) {
    const template = document.getElementById(button.dataset.copyTemplate ?? "");
    const status = button.nextElementSibling;
    if (!(template instanceof HTMLTextAreaElement) || !status) {
      continue;
    }
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(template.value);
        status.textContent = "Đã sao chép mẫu thư.";
      } catch {
        template.focus();
        template.select();
        status.textContent = "Mẫu thư đã được chọn. Dùng lệnh sao chép của thiết bị.";
      }
    });
    button.hidden = false;
  }
}

setupQuoteComparison();
setupMonthlyChecklist();
setupTemplates();
setupHandbookFeed();

const updatePreferenceCopy = mountAnalyticsPreferences();
if (updatePreferenceCopy) {
  void import("../home/home-language")
    .then(({ loadHomeCopy }) => loadHomeCopy("vi"))
    .then(updatePreferenceCopy)
    .catch(() => undefined);
}
