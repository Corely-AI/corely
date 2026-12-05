const digits = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const scales = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];

function readGroup(group: number, fullGroup: boolean) {
  const hundreds = Math.floor(group / 100);
  const tens = Math.floor(group / 10) % 10;
  const ones = group % 10;
  const words: string[] = [];
  if (hundreds || fullGroup) {
    words.push(digits[hundreds], "trăm");
  }
  if (tens > 1) {
    words.push(digits[tens], "mươi");
  } else if (tens === 1) {
    words.push("mười");
  } else if ((hundreds || fullGroup) && ones) {
    words.push("lẻ");
  }
  if (ones) {
    words.push(ones === 1 && tens > 1 ? "mốt" : ones === 5 && tens > 0 ? "lăm" : digits[ones]);
  }
  return words.join(" ");
}

export function vietnameseDongWords(amount: number): string {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError("Expected a whole nonnegative VND amount.");
  }
  if (!amount) {
    return "Không đồng";
  }
  const groups: string[] = [];
  const amountText = String(amount);
  for (let end = amountText.length, index = 0; end > 0; end -= 3, index++) {
    const start = Math.max(0, end - 3);
    const group = Number(amountText.slice(start, end));
    if (group) {
      groups.unshift([readGroup(group, start > 0), scales[index]].filter(Boolean).join(" "));
    }
  }
  const words = groups.join(" ");
  return `${words[0].toLocaleUpperCase("vi-VN")}${words.slice(1)} đồng`;
}
