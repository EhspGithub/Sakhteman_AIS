import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateAmountInteger,
  calculateProjectFinancials,
  createBlankProjectDatabase,
  validateExpense,
} from '../src/engine/accounting.ts';
import {
  createBackupEnvelope,
  parseAndValidateBackupJson,
} from '../src/storage/backup.ts';
import { parseExcelExpensesTsv } from '../src/utils/excelImport.ts';
import {
  compareSemver,
  isSafeGitHubReleaseUrl,
  parseLatestReleasePayload,
  parseSemver,
} from '../src/utils/updater.ts';
import type { Expense, ProjectDatabase } from '../src/types/models.ts';

function makeTwoPartnerDb(): ProjectDatabase {
  const db = createBlankProjectDatabase();
  db.partners[0].name = 'شریک اول';
  db.partners[1].name = 'شریک دوم';
  db.sharePeriods = [
    {
      id: 'sp_1',
      effectiveDate: '1404/01/01',
      shares: { partner_1: 5000, partner_2: 5000 },
      notes: '50/50',
      createdAt: '2025-03-21T00:00:00.000Z',
    },
  ];
  return db;
}

function makeExpense(overrides: Partial<Expense>): Expense {
  return {
    id: overrides.id ?? 'exp_test',
    date: overrides.date ?? '1404/02/10',
    title: overrides.title ?? 'خرید مصالح',
    categoryId: overrides.categoryId ?? 'cat_materials',
    amount: overrides.amount ?? 100_000_000,
    payerPartnerId: overrides.payerPartnerId ?? 'partner_1',
    payee: overrides.payee ?? 'فروشنده نمونه',
    paymentMethod: overrides.paymentMethod ?? 'transfer',
    checkNumber: overrides.checkNumber ?? '',
    checkDueDate: overrides.checkDueDate ?? '',
    paymentStatus: overrides.paymentStatus ?? 'paid',
    settlementTag: overrides.settlementTag ?? 'unsettled',
    notes: overrides.notes ?? '',
    createdAt: '2025-05-01T00:00:00.000Z',
    updatedAt: '2025-05-01T00:00:00.000Z',
  };
}

test('Scenario 1: Two partners equal 50/50 share with different payments (800M vs 200M -> 300M settlement)', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({ id: 'e1', amount: 800_000_000, payerPartnerId: 'partner_1' }),
    makeExpense({ id: 'e2', amount: 200_000_000, payerPartnerId: 'partner_2' })
  );

  const report = calculateProjectFinancials(db);
  assert.equal(report.totalConstructionPaid, 1_000_000_000);
  const p1 = report.partnerSummaries.find((p) => p.partnerId === 'partner_1')!;
  const p2 = report.partnerSummaries.find((p) => p.partnerId === 'partner_2')!;

  assert.equal(p1.constructionShareObligation, 500_000_000);
  assert.equal(p2.constructionShareObligation, 500_000_000);
  assert.equal(p1.netBalance, 300_000_000);
  assert.equal(p2.netBalance, -300_000_000);
  assert.equal(report.netSettlements.length, 1);
  assert.deepEqual(report.netSettlements[0], {
    fromPartnerId: 'partner_2',
    toPartnerId: 'partner_1',
    amount: 300_000_000,
  });
  assert.equal(report.zeroSumInvariantDelta, 0);
});

test('Scenario 2: Unequal shares & indivisible amounts (exact integer Largest Remainder allocation)', () => {
  // 3 partners with 33.33%, 33.33%, 33.34% splitting 100 Toman -> exact sum === 100
  const alloc = allocateAmountInteger(100, [
    { partnerId: 'a', basisPoints: 3333 },
    { partnerId: 'b', basisPoints: 3333 },
    { partnerId: 'c', basisPoints: 3334 },
  ]);
  assert.equal(alloc.a + alloc.b + alloc.c, 100);

  // Two partners 70/30 on 1,000,000,001 Toman
  const db = makeTwoPartnerDb();
  db.sharePeriods[0].shares = { partner_1: 7000, partner_2: 3000 };
  db.expenses.push(makeExpense({ id: 'e1', amount: 1_000_000_001, payerPartnerId: 'partner_1' }));

  const report = calculateProjectFinancials(db);
  const p1 = report.partnerSummaries[0];
  const p2 = report.partnerSummaries[1];
  assert.equal(p1.constructionShareObligation + p2.constructionShareObligation, 1_000_000_001);
  assert.equal(p1.constructionShareObligation, 700_000_001);
  assert.equal(p2.constructionShareObligation, 300_000_000);
  assert.equal(report.zeroSumInvariantDelta, 0);
});

test('Scenario 3: Single partner pays 100% of all construction expenses', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({ id: 'e1', amount: 450_000_000, payerPartnerId: 'partner_1' }),
    makeExpense({ id: 'e2', amount: 150_000_000, payerPartnerId: 'partner_1' })
  );

  const report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].netBalance, 300_000_000);
  assert.equal(report.partnerSummaries[1].netBalance, -300_000_000);
  assert.equal(report.netSettlements[0].amount, 300_000_000);
});

test('Scenario 4: Both partners pay partial expenses evenly -> balanced settled state', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({ id: 'e1', amount: 250_000_000, payerPartnerId: 'partner_1' }),
    makeExpense({ id: 'e2', amount: 250_000_000, payerPartnerId: 'partner_2' })
  );

  const report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].netBalance, 0);
  assert.equal(report.partnerSummaries[1].netBalance, 0);
  assert.equal(report.partnerSummaries[0].status, 'settled');
  assert.equal(report.netSettlements.length, 0);
});

test('Scenario 5 & 6 & 7: Land share purchase by new partner, unpaid land debt, and installment settlement (never mixed into construction costs)', () => {
  const db = makeTwoPartnerDb();
  // Partner 1 initially bought 100% of 10B land
  db.land = {
    totalAgreedValue: 10_000_000_000,
    dealDate: '1404/01/01',
    initialOwnershipShares: { partner_1: 10000, partner_2: 0 },
    externalPayments: { partner_1: 10_000_000_000, partner_2: 0 },
    initialOwnersNote: 'خرید اولیه توسط شریک اول',
    description: '',
  };
  // Partner 2 buys 50% of land from Partner 1 for 5B
  db.landShareTransfers.push({
    id: 'lt_1',
    date: '1404/01/10',
    sellerPartnerId: 'partner_1',
    buyerPartnerId: 'partner_2',
    shareBasisPoints: 5000,
    agreedAmount: 5_000_000_000,
    notes: 'خرید ۵۰ درصد سهم زمین',
    createdAt: '2025-04-01T00:00:00.000Z',
  });

  // Scenario 5 & 6: Before any payment -> Partner 2 owes 5B to Partner 1, construction cost is STILL 0!
  let report = calculateProjectFinancials(db);
  assert.equal(report.totalConstructionAll, 0);
  assert.equal(report.partnerSummaries[0].currentLandOwnershipBasisPoints, 5000);
  assert.equal(report.partnerSummaries[1].currentLandOwnershipBasisPoints, 5000);
  assert.equal(report.partnerSummaries[0].landBalance, 5_000_000_000);
  assert.equal(report.partnerSummaries[1].landBalance, -5_000_000_000);
  assert.equal(report.zeroSumInvariantDelta, 0);

  // Scenario 7: Partner 2 pays 3B installment, then 2B final payment for land share
  db.partnerTransfers.push({
    id: 'pt_1',
    date: '1404/01/15',
    fromPartnerId: 'partner_2',
    toPartnerId: 'partner_1',
    amount: 3_000_000_000,
    purpose: 'land',
    paymentMethod: 'transfer',
    referenceNumber: '111',
    notes: 'قسط اول زمین',
    createdAt: '2025-04-05T00:00:00.000Z',
  });

  report = calculateProjectFinancials(db);
  assert.equal(report.totalConstructionAll, 0);
  assert.equal(report.partnerSummaries[0].landBalance, 2_000_000_000);
  assert.equal(report.partnerSummaries[1].landBalance, -2_000_000_000);

  db.partnerTransfers.push({
    id: 'pt_2',
    date: '1404/02/01',
    fromPartnerId: 'partner_2',
    toPartnerId: 'partner_1',
    amount: 2_000_000_000,
    purpose: 'land',
    paymentMethod: 'transfer',
    referenceNumber: '222',
    notes: 'تسویه کامل زمین',
    createdAt: '2025-04-21T00:00:00.000Z',
  });

  report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].landBalance, 0);
  assert.equal(report.partnerSummaries[1].landBalance, 0);
  assert.equal(report.partnerSummaries[0].landNetContribution, 5_000_000_000);
  assert.equal(report.partnerSummaries[1].landNetContribution, 5_000_000_000);
});

test('Scenario 8: Unpaid expense to vendor is separated from cash partner settlement', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({ id: 'e1', amount: 200_000_000, payerPartnerId: 'partner_1', paymentStatus: 'paid' }),
    makeExpense({ id: 'e2', amount: 300_000_000, payerPartnerId: 'partner_1', paymentStatus: 'unpaid' })
  );

  const report = calculateProjectFinancials(db);
  assert.equal(report.totalConstructionAll, 500_000_000);
  assert.equal(report.totalConstructionPaid, 200_000_000);
  assert.equal(report.totalConstructionUnpaid, 300_000_000);
  // Only the 200M paid expense enters cash partner settlement -> Partner 2 owes 100M, NOT 250M
  assert.equal(report.partnerSummaries[0].netBalance, 100_000_000);
  assert.equal(report.partnerSummaries[1].netBalance, -100_000_000);
  assert.equal(report.partnerSummaries[1].constructionUnpaidProjectedShare, 150_000_000);
});

test('Scenario 9: Check payment with future due date -> pending alert -> marked paid', () => {
  const db = makeTwoPartnerDb();
  const checkExp = makeExpense({
    id: 'e_chk',
    amount: 160_000_000,
    payerPartnerId: 'partner_1',
    paymentMethod: 'check',
    checkNumber: '991234',
    checkDueDate: '1404/04/10',
    paymentStatus: 'unpaid',
  });
  assert.deepEqual(validateExpense(checkExp), []);
  db.expenses.push(checkExp);

  // Check validation allows empty check number/due date (removed from UI), but rejects malformed due date
  assert.deepEqual(validateExpense({ ...checkExp, checkNumber: '', checkDueDate: '' }), []);
  assert.ok(validateExpense({ ...checkExp, checkDueDate: 'invalid-date' }).length > 0);

  let report = calculateProjectFinancials(db, { todayJalali: '1404/04/05' });
  assert.equal(report.pendingChecks.length, 1);
  assert.equal(report.pendingChecks[0].daysUntilDue, 5);
  assert.equal(report.pendingChecks[0].severity, 'upcoming');
  assert.equal(report.partnerSummaries[0].netBalance, 0);

  // Mark check as paid
  db.expenses[0].paymentStatus = 'paid';
  report = calculateProjectFinancials(db, { todayJalali: '1404/04/10' });
  assert.equal(report.pendingChecks.length, 0);
  assert.equal(report.partnerSummaries[0].netBalance, 80_000_000);
  assert.equal(report.partnerSummaries[1].netBalance, -80_000_000);
});

test('Scenario 10: Partner-to-partner transfer settles debt without counting as new expense (and settlementTag does not double-count)', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({
      id: 'e1',
      amount: 400_000_000,
      payerPartnerId: 'partner_1',
      settlementTag: 'settled', // Visual tag only — must NOT double-count!
    })
  );

  let report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].netBalance, 200_000_000);

  db.partnerTransfers.push({
    id: 'pt_c1',
    date: '1404/02/20',
    fromPartnerId: 'partner_2',
    toPartnerId: 'partner_1',
    amount: 200_000_000,
    purpose: 'construction',
    paymentMethod: 'transfer',
    referenceNumber: 'TR-1',
    notes: 'تسویه ساخت',
    createdAt: '2025-05-10T00:00:00.000Z',
  });

  report = calculateProjectFinancials(db);
  assert.equal(report.totalConstructionPaid, 400_000_000); // Unchanged!
  assert.equal(report.partnerSummaries[0].netBalance, 0);
  assert.equal(report.partnerSummaries[1].netBalance, 0);
});

test('Scenario 11: Mid-project equity share change preserves historical expense allocations', () => {
  const db = makeTwoPartnerDb();
  // From 1404/01/01: 50/50
  // From 1404/06/01: 60/40
  db.sharePeriods.push({
    id: 'sp_2',
    effectiveDate: '1404/06/01',
    shares: { partner_1: 6000, partner_2: 4000 },
    notes: 'تغییر سهم به ۶۰/۴۰',
    createdAt: '2025-08-23T00:00:00.000Z',
  });

  db.expenses.push(
    // Before change -> 50/50 (50M each)
    makeExpense({ id: 'e_old', date: '1404/05/15', amount: 100_000_000, payerPartnerId: 'partner_1' }),
    // On/After change -> 60/40 (60M / 40M)
    makeExpense({ id: 'e_new', date: '1404/06/01', amount: 100_000_000, payerPartnerId: 'partner_1' })
  );

  const report = calculateProjectFinancials(db);
  const p1 = report.partnerSummaries[0];
  const p2 = report.partnerSummaries[1];
  assert.equal(p1.constructionShareObligation, 110_000_000); // 50M + 60M
  assert.equal(p2.constructionShareObligation, 90_000_000); // 50M + 40M
  assert.equal(p1.netBalance, 90_000_000);
  assert.equal(p2.netBalance, -90_000_000);
});

test('Scenario 12: Editing and deleting an expense recalculates balances accurately', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({ id: 'e1', amount: 100_000_000, payerPartnerId: 'partner_1' }),
    makeExpense({ id: 'e2', amount: 300_000_000, payerPartnerId: 'partner_2' })
  );

  let report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[1].netBalance, 100_000_000);

  // Edit e1 from 100M to 500M
  db.expenses[0].amount = 500_000_000;
  report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].netBalance, 100_000_000);
  assert.equal(report.partnerSummaries[1].netBalance, -100_000_000);

  // Delete e2
  db.expenses = db.expenses.filter((e) => e.id !== 'e2');
  report = calculateProjectFinancials(db);
  assert.equal(report.totalConstructionPaid, 500_000_000);
  assert.equal(report.partnerSummaries[0].netBalance, 250_000_000);
  assert.equal(report.partnerSummaries[1].netBalance, -250_000_000);
});

test('Scenario 13: Backup export with checksum, validation, and restore fidelity', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(makeExpense({ id: 'e1', amount: 777_000_000, payerPartnerId: 'partner_1' }));

  const envelope = createBackupEnvelope(db);
  const serialized = JSON.stringify(envelope);
  const validated = parseAndValidateBackupJson(serialized);

  assert.equal(validated.valid, true);
  assert.equal(validated.warnings.length, 0);
  assert.equal(validated.meta?.expensesCount, 1);
  assert.equal(validated.meta?.totalConstructionExpenses, 777_000_000);
  assert.deepEqual(
    calculateProjectFinancials(validated.data!),
    calculateProjectFinancials(db)
  );

  // Invalid JSON rejected
  assert.equal(parseAndValidateBackupJson('{broken').valid, false);
  // Corrupted share sum rejected
  const badEnvelope = createBackupEnvelope(db);
  badEnvelope.data.sharePeriods[0].shares.partner_1 = 9000; // sum = 14000 != 10000
  assert.equal(parseAndValidateBackupJson(JSON.stringify(badEnvelope)).valid, false);
});

test('Scenario 14: Complex 3-partner zero-sum invariant across land, share transfers, dated periods & settlements', () => {
  const db = makeTwoPartnerDb();
  db.partners.push({
    id: 'partner_3',
    name: 'شریک سوم',
    phone: '',
    active: true,
    notes: '',
    createdAt: '2025-03-21T00:00:00.000Z',
  });
  db.sharePeriods = [
    {
      id: 'sp_1',
      effectiveDate: '1404/01/01',
      shares: { partner_1: 5000, partner_2: 3000, partner_3: 2000 },
      notes: 'initial',
      createdAt: '2025-03-21T00:00:00.000Z',
    },
    {
      id: 'sp_2',
      effectiveDate: '1404/05/01',
      shares: { partner_1: 3334, partner_2: 3333, partner_3: 3333 },
      notes: 'equalized',
      createdAt: '2025-07-23T00:00:00.000Z',
    },
  ];
  db.land = {
    totalAgreedValue: 15_000_000_000,
    dealDate: '1404/01/01',
    initialOwnershipShares: { partner_1: 6000, partner_2: 4000, partner_3: 0 },
    externalPayments: { partner_1: 11_000_000_000, partner_2: 4_000_000_000, partner_3: 0 },
    initialOwnersNote: '',
    description: '',
  };
  db.landShareTransfers.push({
    id: 'lt_3',
    date: '1404/02/01',
    sellerPartnerId: 'partner_1',
    buyerPartnerId: 'partner_3',
    shareBasisPoints: 2000,
    agreedAmount: 3_111_111_111,
    notes: 'انتقال ۲۰ درصد زمین',
    createdAt: '2025-04-21T00:00:00.000Z',
  });
  db.expenses.push(
    makeExpense({ id: 'e1', date: '1404/03/05', amount: 987_654_321, payerPartnerId: 'partner_1' }),
    makeExpense({ id: 'e2', date: '1404/05/12', amount: 1_234_567_891, payerPartnerId: 'partner_2' }),
    makeExpense({ id: 'e3', date: '1404/06/01', amount: 555_555_555, payerPartnerId: 'partner_3' }),
    makeExpense({
      id: 'e4',
      date: '1404/06/10',
      amount: 400_000_000,
      payerPartnerId: 'partner_1',
      paymentStatus: 'unpaid',
    })
  );
  db.partnerTransfers.push({
    id: 'pt_3',
    date: '1404/06/15',
    fromPartnerId: 'partner_3',
    toPartnerId: 'partner_1',
    amount: 1_500_000_000,
    purpose: 'land',
    paymentMethod: 'transfer',
    referenceNumber: 'R1',
    notes: '',
    createdAt: '2025-09-06T00:00:00.000Z',
  });

  const report = calculateProjectFinancials(db);
  assert.equal(report.zeroSumInvariantDelta, 0);
  assert.equal(report.totalCreditsSum, report.totalDebtsSum);

  const settlementSum = report.netSettlements.reduce((s, item) => s + item.amount, 0);
  assert.equal(settlementSum, report.totalCreditsSum);
  assert.ok(report.netSettlements.length <= 2); // At most N - 1 transfers
});

test('Scenario 15: Excel multi-row TSV import parses 9-column and compact rows with defaults, errors, and duplicate detection', () => {
  const db = makeTwoPartnerDb();
  db.expenses.push(
    makeExpense({
      id: 'existing_1',
      date: '1404/03/20',
      title: 'خرید سیمان',
      amount: 45_000_000,
      payerPartnerId: 'partner_1',
    })
  );

  const rawTsv = [
    'تاریخ\tعنوان آیتم\tدسته هزینه\tمبلغ\tپرداخت‌کننده\tپرداخت به\tروش پرداخت\tوضعیت پرداخت\tتوضیحات',
    '1404/03/20\tخرید سیمان\tمصالح ساختمانی\t45,000,000\tشریک اول\tمصالح امید\t\t\tتکراری با موجود',
    '1404/03/22\tدستمزد آرماتوربندی\tاسکلت و بتن\t80000000\tشریک دوم\tاستاد کریمی\tنقدی\tپرداخت‌نشده\tطبقه اول',
    'خرید میلگرد\t120000000',
    '1404/99/99\tردیف تاریخ خراب\tمصالح\t1000000',
    '1404/03/25\tردیف بدون مبلغ\tمصالح\t0',
  ].join('\n');

  const preview = parseExcelExpensesTsv(rawTsv, db, '1404/03/25');
  assert.equal(preview.skippedHeader, true);
  assert.equal(preview.validExpenses.length, 3);
  assert.equal(preview.errors.length, 2);
  assert.deepEqual(preview.duplicateLineNumbers, [2]);

  // Row 1: defaults paymentMethod='transfer', paymentStatus='paid'
  assert.equal(preview.validExpenses[0].paymentMethod, 'transfer');
  assert.equal(preview.validExpenses[0].paymentStatus, 'paid');
  assert.equal(preview.validExpenses[0].payee, 'مصالح امید');

  // Row 2: explicit cash + unpaid + partner_2
  assert.equal(preview.validExpenses[1].payerPartnerId, 'partner_2');
  assert.equal(preview.validExpenses[1].paymentMethod, 'cash');
  assert.equal(preview.validExpenses[1].paymentStatus, 'unpaid');
  assert.equal(preview.validExpenses[1].notes, 'طبقه اول');

  // Row 3: compact 2-column row uses todayOverride and defaults
  assert.equal(preview.validExpenses[2].date, '1404/03/25');
  assert.equal(preview.validExpenses[2].title, 'خرید میلگرد');
  assert.equal(preview.validExpenses[2].amount, 120_000_000);
  assert.equal(preview.validExpenses[2].paymentMethod, 'transfer');
  assert.equal(preview.validExpenses[2].paymentStatus, 'paid');
});

test('Scenario 16: Editing land share transfer and editing/deleting share periods recalculate balances cleanly', () => {
  const db = makeTwoPartnerDb();
  db.land = {
    totalAgreedValue: 10_000_000_000,
    dealDate: '1404/01/01',
    initialOwnershipShares: { partner_1: 10000, partner_2: 0 },
    externalPayments: { partner_1: 10_000_000_000, partner_2: 0 },
    initialOwnersNote: '',
    description: '',
  };
  db.landShareTransfers.push({
    id: 'lt_edit',
    date: '1404/01/10',
    sellerPartnerId: 'partner_1',
    buyerPartnerId: 'partner_2',
    shareBasisPoints: 5000,
    agreedAmount: 5_000_000_000,
    notes: 'توافق اولیه',
    createdAt: '2025-04-01T00:00:00.000Z',
  });
  db.sharePeriods.push({
    id: 'sp_2',
    effectiveDate: '1404/05/01',
    shares: { partner_1: 6000, partner_2: 4000 },
    notes: 'بازه دوم',
    createdAt: '2025-07-23T00:00:00.000Z',
  });
  db.expenses.push(
    makeExpense({ id: 'e_p1', date: '1404/02/15', amount: 100_000_000, payerPartnerId: 'partner_1' }),
    makeExpense({ id: 'e_p2', date: '1404/05/10', amount: 100_000_000, payerPartnerId: 'partner_1' })
  );

  // Edit land share transfer from 50% / 5B to 40% / 4B
  db.landShareTransfers[0] = {
    ...db.landShareTransfers[0],
    shareBasisPoints: 4000,
    agreedAmount: 4_000_000_000,
  };
  let report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].currentLandOwnershipBasisPoints, 6000);
  assert.equal(report.partnerSummaries[1].currentLandOwnershipBasisPoints, 4000);
  assert.equal(report.partnerSummaries[0].landBalance, 4_000_000_000);
  assert.equal(report.zeroSumInvariantDelta, 0);

  // Edit share period sp_2 from 60/40 to 70/30
  db.sharePeriods[1] = {
    ...db.sharePeriods[1],
    shares: { partner_1: 7000, partner_2: 3000 },
  };
  report = calculateProjectFinancials(db);
  assert.equal(report.partnerSummaries[0].constructionShareObligation, 120_000_000); // 50M + 70M
  assert.equal(report.partnerSummaries[1].constructionShareObligation, 80_000_000); // 50M + 30M
  assert.equal(report.zeroSumInvariantDelta, 0);

  // Delete share period sp_2 -> both expenses revert to sp_1 (50/50 -> 100M each) without deleting any expense
  db.sharePeriods = db.sharePeriods.filter((sp) => sp.id !== 'sp_2');
  report = calculateProjectFinancials(db);
  assert.equal(db.expenses.length, 2);
  assert.equal(report.partnerSummaries[0].constructionShareObligation, 100_000_000);
  assert.equal(report.partnerSummaries[1].constructionShareObligation, 100_000_000);
  assert.equal(report.zeroSumInvariantDelta, 0);
});

test('Scenario 17: Updater semver comparison, strict GitHub URL validation, and release asset extraction', () => {
  assert.deepEqual(parseSemver('v1.2.1'), [1, 2, 1]);
  assert.deepEqual(parseSemver('۱.۳.۰'), [1, 3, 0]);
  assert.equal(parseSemver('invalid'), null);

  assert.equal(compareSemver('1.3.0', '1.2.1'), 1);
  assert.equal(compareSemver('v1.2.1', '1.2.1'), 0);
  assert.equal(compareSemver('1.2.0', '1.2.1'), -1);

  assert.equal(
    isSafeGitHubReleaseUrl(
      'https://github.com/EhspGithub/Sakhteman_AIS/releases/download/v1.3.0/HesabSakhteman-Windows-Setup-v1.3.0.exe'
    ),
    true
  );
  assert.equal(isSafeGitHubReleaseUrl('http://github.com/EhspGithub/Sakhteman_AIS/releases/tag/v1.3.0'), false);
  assert.equal(isSafeGitHubReleaseUrl('https://evil.example.com/setup.exe'), false);
  assert.equal(isSafeGitHubReleaseUrl('javascript:alert(1)'), false);

  const parsed = parseLatestReleasePayload(
    {
      tag_name: 'v1.3.0',
      name: 'HesabSakhteman-v1.3.0',
      html_url: 'https://github.com/EhspGithub/Sakhteman_AIS/releases/tag/v1.3.0',
      published_at: '2026-12-23T20:00:00Z',
      body: 'افزودن قابلیت بروزرسانی مستقیم',
      assets: [
        {
          name: 'HesabSakhteman-Windows-Setup-v1.3.0.exe',
          size: 5_200_000,
          browser_download_url:
            'https://github.com/EhspGithub/Sakhteman_AIS/releases/download/v1.3.0/HesabSakhteman-Windows-Setup-v1.3.0.exe',
        },
        {
          name: 'HesabSakhteman-Windows-Setup-v1.3.0.msi',
          size: 6_400_000,
          browser_download_url:
            'https://github.com/EhspGithub/Sakhteman_AIS/releases/download/v1.3.0/HesabSakhteman-Windows-Setup-v1.3.0.msi',
        },
        {
          name: 'HesabSakhteman-Windows-Portable-v1.3.0.exe',
          size: 4_800_000,
          browser_download_url:
            'https://github.com/EhspGithub/Sakhteman_AIS/releases/download/v1.3.0/HesabSakhteman-Windows-Portable-v1.3.0.exe',
        },
        {
          name: 'HesabSakhteman-Web-SingleFile-v1.3.0.html',
          size: 1_160_000,
          browser_download_url:
            'https://github.com/EhspGithub/Sakhteman_AIS/releases/download/v1.3.0/HesabSakhteman-Web-SingleFile-v1.3.0.html',
        },
        {
          name: 'Untrusted-Setup.exe',
          size: 1000,
          browser_download_url: 'https://malicious.invalid/Untrusted-Setup.exe',
        },
      ],
    },
    '1.2.1'
  );

  assert.equal(parsed.hasUpdate, true);
  assert.equal(parsed.latestVersion, '1.3.0');
  assert.equal(parsed.setupExeAsset?.name, 'HesabSakhteman-Windows-Setup-v1.3.0.exe');
  assert.equal(parsed.msiAsset?.name, 'HesabSakhteman-Windows-Setup-v1.3.0.msi');
  assert.equal(parsed.portableExeAsset?.name, 'HesabSakhteman-Windows-Portable-v1.3.0.exe');
  assert.equal(parsed.singleFileHtmlAsset?.name, 'HesabSakhteman-Web-SingleFile-v1.3.0.html');

  const upToDate = parseLatestReleasePayload({ tag_name: 'v1.2.1', assets: [] }, '1.2.1');
  assert.equal(upToDate.hasUpdate, false);
});
