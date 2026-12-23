import type {
  CategorySummary,
  CheckAlertItem,
  Expense,
  ExpenseCategory,
  LandInfo,
  LandShareTransfer,
  Partner,
  PartnerFinancialSummary,
  PartnerTransfer,
  ProjectDatabase,
  ProjectFinancialReport,
  SettlementRecommendation,
  SharePeriod,
} from '../types/models';
import { compareJalaliDates, diffJalaliDays, getTodayJalali, normalizeJalaliDate } from '../utils/jalali';

export const BASIS_POINTS_TOTAL = 10000; // 100.00%
export const CURRENT_SCHEMA_VERSION = 1;

export interface ShareWeight {
  partnerId: string;
  basisPoints: number;
}

/**
 * Pure integer allocation using the Largest Remainder Method (Hamilton method) with BigInt arithmetic.
 * Guarantees:
 *  - Zero floating-point arithmetic.
 *  - Zero overflow even for multi-trillion Toman amounts.
 *  - Sum of allocated integer amounts === totalAmount (exact to 1 Toman).
 */
export function allocateAmountInteger(
  totalAmount: number,
  weights: ShareWeight[]
): Record<string, number> {
  const safeTotal = Math.trunc(totalAmount);
  const result: Record<string, number> = {};

  const activeWeights = weights.filter((w) => w.basisPoints > 0);
  if (activeWeights.length === 0 || safeTotal === 0) {
    for (const w of weights) {
      result[w.partnerId] = 0;
    }
    return result;
  }

  const totalBp = activeWeights.reduce((acc, w) => acc + Math.trunc(w.basisPoints), 0);
  if (totalBp <= 0) {
    for (const w of weights) {
      result[w.partnerId] = 0;
    }
    return result;
  }

  const sign = safeTotal < 0 ? -1 : 1;
  const absTotal = BigInt(Math.abs(safeTotal));
  const denom = BigInt(totalBp);

  const items = activeWeights.map((w) => {
    const num = absTotal * BigInt(Math.trunc(w.basisPoints));
    const quotient = Number(num / denom);
    const remainder = num % denom;
    return {
      partnerId: w.partnerId,
      quotient,
      remainder,
    };
  });

  let distributed = items.reduce((acc, item) => acc + item.quotient, 0);
  let remaining = Math.abs(safeTotal) - distributed;

  // Distribute remaining 1-Toman units deterministically by largest remainder, tie-break by partnerId
  const sortedForRemainder = [...items].sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder > a.remainder ? 1 : -1;
    }
    return a.partnerId.localeCompare(b.partnerId);
  });

  for (let i = 0; i < sortedForRemainder.length && remaining > 0; i += 1) {
    sortedForRemainder[i].quotient += 1;
    remaining -= 1;
  }

  for (const w of weights) {
    result[w.partnerId] = 0;
  }
  for (const item of items) {
    result[item.partnerId] = item.quotient * sign;
  }

  return result;
}

/**
 * Validates that a share map sums to exactly 10000 basis points (100.00%).
 */
export function validateSharesSum(shares: Record<string, number>): {
  valid: boolean;
  totalBp: number;
  diffBp: number;
} {
  let totalBp = 0;
  for (const value of Object.values(shares)) {
    const bp = Math.trunc(value);
    if (bp < 0) {
      return { valid: false, totalBp: -1, diffBp: -1 };
    }
    totalBp += bp;
  }
  return {
    valid: totalBp === BASIS_POINTS_TOTAL,
    totalBp,
    diffBp: BASIS_POINTS_TOTAL - totalBp,
  };
}

/**
 * Sorts share periods chronologically by effectiveDate ascending.
 */
export function sortSharePeriods(periods: SharePeriod[]): SharePeriod[] {
  return [...periods].sort((a, b) => {
    const cmp = compareJalaliDates(a.effectiveDate, b.effectiveDate);
    if (cmp !== 0) return cmp;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Resolves the active share period for a given Jalali date.
 * Selects the latest period whose effectiveDate <= targetDate.
 * Falls back to the earliest period if targetDate precedes all periods.
 */
export function getEffectiveSharePeriod(
  periods: SharePeriod[],
  targetDate: string
): SharePeriod | null {
  if (periods.length === 0) return null;
  const sorted = sortSharePeriods(periods);
  let selected = sorted[0];
  for (const period of sorted) {
    if (compareJalaliDates(period.effectiveDate, targetDate) <= 0) {
      selected = period;
    } else {
      break;
    }
  }
  return selected;
}

/**
 * Computes current land ownership basis points for every partner after applying
 * all LandShareTransfer records in chronological order.
 */
export function computeCurrentLandOwnership(
  partners: Partner[],
  land: LandInfo,
  landShareTransfers: LandShareTransfer[]
): Record<string, number> {
  const ownership: Record<string, number> = {};
  for (const p of partners) {
    ownership[p.id] = Math.trunc(land.initialOwnershipShares[p.id] ?? 0);
  }
  const sortedTransfers = [...landShareTransfers].sort((a, b) =>
    compareJalaliDates(a.date, b.date)
  );
  for (const t of sortedTransfers) {
    const bp = Math.max(0, Math.trunc(t.shareBasisPoints));
    ownership[t.sellerPartnerId] = (ownership[t.sellerPartnerId] ?? 0) - bp;
    ownership[t.buyerPartnerId] = (ownership[t.buyerPartnerId] ?? 0) + bp;
  }
  return ownership;
}

/**
 * Greedy minimum-transfer settlement solver.
 * Produces exact integer transfers from debtors (balance < 0) to creditors (balance > 0).
 */
export function computeSettlementPlan(
  balances: Array<{ partnerId: string; amount: number }>
): SettlementRecommendation[] {
  const creditors = balances
    .filter((b) => b.amount > 0)
    .map((b) => ({ partnerId: b.partnerId, remaining: Math.trunc(b.amount) }))
    .sort((a, b) => b.remaining - a.remaining || a.partnerId.localeCompare(b.partnerId));

  const debtors = balances
    .filter((b) => b.amount < 0)
    .map((b) => ({ partnerId: b.partnerId, remaining: Math.abs(Math.trunc(b.amount)) }))
    .sort((a, b) => b.remaining - a.remaining || a.partnerId.localeCompare(b.partnerId));

  const settlements: SettlementRecommendation[] = [];
  let ci = 0;
  let di = 0;

  while (ci < creditors.length && di < debtors.length) {
    const creditor = creditors[ci];
    const debtor = debtors[di];
    const transferAmount = Math.min(creditor.remaining, debtor.remaining);

    if (transferAmount > 0) {
      settlements.push({
        fromPartnerId: debtor.partnerId,
        toPartnerId: creditor.partnerId,
        amount: transferAmount,
      });
      creditor.remaining -= transferAmount;
      debtor.remaining -= transferAmount;
    }

    if (creditor.remaining === 0) ci += 1;
    if (debtor.remaining === 0) di += 1;
  }

  return settlements;
}

export interface ReportFilterOptions {
  fromDate?: string;
  toDate?: string;
  todayJalali?: string;
}

/**
 * Main pure accounting engine.
 * Computes full financial state of the project with strict integer Toman math,
 * zero double-counting, separated Land / Construction / Inter-Partner Transfers,
 * and strict zero-sum balance verification.
 */
export function calculateProjectFinancials(
  db: ProjectDatabase,
  options?: ReportFilterOptions
): ProjectFinancialReport {
  const today = options?.todayJalali ?? getTodayJalali();
  const fromDate = options?.fromDate ? normalizeJalaliDate(options.fromDate) : null;
  const toDate = options?.toDate ? normalizeJalaliDate(options.toDate) : null;

  const isInRange = (date: string): boolean => {
    if (fromDate && compareJalaliDates(date, fromDate) < 0) return false;
    if (toDate && compareJalaliDates(date, toDate) > 0) return false;
    return true;
  };

  const filteredExpenses = db.expenses.filter((e) => isInRange(e.date));
  const filteredTransfers = db.partnerTransfers.filter((t) => isInRange(t.date));
  const filteredLandTransfers = db.landShareTransfers.filter((lt) => isInRange(lt.date));

  const sortedPeriods = sortSharePeriods(db.sharePeriods);
  const latestPeriod = sortedPeriods.length > 0 ? sortedPeriods[sortedPeriods.length - 1] : null;
  const currentLandOwnership = computeCurrentLandOwnership(
    db.partners,
    db.land,
    db.landShareTransfers
  );

  // Initialize per-partner accumulators
  const acc: Record<
    string,
    {
      landExternalPaid: number;
      landInitialPaidObligation: number;
      landAgreedOwnershipValue: number;
      landSharePurchaseObligation: number;
      landShareSaleReceivable: number;
      landTransfersOut: number;
      landTransfersIn: number;
      constructionShareObligation: number;
      constructionUnpaidProjectedShare: number;
      constructionPaid: number;
      constructionUnpaidRecorded: number;
      constructionTransfersOut: number;
      constructionTransfersIn: number;
      generalTransfersOut: number;
      generalTransfersIn: number;
    }
  > = {};

  for (const partner of db.partners) {
    acc[partner.id] = {
      landExternalPaid: 0,
      landInitialPaidObligation: 0,
      landAgreedOwnershipValue: 0,
      landSharePurchaseObligation: 0,
      landShareSaleReceivable: 0,
      landTransfersOut: 0,
      landTransfersIn: 0,
      constructionShareObligation: 0,
      constructionUnpaidProjectedShare: 0,
      constructionPaid: 0,
      constructionUnpaidRecorded: 0,
      constructionTransfersOut: 0,
      constructionTransfersIn: 0,
      generalTransfersOut: 0,
      generalTransfersIn: 0,
    };
  }

  // 1. LAND ACCOUNTING (never mixed into construction costs)
  const totalLandAgreedValue = Math.max(0, Math.trunc(db.land.totalAgreedValue || 0));
  let totalLandExternalPaid = 0;

  for (const partner of db.partners) {
    const paid = Math.max(0, Math.trunc(db.land.externalPayments[partner.id] ?? 0));
    acc[partner.id].landExternalPaid = paid;
    totalLandExternalPaid += paid;
  }

  const totalLandExternalRemaining = Math.max(0, totalLandAgreedValue - totalLandExternalPaid);

  // Allocate actually paid external land amount across initial ownership shares
  // (Ensures if Partner A bought 100% of land initially, A's initial paid obligation == A's external payment -> delta 0;
  //  and if A & B bought 50/50 jointly with unequal external payments, the difference is settled accurately.)
  const initialLandWeights: ShareWeight[] = db.partners.map((p) => ({
    partnerId: p.id,
    basisPoints: Math.max(0, Math.trunc(db.land.initialOwnershipShares[p.id] ?? 0)),
  }));
  const allocatedExternalLand = allocateAmountInteger(totalLandExternalPaid, initialLandWeights);

  const currentLandWeights: ShareWeight[] = db.partners.map((p) => ({
    partnerId: p.id,
    basisPoints: Math.max(0, Math.trunc(currentLandOwnership[p.id] ?? 0)),
  }));
  const allocatedAgreedLandValue = allocateAmountInteger(totalLandAgreedValue, currentLandWeights);

  for (const partner of db.partners) {
    acc[partner.id].landInitialPaidObligation = allocatedExternalLand[partner.id] ?? 0;
    acc[partner.id].landAgreedOwnershipValue = allocatedAgreedLandValue[partner.id] ?? 0;
  }

  // Apply inter-partner Land Share Transfer deals (e.g., Partner B buying 50% from Partner A)
  let totalLandShareTransfersValue = 0;
  for (const lt of filteredLandTransfers) {
    const amount = Math.max(0, Math.trunc(lt.agreedAmount));
    totalLandShareTransfersValue += amount;
    if (acc[lt.sellerPartnerId]) {
      acc[lt.sellerPartnerId].landShareSaleReceivable += amount;
    }
    if (acc[lt.buyerPartnerId]) {
      acc[lt.buyerPartnerId].landSharePurchaseObligation += amount;
    }
  }

  // 2. CONSTRUCTION EXPENSES ACCOUNTING (with dated share periods)
  let totalConstructionAll = 0;
  let totalConstructionPaid = 0;
  let totalConstructionUnpaid = 0;
  let totalChecksPending = 0;

  const categoryTotals: Record<string, { paid: number; unpaid: number; count: number }> = {};
  for (const cat of db.categories) {
    categoryTotals[cat.id] = { paid: 0, unpaid: 0, count: 0 };
  }

  const pendingChecks: CheckAlertItem[] = [];

  for (const expense of filteredExpenses) {
    const amount = Math.max(0, Math.trunc(expense.amount));
    totalConstructionAll += amount;

    if (!categoryTotals[expense.categoryId]) {
      categoryTotals[expense.categoryId] = { paid: 0, unpaid: 0, count: 0 };
    }
    categoryTotals[expense.categoryId].count += 1;

    const period = getEffectiveSharePeriod(sortedPeriods, expense.date);
    const weights: ShareWeight[] = period
      ? db.partners.map((p) => ({
          partnerId: p.id,
          basisPoints: Math.max(0, Math.trunc(period.shares[p.id] ?? 0)),
        }))
      : db.partners.map((p) => ({ partnerId: p.id, basisPoints: 0 }));

    const split = allocateAmountInteger(amount, weights);

    if (expense.paymentStatus === 'paid') {
      totalConstructionPaid += amount;
      categoryTotals[expense.categoryId].paid += amount;

      if (acc[expense.payerPartnerId]) {
        acc[expense.payerPartnerId].constructionPaid += amount;
      }
      for (const partner of db.partners) {
        acc[partner.id].constructionShareObligation += split[partner.id] ?? 0;
      }
    } else {
      // Unpaid vendor liability or uncashed check: separated from cash partner settlement
      totalConstructionUnpaid += amount;
      categoryTotals[expense.categoryId].unpaid += amount;

      if (acc[expense.payerPartnerId]) {
        acc[expense.payerPartnerId].constructionUnpaidRecorded += amount;
      }
      for (const partner of db.partners) {
        acc[partner.id].constructionUnpaidProjectedShare += split[partner.id] ?? 0;
      }

      if (expense.paymentMethod === 'check') {
        totalChecksPending += amount;
        const days = expense.checkDueDate
          ? diffJalaliDays(today, expense.checkDueDate)
          : null;
        const daysUntilDue = days ?? 999;
        const severity: CheckAlertItem['severity'] =
          daysUntilDue < 0 ? 'overdue' : daysUntilDue <= 7 ? 'upcoming' : 'future';
        pendingChecks.push({ expense, daysUntilDue, severity });
      }
    }
  }

  pendingChecks.sort((a, b) => a.daysUntilDue - b.daysUntilDue);

  // 3. INTER-PARTNER TRANSFERS (never counted as construction expense)
  let totalPartnerTransfersLand = 0;
  let totalPartnerTransfersConstruction = 0;
  let totalPartnerTransfersGeneral = 0;

  for (const transfer of filteredTransfers) {
    const amount = Math.max(0, Math.trunc(transfer.amount));
    if (!acc[transfer.fromPartnerId] || !acc[transfer.toPartnerId]) continue;
    if (transfer.fromPartnerId === transfer.toPartnerId) continue;

    if (transfer.purpose === 'land') {
      totalPartnerTransfersLand += amount;
      acc[transfer.fromPartnerId].landTransfersOut += amount;
      acc[transfer.toPartnerId].landTransfersIn += amount;
    } else if (transfer.purpose === 'construction') {
      totalPartnerTransfersConstruction += amount;
      acc[transfer.fromPartnerId].constructionTransfersOut += amount;
      acc[transfer.toPartnerId].constructionTransfersIn += amount;
    } else {
      totalPartnerTransfersGeneral += amount;
      acc[transfer.fromPartnerId].generalTransfersOut += amount;
      acc[transfer.toPartnerId].generalTransfersIn += amount;
    }
  }

  const totalPartnerTransfersAll =
    totalPartnerTransfersLand +
    totalPartnerTransfersConstruction +
    totalPartnerTransfersGeneral;

  // 4. ASSEMBLE PER-PARTNER SUMMARIES & ZERO-SUM VERIFICATION
  let totalCreditsSum = 0;
  let totalDebtsSum = 0;
  let zeroSumInvariantDelta = 0;

  const partnerSummaries: PartnerFinancialSummary[] = db.partners.map((partner) => {
    const a = acc[partner.id];

    const landBalance =
      a.landExternalPaid -
      a.landInitialPaidObligation +
      a.landShareSaleReceivable -
      a.landSharePurchaseObligation +
      a.landTransfersOut -
      a.landTransfersIn;

    const landNetContribution = a.landExternalPaid + a.landTransfersOut - a.landTransfersIn;

    const constructionRawBalance = a.constructionPaid - a.constructionShareObligation;
    const constructionBalance =
      constructionRawBalance + a.constructionTransfersOut - a.constructionTransfersIn;

    const generalTransferBalance = a.generalTransfersOut - a.generalTransfersIn;

    const netBalance = landBalance + constructionBalance + generalTransferBalance;

    zeroSumInvariantDelta += netBalance;
    if (netBalance > 0) totalCreditsSum += netBalance;
    if (netBalance < 0) totalDebtsSum += Math.abs(netBalance);

    const totalActualOutflows =
      a.landExternalPaid +
      a.constructionPaid +
      a.landTransfersOut +
      a.constructionTransfersOut +
      a.generalTransfersOut;

    const totalActualInflows =
      a.landTransfersIn + a.constructionTransfersIn + a.generalTransfersIn;

    const netCashContributed = totalActualOutflows - totalActualInflows;

    const totalObligations =
      a.landInitialPaidObligation +
      a.landSharePurchaseObligation -
      a.landShareSaleReceivable +
      a.constructionShareObligation;

    const status: PartnerFinancialSummary['status'] =
      netBalance > 0 ? 'creditor' : netBalance < 0 ? 'debtor' : 'settled';

    return {
      partnerId: partner.id,
      partnerName: partner.name,
      active: partner.active,
      currentShareBasisPoints: Math.trunc(latestPeriod?.shares[partner.id] ?? 0),
      currentLandOwnershipBasisPoints: Math.trunc(currentLandOwnership[partner.id] ?? 0),

      landExternalPaid: a.landExternalPaid,
      landInitialPaidObligation: a.landInitialPaidObligation,
      landAgreedOwnershipValue: a.landAgreedOwnershipValue,
      landSharePurchaseObligation: a.landSharePurchaseObligation,
      landShareSaleReceivable: a.landShareSaleReceivable,
      landTransfersOut: a.landTransfersOut,
      landTransfersIn: a.landTransfersIn,
      landNetContribution,
      landBalance,

      constructionShareObligation: a.constructionShareObligation,
      constructionUnpaidProjectedShare: a.constructionUnpaidProjectedShare,
      constructionPaid: a.constructionPaid,
      constructionUnpaidRecorded: a.constructionUnpaidRecorded,
      constructionTransfersOut: a.constructionTransfersOut,
      constructionTransfersIn: a.constructionTransfersIn,
      constructionRawBalance,
      constructionBalance,

      generalTransfersOut: a.generalTransfersOut,
      generalTransfersIn: a.generalTransfersIn,
      generalTransferBalance,

      totalObligations,
      totalActualOutflows,
      totalActualInflows,
      netCashContributed,
      netBalance,
      status,
    };
  });

  // 5. CATEGORY SUMMARIES
  const categoryNameMap = new Map<string, ExpenseCategory>();
  for (const c of db.categories) {
    categoryNameMap.set(c.id, c);
  }

  const categorySummaries: CategorySummary[] = Object.entries(categoryTotals)
    .map(([categoryId, totals]) => {
      const totalAmount = totals.paid + totals.unpaid;
      const cat = categoryNameMap.get(categoryId);
      const percentageOfTotal =
        totalConstructionAll > 0
          ? Math.round((totalAmount / totalConstructionAll) * 1000) / 10
          : 0;
      return {
        categoryId,
        categoryName: cat?.name ?? 'دسته حذف‌شده',
        paidAmount: totals.paid,
        unpaidAmount: totals.unpaid,
        totalAmount,
        count: totals.count,
        percentageOfTotal,
      };
    })
    .filter((c) => c.count > 0 || c.totalAmount > 0)
    .sort((a, b) => b.totalAmount - a.totalAmount);

  // 6. SETTLEMENT RECOMMENDATIONS (Net, Land-only, Construction-only)
  const netSettlements = computeSettlementPlan(
    partnerSummaries.map((p) => ({ partnerId: p.partnerId, amount: p.netBalance }))
  );
  const landSettlements = computeSettlementPlan(
    partnerSummaries.map((p) => ({ partnerId: p.partnerId, amount: p.landBalance }))
  );
  const constructionSettlements = computeSettlementPlan(
    partnerSummaries.map((p) => ({ partnerId: p.partnerId, amount: p.constructionBalance }))
  );

  return {
    totalLandAgreedValue,
    totalLandExternalPaid,
    totalLandExternalRemaining,
    totalLandShareTransfersValue,

    totalConstructionAll,
    totalConstructionPaid,
    totalConstructionUnpaid,
    totalChecksPending,

    totalPartnerTransfersLand,
    totalPartnerTransfersConstruction,
    totalPartnerTransfersGeneral,
    totalPartnerTransfersAll,

    totalCreditsSum,
    totalDebtsSum,
    zeroSumInvariantDelta,

    partnerSummaries,
    categorySummaries,
    netSettlements,
    landSettlements,
    constructionSettlements,
    pendingChecks,
  };
}

/**
 * Validates a single expense record before saving.
 */
export function validateExpense(expense: Expense): string[] {
  const errors: string[] = [];
  if (!normalizeJalaliDate(expense.date)) {
    errors.push('تاریخ شمسی معتبر نیست (قالب صحیح: 1404/01/15).');
  }
  if (!expense.title.trim()) {
    errors.push('عنوان آیتم هزینه نمی‌تواند خالی باشد.');
  }
  if (!expense.categoryId) {
    errors.push('دسته هزینه باید انتخاب شود.');
  }
  if (!Number.isInteger(expense.amount) || expense.amount <= 0) {
    errors.push('مبلغ باید عدد صحیح و بزرگ‌تر از صفر باشد.');
  }
  if (!expense.payerPartnerId) {
    errors.push('شریک پرداخت‌کننده باید مشخص شود.');
  }
  if (expense.paymentMethod === 'check') {
    if (!expense.checkNumber.trim()) {
      errors.push('برای پرداخت با چک، شماره چک الزامی است.');
    }
    if (!normalizeJalaliDate(expense.checkDueDate)) {
      errors.push('برای پرداخت با چک، تاریخ سررسید شمسی معتبر الزامی است.');
    }
  }
  return errors;
}

export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  { id: 'cat_materials', name: 'خرید مصالح', active: true, order: 1 },
  { id: 'cat_steel', name: 'آهن‌آلات', active: true, order: 2 },
  { id: 'cat_cement', name: 'سیمان و گچ', active: true, order: 3 },
  { id: 'cat_workers', name: 'دستمزد کارگران', active: true, order: 4 },
  { id: 'cat_master', name: 'دستمزد استادکار', active: true, order: 5 },
  { id: 'cat_transport', name: 'حمل‌ونقل', active: true, order: 6 },
  { id: 'cat_equipment', name: 'اجاره تجهیزات', active: true, order: 7 },
  { id: 'cat_plumbing', name: 'لوله‌کشی', active: true, order: 8 },
  { id: 'cat_electrical', name: 'برق‌کاری', active: true, order: 9 },
  { id: 'cat_hvac', name: 'تأسیسات', active: true, order: 10 },
  { id: 'cat_municipality', name: 'شهرداری و عوارض', active: true, order: 11 },
  { id: 'cat_engineering', name: 'مهندسی و نظارت', active: true, order: 12 },
  { id: 'cat_other', name: 'سایر هزینه‌ها', active: true, order: 13 },
];

/**
 * Creates a clean, realistic initial project database so the user can immediately explore
 * the real-world land + construction partnership scenario (or reset to an empty project with one click).
 */
export function createInitialSeedDatabase(): ProjectDatabase {
  const nowIso = new Date().toISOString();
  const today = getTodayJalali();

  const p1Id = 'partner_1';
  const p2Id = 'partner_2';

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    project: {
      id: 'proj_main',
      name: 'پروژه ساختمانی مشارکتی گلستان',
      address: 'خیابان بهار، پلاک ۴۲',
      startDate: '1404/01/15',
      currency: 'تومان',
      description: 'پروژه ۵ طبقه مسکونی — مشارکت ۵۰/۵۰ شرکا',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    partners: [
      {
        id: p1Id,
        name: 'مهندس محمدی (شریک اول)',
        phone: '09121112233',
        active: true,
        notes: 'خریدار اولیه زمین و مجری پروژه',
        createdAt: nowIso,
      },
      {
        id: p2Id,
        name: 'آقای کریمی (شریک دوم)',
        phone: '09124445566',
        active: true,
        notes: 'شریک سرمایه‌گذار ۵۰ درصد',
        createdAt: nowIso,
      },
    ],
    sharePeriods: [
      {
        id: 'sp_initial',
        effectiveDate: '1404/01/15',
        shares: {
          [p1Id]: 5000,
          [p2Id]: 5000,
        },
        notes: 'توافق اولیه مشارکت ۵۰ به ۵۰',
        createdAt: nowIso,
      },
    ],
    land: {
      totalAgreedValue: 10_000_000_000,
      dealDate: '1404/01/15',
      initialOwnershipShares: {
        [p1Id]: 10000,
        [p2Id]: 0,
      },
      externalPayments: {
        [p1Id]: 10_000_000_000,
        [p2Id]: 0,
      },
      initialOwnersNote: 'خریداری‌شده در ابتدا توسط شریک اول به ارزش ۱۰ میلیارد تومان',
      description: 'عرصه به مساحت ۲۸۰ مترمربع با جواز ۵ طبقه',
    },
    landShareTransfers: [
      {
        id: 'lt_initial_50',
        date: '1404/01/20',
        sellerPartnerId: p1Id,
        buyerPartnerId: p2Id,
        shareBasisPoints: 5000,
        agreedAmount: 5_000_000_000,
        notes: 'واگذاری ۵۰ درصد سهم زمین به شریک دوم طبق مبایعه‌نامه مشارکت',
        createdAt: nowIso,
      },
    ],
    categories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    expenses: [
      {
        id: 'exp_1',
        date: '1404/02/05',
        title: 'صدور پروانه و عوارض شهرداری',
        categoryId: 'cat_municipality',
        amount: 320_000_000,
        payerPartnerId: p1Id,
        payee: 'شهرداری منطقه',
        paymentMethod: 'transfer',
        checkNumber: '',
        checkDueDate: '',
        paymentStatus: 'paid',
        settlementTag: 'unsettled',
        notes: 'فیش نوسازی و پروانه ساخت',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'exp_2',
        date: '1404/02/18',
        title: 'خرید میلگرد و تیرآهن اسکلت (مرحله اول)',
        categoryId: 'cat_steel',
        amount: 480_000_000,
        payerPartnerId: p1Id,
        payee: 'بازرگانی فولاد پارس',
        paymentMethod: 'transfer',
        checkNumber: '',
        checkDueDate: '',
        paymentStatus: 'paid',
        settlementTag: 'unsettled',
        notes: 'فاکتور شماره ۱۰۴۲',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'exp_3',
        date: '1404/03/02',
        title: 'خرید بتن آماده و پمپ فونداسیون',
        categoryId: 'cat_materials',
        amount: 200_000_000,
        payerPartnerId: p2Id,
        payee: 'کارخانه بتن شرق',
        paymentMethod: 'card',
        checkNumber: '',
        checkDueDate: '',
        paymentStatus: 'paid',
        settlementTag: 'unsettled',
        notes: 'بتن‌ریزی کامل فونداسیون',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'exp_4',
        date: '1404/03/15',
        title: 'خرید تیرآهن طبقه سوم (چک صیادی)',
        categoryId: 'cat_steel',
        amount: 150_000_000,
        payerPartnerId: p1Id,
        payee: 'آهن‌فروشی راد',
        paymentMethod: 'check',
        checkNumber: '884512',
        checkDueDate: today,
        paymentStatus: 'unpaid',
        settlementTag: 'unsettled',
        notes: 'چک صیادی ثبت‌شده — هنوز پاس نشده',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    partnerTransfers: [
      {
        id: 'pt_land_1',
        date: '1404/01/25',
        fromPartnerId: p2Id,
        toPartnerId: p1Id,
        amount: 4_000_000_000,
        purpose: 'land',
        paymentMethod: 'transfer',
        referenceNumber: 'SH-994012',
        notes: 'قسط اول خرید ۵۰ درصد سهم زمین از شریک اول',
        createdAt: nowIso,
      },
    ],
    auditLogs: [
      {
        id: 'log_init',
        timestamp: nowIso,
        jalaliDate: today,
        entityType: 'project',
        action: 'create',
        summary: 'ایجاد اولیه پروژه ساختمانی نمونه با ۲ شریک و اطلاعات زمین',
      },
    ],
  };
}

export function createBlankProjectDatabase(): ProjectDatabase {
  const nowIso = new Date().toISOString();
  const today = getTodayJalali();
  const p1Id = 'partner_1';
  const p2Id = 'partner_2';

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    project: {
      id: 'proj_main',
      name: 'پروژه ساختمانی جدید',
      address: '',
      startDate: today,
      currency: 'تومان',
      description: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    partners: [
      {
        id: p1Id,
        name: 'شریک اول',
        phone: '',
        active: true,
        notes: '',
        createdAt: nowIso,
      },
      {
        id: p2Id,
        name: 'شریک دوم',
        phone: '',
        active: true,
        notes: '',
        createdAt: nowIso,
      },
    ],
    sharePeriods: [
      {
        id: 'sp_initial',
        effectiveDate: today,
        shares: { [p1Id]: 5000, [p2Id]: 5000 },
        notes: 'سهم اولیه مساوی',
        createdAt: nowIso,
      },
    ],
    land: {
      totalAgreedValue: 0,
      dealDate: today,
      initialOwnershipShares: { [p1Id]: 5000, [p2Id]: 5000 },
      externalPayments: { [p1Id]: 0, [p2Id]: 0 },
      initialOwnersNote: '',
      description: '',
    },
    landShareTransfers: [],
    categories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    expenses: [],
    partnerTransfers: [],
    auditLogs: [
      {
        id: 'log_blank',
        timestamp: nowIso,
        jalaliDate: today,
        entityType: 'project',
        action: 'create',
        summary: 'ایجاد پروژه خام جدید',
      },
    ],
  };
}
