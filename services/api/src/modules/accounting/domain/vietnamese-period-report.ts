import { VIETNAMESE_PERIOD_REPORT_VERSION, type VietnamesePeriodReport } from "@corely/contracts";

type Report = VietnamesePeriodReport;
type Line = Report["journal"][number];
type TrialRow = Report["trialBalance"][number];
type Issue = Report["reviewIssues"][number];
type StatementLine = Report["statements"]["B01a-DNN"][number];
type Activity = { opening: bigint; debit: bigint; credit: bigint };

const accounts = {
  cash: "1111",
  bank: "1121",
  receivable: "131",
  inputVat: "1331",
  payable: "331",
  outputVat: "33311",
  incomeTaxPayable: "3334",
  capital: "4111",
  retained: "4211",
  currentProfit: "4212",
  serviceRevenue: "5113",
  expense: "6422",
  incomeTaxExpense: "821",
} as const;
const mappedCodes = new Set<string>(Object.values(accounts));

export type PeriodReportLine = Line & {
  // Read from the dedicated opening import identity and the ledger reversal links.
  approvedOpening?: boolean;
  reversesEntryId?: string | null;
  reversedByEntryId?: string | null;
};

export type PeriodReportSource = {
  lines: PeriodReportLine[];
  profile: Report["profile"];
  period: Report["period"];
};

function addActivity(activity: Activity | undefined, row: Line, opening: boolean): Activity {
  const total = activity ?? { opening: 0n, debit: 0n, credit: 0n };
  const amount = BigInt(row.amount);
  if (opening) {
    total.opening += row.direction === "Debit" ? amount : -amount;
  } else if (row.direction === "Debit") {
    total.debit += amount;
  } else {
    total.credit += amount;
  }
  return total;
}

function balanceColumns(amounts: Activity) {
  const closing = amounts.opening + amounts.debit - amounts.credit;
  return {
    openingDebit: positive(amounts.opening).toString(),
    openingCredit: positive(-amounts.opening).toString(),
    periodDebit: amounts.debit.toString(),
    periodCredit: amounts.credit.toString(),
    closingDebit: positive(closing).toString(),
    closingCredit: positive(-closing).toString(),
  };
}

function positive(amount: bigint): bigint {
  return amount > 0n ? amount : 0n;
}

function signed(row: Line): bigint {
  return BigInt(row.amount) * (row.direction === "Debit" ? 1n : -1n);
}

function sorted(lines: PeriodReportLine[]) {
  return [...lines].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(Boolean(b.approvedOpening)) - Number(Boolean(a.approvedOpening)) ||
      a.entryNumber.localeCompare(b.entryNumber) ||
      a.entryId.localeCompare(b.entryId) ||
      a.lineId.localeCompare(b.lineId)
  );
}

function linkedReversalIds(lines: PeriodReportLine[]): Set<string> {
  const entries = new Map(lines.map((line) => [line.entryId, line]));
  const paired = new Set<string>();
  for (const { entryId, reversesEntryId } of entries.values()) {
    if (reversesEntryId && entries.get(reversesEntryId)?.reversedByEntryId === entryId) {
      paired.add(entryId);
      paired.add(reversesEntryId);
    }
  }
  return paired;
}

function nonzeroUnmappedAccounts(lines: Line[]): string[] {
  const balances = new Map<string, bigint>();
  for (const line of lines) {
    if (!mappedCodes.has(line.accountCode)) {
      balances.set(line.accountCode, (balances.get(line.accountCode) ?? 0n) + signed(line));
    }
  }
  return [...balances].filter(([, balance]) => balance !== 0n).map(([code]) => code);
}

function lineValues<T extends { code: string; label: string; amount: bigint }>(
  lines: T[],
  compare: T[] | null
): StatementLine[] {
  const comparative = new Map(compare?.map(({ code, amount }) => [code, amount.toString()]));
  return lines.map(({ code, label, amount }) => ({
    code,
    label,
    current: amount.toString(),
    comparative: comparative.get(code) ?? null,
  }));
}

function statementRow(code: string, label: string, amount: bigint) {
  return { code, label, amount };
}

function incomeStatement(lines: Line[]) {
  let revenue = 0n;
  let reductions = 0n;
  let expense = 0n;
  let incomeTax = 0n;
  for (const line of lines) {
    if (line.accountCode === accounts.serviceRevenue) {
      if (line.direction === "Credit") {
        revenue += BigInt(line.amount);
      } else {
        reductions += BigInt(line.amount);
      }
    } else if (line.accountCode === accounts.expense) {
      expense += signed(line);
    } else if (line.accountCode === accounts.incomeTaxExpense) {
      incomeTax += signed(line);
    }
  }
  const net = revenue - reductions;
  const profit = net - expense;
  return [
    statementRow("01", "Doanh thu bán hàng và cung cấp dịch vụ", revenue),
    statementRow("02", "Các khoản giảm trừ doanh thu", reductions),
    statementRow("10", "Doanh thu thuần", net),
    statementRow("20", "Lợi nhuận gộp", net),
    statementRow("24", "Chi phí quản lý kinh doanh", expense),
    statementRow("30", "Lợi nhuận thuần", profit),
    statementRow("50", "Lợi nhuận kế toán trước thuế", profit),
    statementRow("51", "Chi phí thuế TNDN", incomeTax),
    statementRow("60", "Lợi nhuận sau thuế", profit - incomeTax),
  ];
}

function financialPosition(lines: Line[]) {
  const totals = new Map<string, bigint>();
  const customerBalances = new Map<string, bigint>();
  const supplierBalances = new Map<string, bigint>();
  for (const line of lines) {
    const net = signed(line);
    totals.set(line.accountCode, (totals.get(line.accountCode) ?? 0n) + net);
    if (line.accountCode === accounts.receivable || line.accountCode === accounts.payable) {
      const parties =
        line.accountCode === accounts.receivable ? customerBalances : supplierBalances;
      const party = line.partyId ?? "";
      parties.set(party, (parties.get(party) ?? 0n) + net);
    }
  }
  const balance = (account: string) => totals.get(account) ?? 0n;
  const receivables = [...customerBalances.values()].reduce(
    (sum, value) => sum + positive(value),
    0n
  );
  const supplierAdvances = [...supplierBalances.values()].reduce(
    (sum, value) => sum + positive(value),
    0n
  );
  const payables = [...supplierBalances.values()].reduce(
    (sum, value) => sum + positive(-value),
    0n
  );
  const customerAdvances = [...customerBalances.values()].reduce(
    (sum, value) => sum + positive(-value),
    0n
  );
  const cash = balance(accounts.cash) + balance(accounts.bank);
  const inputVat = balance(accounts.inputVat);
  const tax = -balance(accounts.outputVat) - balance(accounts.incomeTaxPayable);
  const capital = -balance(accounts.capital);
  const earnings =
    -balance(accounts.retained) -
    balance(accounts.currentProfit) -
    balance(accounts.serviceRevenue) -
    balance(accounts.expense) -
    balance(accounts.incomeTaxExpense);
  const assets = cash + receivables + supplierAdvances + inputVat;
  const liabilities = payables + customerAdvances + tax;
  const equity = capital + earnings;
  return [
    statementRow("110", "Tiền và tương đương tiền", cash),
    statementRow("130", "Các khoản phải thu", receivables + supplierAdvances),
    statementRow("131", "Phải thu của khách hàng", receivables),
    statementRow("132", "Trả trước cho người bán", supplierAdvances),
    statementRow("180", "Tài sản khác", inputVat),
    statementRow("181", "Thuế GTGT được khấu trừ", inputVat),
    statementRow("200", "Tổng cộng tài sản", assets),
    statementRow("300", "Nợ phải trả", liabilities),
    statementRow("311", "Phải trả người bán", payables),
    statementRow("312", "Người mua trả tiền trước", customerAdvances),
    statementRow("313", "Thuế và các khoản phải nộp Nhà nước", tax),
    statementRow("400", "Vốn chủ sở hữu", equity),
    statementRow("411", "Vốn góp của chủ sở hữu", capital),
    statementRow("417", "Lợi nhuận sau thuế chưa phân phối", earnings),
    statementRow("500", "Tổng cộng nguồn vốn", liabilities + equity),
  ];
}

export function buildVietnamesePeriodReport({
  lines,
  profile,
  period,
}: PeriodReportSource): Report {
  const throughClose = lines.filter(({ date }) => date <= period.toDate);
  const pairedReversalIds = linkedReversalIds(throughClose);
  const isOpening = (line: PeriodReportLine, periodStart: string) =>
    line.date < periodStart || Boolean(line.approvedOpening);
  const ordered = sorted(throughClose);
  const closingYearStart = `${profile.fiscalYear}-01-01`;
  const previousYear = profile.fiscalYear - 1;
  const previousIncome = ordered.filter(
    (line) =>
      line.date.startsWith(`${previousYear}-`) &&
      line.date.slice(5) <= period.toDate.slice(5) &&
      !line.approvedOpening
  );
  const currentIncome = ordered.filter((line) => !isOpening(line, closingYearStart));
  const openingPosition = ordered.filter(
    (line) => line.date <= closingYearStart && isOpening(line, closingYearStart)
  );
  const activity = new Map<string, { name: string; amounts: Activity }>();
  const parties = new Map<
    string,
    {
      partyId: string | null;
      role: "CUSTOMER" | "SUPPLIER";
      amounts: Activity;
      sourceEntryIds: Set<string>;
    }
  >();
  const issues = new Map<string, Issue>();
  const journal: Line[] = [];
  const generalLedger: Report["generalLedger"] = [];
  const closingBalances = new Map<string, bigint>();
  // A reversal can balance the full ledger without balancing a statement's date slice.
  const unmappedActivity = new Set(
    [openingPosition, currentIncome, previousIncome].flatMap(nonzeroUnmappedAccounts)
  );
  // F01-DNN carries approved imports into opening, even when their journal date falls
  // inside the period. Start the running ledger at that same balance.
  for (const line of ordered) {
    if (isOpening(line, period.fromDate)) {
      closingBalances.set(
        line.accountCode,
        (closingBalances.get(line.accountCode) ?? 0n) + signed(line)
      );
    }
  }

  for (const line of ordered) {
    const opening = isOpening(line, period.fromDate);
    const account = line.accountCode;
    if (!mappedCodes.has(account) && !pairedReversalIds.has(line.entryId)) {
      unmappedActivity.add(account);
    }
    activity.set(account, {
      name: line.accountName,
      amounts: addActivity(activity.get(account)?.amounts, line, opening),
    });
    if (account === accounts.receivable || account === accounts.payable) {
      const role = account === accounts.receivable ? "CUSTOMER" : "SUPPLIER";
      const key = `${role}:${line.partyId ?? ""}`;
      const existing = parties.get(key);
      const sourceEntryIds = existing?.sourceEntryIds ?? new Set<string>();
      sourceEntryIds.add(line.entryId);
      parties.set(key, {
        partyId: line.partyId,
        role,
        amounts: addActivity(existing?.amounts, line, opening),
        sourceEntryIds,
      });
      if (!line.partyId) {
        issues.set(`party:${line.entryId}`, { kind: "MISSING_PARTY", reference: line.entryId });
      }
    }
    const closingBalance = (closingBalances.get(account) ?? 0n) + (opening ? 0n : signed(line));
    closingBalances.set(account, closingBalance);
    if (line.date >= period.fromDate) {
      const reportLine = { ...line };
      delete reportLine.approvedOpening;
      delete reportLine.reversesEntryId;
      delete reportLine.reversedByEntryId;
      journal.push(reportLine);
      generalLedger.push({ ...reportLine, runningBalance: closingBalance.toString() });
    }
  }
  for (const [account, balance] of closingBalances) {
    // Offset pairs clear an unmapped account only when the linked movements net to zero.
    if (!mappedCodes.has(account) && (unmappedActivity.has(account) || balance !== 0n)) {
      issues.set(`unknown:${account}`, { kind: "UNMAPPED_ACCOUNT", reference: account });
    }
  }
  for (const account of [accounts.inputVat, accounts.outputVat]) {
    const balance = closingBalances.get(account) ?? 0n;
    if (
      (account === accounts.inputVat && balance < 0n) ||
      (account === accounts.outputVat && balance > 0n)
    ) {
      issues.set(`balance:${account}`, { kind: "UNEXPECTED_ACCOUNT_BALANCE", reference: account });
    }
  }
  if (!previousIncome.length) {
    issues.set("comparative", { kind: "COMPARATIVE_MISSING", reference: String(previousYear) });
  }
  const trialBalance: TrialRow[] = [...activity]
    .sort(([code], [other]) => code.localeCompare(other))
    .map(([accountCode, { name, amounts }]) => ({
      accountCode,
      accountName: name,
      ...balanceColumns(amounts),
    }));

  return {
    version: VIETNAMESE_PERIOD_REPORT_VERSION,
    currency: "VND",
    profile,
    period,
    journal,
    generalLedger: generalLedger.sort((a, b) => a.accountCode.localeCompare(b.accountCode)),
    trialBalance,
    counterparties: [...parties]
      .sort(([key], [other]) => key.localeCompare(other))
      .map(([, item]) => ({
        partyId: item.partyId,
        role: item.role,
        ...balanceColumns(item.amounts),
        sourceEntryIds: [...item.sourceEntryIds],
      })),
    statements: {
      "B01a-DNN": lineValues(
        financialPosition(ordered),
        openingPosition.length ? financialPosition(openingPosition) : null
      ),
      "B02-DNN": lineValues(
        incomeStatement(currentIncome),
        previousIncome.length ? incomeStatement(previousIncome) : null
      ),
    },
    reviewIssues: [...issues.values()],
  };
}
