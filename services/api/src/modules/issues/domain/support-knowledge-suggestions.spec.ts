import { describe, expect, it } from "vitest";
import { supportArticleIncludesPrivateData, supportTopic } from "./support-knowledge-suggestions";

describe("support Knowledge suggestions", () => {
  it.each([
    ["Check the appointment in the schedule.", "BOOKING"],
    ["Bitte prüfen Sie die Reservierung.", "BOOKING"],
    ["Vui lòng kiểm tra đặt chỗ trong lịch.", "BOOKING"],
    ["Bitte prüfen Sie die Rückerstattung.", "PAYMENT"],
    ["Mở hóa đơn để xem chi tiết.", "PAYMENT"],
    ["Prüfen Sie Ihre Berechtigung.", "ACCOUNT"],
    ["Kiểm tra quyền truy cập.", "ACCOUNT"],
    ["Öffnen Sie die Benachrichtigung.", "NOTIFICATIONS"],
    ["Vui lòng kiểm tra thông báo.", "NOTIFICATIONS"],
    ["Bitte prüfen Sie die Einrichtung.", "GENERAL"],
  ])("classifies %s as %s", (body, topic) => {
    expect(supportTopic(body)).toBe(topic);
  });

  it("recognizes known names in text with and without word separators", () => {
    expect(supportArticleIncludesPrivateData("予約は佐藤葵にご確認ください。", ["佐藤葵"])).toBe(
      true
    );
    expect(
      supportArticleIncludesPrivateData("Please ask Liam Lee for details.", ["Liam Lee"])
    ).toBe(true);
    expect(supportArticleIncludesPrivateData("Review the planned schedule.", ["Ann"])).toBe(false);
  });
});
