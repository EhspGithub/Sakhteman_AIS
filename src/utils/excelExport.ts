import * as XLSX from 'xlsx';
import type { Expense, ProjectDatabase, ProjectFinancialReport } from '../types/models';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  SETTLEMENT_TAG_LABELS,
  TRANSFER_PURPOSE_LABELS,
} from './format';
import { getTodayJalali } from './jalali';

function applyRtlAndWidths(ws: XLSX.WorkSheet, widths: number[]): void {
  ws['!cols'] = widths.map((wch) => ({ wch }));
  // SheetJS RTL workbook view metadata
  (ws as Record<string, unknown>)['!views'] = [{ rightToLeft: true }];
}

function sanitizeFileName(name: string): string {
  return (name || 'HesabSakhteman')
    .replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '_')
    .slice(0, 45);
}

/**
 * Exports a filtered or full list of expenses to a genuine XLSX workbook
 * with numeric Toman values ready for Excel formulas.
 */
export function exportExpensesToExcel(
  expenses: Expense[],
  db: ProjectDatabase,
  label = 'هزینه‌های_ساخت'
): void {
  const partnerMap = new Map(db.partners.map((p) => [p.id, p.name]));
  const categoryMap = new Map(db.categories.map((c) => [c.id, c.name]));

  const rows: (string | number)[][] = [
    [
      'ردیف',
      'تاریخ',
      'عنوان آیتم',
      'دسته هزینه',
      'مبلغ (تومان)',
      'پرداخت‌کننده',
      'پرداخت‌شونده',
      'روش پرداخت',
      'شماره چک',
      'تاریخ سررسید',
      'وضعیت پرداخت',
      'وضعیت تسویه شرکا',
      'توضیحات',
    ],
  ];

  let totalPaid = 0;
  let totalUnpaid = 0;

  expenses.forEach((exp, idx) => {
    if (exp.paymentStatus === 'paid') totalPaid += exp.amount;
    else totalUnpaid += exp.amount;

    rows.push([
      idx + 1,
      exp.date,
      exp.title,
      categoryMap.get(exp.categoryId) ?? 'نامشخص',
      exp.amount,
      partnerMap.get(exp.payerPartnerId) ?? 'نامشخص',
      exp.payee,
      PAYMENT_METHOD_LABELS[exp.paymentMethod] ?? exp.paymentMethod,
      exp.checkNumber || '',
      exp.checkDueDate || '',
      PAYMENT_STATUS_LABELS[exp.paymentStatus],
      SETTLEMENT_TAG_LABELS[exp.settlementTag],
      exp.notes || '',
    ]);
  });

  rows.push([]);
  rows.push(['', '', 'جمع هزینه‌های پرداخت‌شده', '', totalPaid, '', '', '', '', '', '', '', '']);
  rows.push(['', '', 'جمع هزینه‌های پرداخت‌نشده', '', totalUnpaid, '', '', '', '', '', '', '', '']);
  rows.push(['', '', 'جمع کل هزینه‌های جدول', '', totalPaid + totalUnpaid, '', '', '', '', '', '', '', '']);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  applyRtlAndWidths(ws, [7, 13, 28, 18, 18, 22, 22, 14, 14, 13, 14, 16, 28]);

  // Apply numeric comma format on amount column (index 4 -> E)
  for (let r = 1; r < rows.length; r += 1) {
    const cellRef = XLSX.utils.encode_cell({ r, c: 4 });
    const cell = ws[cellRef];
    if (cell && typeof cell.v === 'number') {
      cell.z = '#,##0';
    }
  }

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'هزینه‌های ساخت');

  const dateStr = getTodayJalali().replace(/\//g, '-');
  const fileName = `${sanitizeFileName(db.project.name)}_${label}_${dateStr}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

/**
 * Exports a complete multi-sheet financial report workbook (Partners, Settlements, Categories, Expenses, Transfers, Land).
 */
export function exportFullFinancialReportExcel(
  db: ProjectDatabase,
  report: ProjectFinancialReport,
  filteredExpenses?: Expense[],
  periodLabel?: string
): void {
  const partnerMap = new Map(db.partners.map((p) => [p.id, p.name]));
  const categoryMap = new Map(db.categories.map((c) => [c.id, c.name]));
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  // Sheet 1: Partner Summary
  const partnerRows: (string | number)[][] = [
    [`گزارش جامع مالی پروژه: ${db.project.name}`, periodLabel ? `بازه: ${periodLabel}` : 'کل پروژه', `تاریخ تهیه: ${getTodayJalali()}`],
    [],
    [
      'نام شریک',
      'درصد مشارکت فعلی',
      'درصد مالکیت زمین',
      'پرداخت مستقیم زمین',
      'تعهد خرید سهم زمین',
      'طلب فروش سهم زمین',
      'انتقال وجه بابت زمین (خروجی)',
      'انتقال وجه بابت زمین (ورودی)',
      'مانده حساب زمین',
      'سهم از هزینه‌های ساخت (پرداخت‌شده)',
      'پرداخت واقعی ساخت',
      'انتقال وجه ساخت (خروجی)',
      'انتقال وجه ساخت (ورودی)',
      'مانده حساب ساخت',
      'مانده نهایی تجمیعی',
      'وضعیت حساب',
    ],
  ];

  for (const p of report.partnerSummaries) {
    partnerRows.push([
      p.partnerName,
      p.currentShareBasisPoints / 100,
      p.currentLandOwnershipBasisPoints / 100,
      p.landExternalPaid,
      p.landSharePurchaseObligation,
      p.landShareSaleReceivable,
      p.landTransfersOut,
      p.landTransfersIn,
      p.landBalance,
      p.constructionShareObligation,
      p.constructionPaid,
      p.constructionTransfersOut,
      p.constructionTransfersIn,
      p.constructionBalance,
      p.netBalance,
      p.status === 'creditor' ? 'طلبکار' : p.status === 'debtor' ? 'بدهکار' : 'تسویه',
    ]);
  }

  const wsPartners = XLSX.utils.aoa_to_sheet(partnerRows);
  applyRtlAndWidths(wsPartners, [22, 14, 14, 18, 18, 18, 18, 18, 18, 20, 18, 18, 18, 18, 20, 12]);
  for (let r = 3; r < partnerRows.length; r += 1) {
    for (let c = 3; c <= 14; c += 1) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (wsPartners[ref] && typeof wsPartners[ref].v === 'number') {
        wsPartners[ref].z = '#,##0';
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsPartners, 'وضعیت مالی شرکا');

  // Sheet 2: Settlement Recommendations
  const settleRows: (string | number)[][] = [
    ['نوع تسویه', 'شریک بدهکار (پرداخت‌کننده)', 'شریک بستانکار (دریافت‌کننده)', 'مبلغ قابل تسویه (تومان)'],
  ];
  for (const s of report.netSettlements) {
    settleRows.push([
      'تسویه نهایی تجمیعی (زمین + ساخت)',
      partnerMap.get(s.fromPartnerId) ?? s.fromPartnerId,
      partnerMap.get(s.toPartnerId) ?? s.toPartnerId,
      s.amount,
    ]);
  }
  for (const s of report.landSettlements) {
    settleRows.push([
      'تسویه تفکیکی بابت زمین',
      partnerMap.get(s.fromPartnerId) ?? s.fromPartnerId,
      partnerMap.get(s.toPartnerId) ?? s.toPartnerId,
      s.amount,
    ]);
  }
  for (const s of report.constructionSettlements) {
    settleRows.push([
      'تسویه تفکیکی بابت ساخت',
      partnerMap.get(s.fromPartnerId) ?? s.fromPartnerId,
      partnerMap.get(s.toPartnerId) ?? s.toPartnerId,
      s.amount,
    ]);
  }
  const wsSettle = XLSX.utils.aoa_to_sheet(settleRows);
  applyRtlAndWidths(wsSettle, [30, 24, 24, 22]);
  for (let r = 1; r < settleRows.length; r += 1) {
    const ref = XLSX.utils.encode_cell({ r, c: 3 });
    if (wsSettle[ref] && typeof wsSettle[ref].v === 'number') wsSettle[ref].z = '#,##0';
  }
  XLSX.utils.book_append_sheet(wb, wsSettle, 'پیشنهاد تسویه شرکا');

  // Sheet 3: Category Summary
  const catRows: (string | number)[][] = [
    ['دسته هزینه', 'تعداد ردیف', 'مبلغ پرداخت‌شده (تومان)', 'مبلغ پرداخت‌نشده (تومان)', 'جمع کل (تومان)', 'درصد از کل'],
  ];
  for (const c of report.categorySummaries) {
    catRows.push([c.categoryName, c.count, c.paidAmount, c.unpaidAmount, c.totalAmount, c.percentageOfTotal]);
  }
  catRows.push([
    'جمع کل',
    report.categorySummaries.reduce((a, b) => a + b.count, 0),
    report.totalConstructionPaid,
    report.totalConstructionUnpaid,
    report.totalConstructionAll,
    100,
  ]);
  const wsCats = XLSX.utils.aoa_to_sheet(catRows);
  applyRtlAndWidths(wsCats, [22, 12, 20, 20, 20, 12]);
  for (let r = 1; r < catRows.length; r += 1) {
    for (let c = 2; c <= 4; c += 1) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (wsCats[ref] && typeof wsCats[ref].v === 'number') wsCats[ref].z = '#,##0';
    }
  }
  XLSX.utils.book_append_sheet(wb, wsCats, 'دسته‌بندی هزینه‌ها');

  // Sheet 4: Expenses Detail
  const expList = filteredExpenses ?? db.expenses;
  const expRows: (string | number)[][] = [
    ['ردیف', 'تاریخ', 'عنوان آیتم', 'دسته', 'مبلغ (تومان)', 'پرداخت‌کننده', 'فروشنده / دریافت‌کننده', 'روش پرداخت', 'شماره چک', 'سررسید', 'وضعیت پرداخت', 'وضعیت تسویه شرکا', 'توضیحات'],
  ];
  expList.forEach((exp, i) => {
    expRows.push([
      i + 1,
      exp.date,
      exp.title,
      categoryMap.get(exp.categoryId) ?? 'نامشخص',
      exp.amount,
      partnerMap.get(exp.payerPartnerId) ?? 'نامشخص',
      exp.payee,
      PAYMENT_METHOD_LABELS[exp.paymentMethod],
      exp.checkNumber,
      exp.checkDueDate,
      PAYMENT_STATUS_LABELS[exp.paymentStatus],
      SETTLEMENT_TAG_LABELS[exp.settlementTag],
      exp.notes,
    ]);
  });
  const wsExp = XLSX.utils.aoa_to_sheet(expRows);
  applyRtlAndWidths(wsExp, [7, 13, 28, 18, 18, 22, 20, 14, 14, 13, 14, 16, 26]);
  for (let r = 1; r < expRows.length; r += 1) {
    const ref = XLSX.utils.encode_cell({ r, c: 4 });
    if (wsExp[ref] && typeof wsExp[ref].v === 'number') wsExp[ref].z = '#,##0';
  }
  XLSX.utils.book_append_sheet(wb, wsExp, 'ریز هزینه‌ها');

  // Sheet 5: Partner Transfers
  const transferRows: (string | number)[][] = [
    ['ردیف', 'تاریخ', 'پرداخت‌کننده', 'دریافت‌کننده', 'مبلغ (تومان)', 'بابت', 'روش پرداخت', 'شماره پیگیری', 'توضیحات'],
  ];
  db.partnerTransfers.forEach((t, i) => {
    transferRows.push([
      i + 1,
      t.date,
      partnerMap.get(t.fromPartnerId) ?? t.fromPartnerId,
      partnerMap.get(t.toPartnerId) ?? t.toPartnerId,
      t.amount,
      TRANSFER_PURPOSE_LABELS[t.purpose],
      PAYMENT_METHOD_LABELS[t.paymentMethod],
      t.referenceNumber,
      t.notes,
    ]);
  });
  const wsTransfers = XLSX.utils.aoa_to_sheet(transferRows);
  applyRtlAndWidths(wsTransfers, [7, 13, 22, 22, 18, 20, 14, 16, 26]);
  for (let r = 1; r < transferRows.length; r += 1) {
    const ref = XLSX.utils.encode_cell({ r, c: 4 });
    if (wsTransfers[ref] && typeof wsTransfers[ref].v === 'number') wsTransfers[ref].z = '#,##0';
  }
  XLSX.utils.book_append_sheet(wb, wsTransfers, 'انتقال وجه شرکا');

  const dateStr = getTodayJalali().replace(/\//g, '-');
  const fileName = `${sanitizeFileName(db.project.name)}_گزارش_جامع_${dateStr}.xlsx`;
  XLSX.writeFile(wb, fileName);
}
