import type {
  Expense,
  PaymentMethod,
  PaymentStatus,
  ProjectDatabase,
} from '../types/models';
import { generateId, parseTomanInput } from './format';
import { getTodayJalali, normalizeJalaliDate, toPersianDigits } from './jalali';

export interface ExcelImportRowError {
  lineNumber: number;
  message: string;
}

export interface ExcelImportPreview {
  validExpenses: Expense[];
  errors: ExcelImportRowError[];
  duplicateLineNumbers: number[];
  skippedHeader: boolean;
}

function isHeaderRow(cols: string[]): boolean {
  const joined = cols.slice(0, 4).join(' ');
  return (
    cols[0].includes('تاریخ') ||
    cols[0].includes('عنوان') ||
    cols[1]?.includes('عنوان') ||
    (joined.includes('مبلغ') && (joined.includes('دسته') || joined.includes('عنوان')))
  );
}

function parsePaymentMethod(raw: string): PaymentMethod {
  const clean = raw.trim();
  if (!clean) return 'transfer';
  if (clean.includes('نقد')) return 'cash';
  if (clean.includes('کارت')) return 'card';
  if (clean.includes('چک')) return 'check';
  if (clean.includes('انتقال') || clean.includes('بانک') || clean.includes('حواله') || clean.includes('شبا') || clean.includes('پایا') || clean.includes('ساتنا')) {
    return 'transfer';
  }
  if (clean.includes('سایر')) return 'other';
  return 'transfer';
}

function parsePaymentStatus(raw: string): PaymentStatus {
  const clean = raw.trim();
  if (!clean) return 'paid';
  if (clean.includes('نشده') || clean.includes('بدهکار') || clean.includes('معوق') || clean.includes('باز')) {
    return 'unpaid';
  }
  return 'paid';
}

function cleanOptionalText(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '-' || trimmed === '—' || trimmed === '–') return '';
  return trimmed;
}

function expenseFingerprint(exp: Pick<Expense, 'date' | 'title' | 'amount' | 'payerPartnerId'>): string {
  return `${exp.date}|${exp.title.trim().toLowerCase()}|${exp.amount}|${exp.payerPartnerId}`;
}

/**
 * Parses tab-separated Excel rows matching the 9-column format:
 * 1. تاریخ شمسی
 * 2. عنوان آیتم
 * 3. دسته هزینه
 * 4. مبلغ
 * 5. پرداخت‌کننده
 * 6. پرداخت به
 * 7. روش پرداخت (پیش‌فرض: انتقال بانکی)
 * 8. وضعیت پرداخت (پیش‌فرض: پرداخت شده)
 * 9. توضیحات
 *
 * Also supports compact 2+ column format starting with [عنوان آیتم, مبلغ, ...].
 */
export function parseExcelExpensesTsv(
  rawText: string,
  db: ProjectDatabase,
  todayOverride?: string
): ExcelImportPreview {
  const rawLines = rawText.split(/\r?\n/);
  const activeCategories = db.categories.filter((c) => c.active).sort((a, b) => a.order - b.order);
  const activePartners = db.partners.filter((p) => p.active);

  const defaultCatId = activeCategories[0]?.id ?? db.categories[0]?.id ?? '';
  const defaultPartnerId = activePartners[0]?.id ?? db.partners[0]?.id ?? '';
  const today = todayOverride ?? getTodayJalali();
  const nowIso = new Date().toISOString();

  const existingKeys = new Set(db.expenses.map((e) => expenseFingerprint(e)));
  const batchKeys = new Set<string>();

  const validExpenses: Expense[] = [];
  const errors: ExcelImportRowError[] = [];
  const duplicateLineNumbers: number[] = [];
  let skippedHeader = false;

  rawLines.forEach((rawLine, idx) => {
    const lineNumber = idx + 1;
    if (!rawLine.trim()) return;

    const cols = rawLine.split('\t').map((c) => c.trim());
    if (cols.length < 2) {
      errors.push({
        lineNumber,
        message: `ردیف ${toPersianDigits(lineNumber)}: حداقل دو ستون (عنوان آیتم و مبلغ) با جداکننده Tab لازم است.`,
      });
      return;
    }

    if (idx === 0 && isHeaderRow(cols)) {
      skippedHeader = true;
      return;
    }
    if (isHeaderRow(cols) && validExpenses.length === 0 && errors.length === 0) {
      skippedHeader = true;
      return;
    }

    let dateStr = today;
    let title = '';
    let catText = '';
    let amount = 0;
    let payerText = '';
    let payee = '';
    let methodText = '';
    let statusText = '';
    let notes = '';

    const firstColNormalizedDate = normalizeJalaliDate(cols[0]);
    const firstColLooksLikeDateAttempt = /^\s*[0-9۰-۹]{2,4}[/\-.][0-9۰-۹]{1,2}[/\-.][0-9۰-۹]{1,2}\s*$/.test(
      cols[0]
    );

    if (firstColNormalizedDate) {
      // Standard 9-column format:
      // [تاریخ شمسی, عنوان آیتم, دسته هزینه, مبلغ, پرداخت‌کننده, پرداخت به, روش پرداخت, وضعیت پرداخت, توضیحات]
      dateStr = firstColNormalizedDate;
      title = cleanOptionalText(cols[1]);
      catText = cleanOptionalText(cols[2]);
      amount = parseTomanInput(cols[3] ?? '');
      payerText = cleanOptionalText(cols[4]);
      payee = cleanOptionalText(cols[5]);
      methodText = cleanOptionalText(cols[6]);
      statusText = cleanOptionalText(cols[7]);
      notes = cleanOptionalText(cols[8]);
    } else if (firstColLooksLikeDateAttempt) {
      errors.push({
        lineNumber,
        message: `ردیف ${toPersianDigits(lineNumber)}: تاریخ شمسی «${cols[0]}» معتبر نیست (قالب صحیح: 1404/03/20).`,
      });
      return;
    } else if (!cols[0] && cols.length >= 4 && parseTomanInput(cols[3] ?? '') > 0) {
      // Standard 9-column format with empty date cell -> fallback to today
      dateStr = today;
      title = cleanOptionalText(cols[1]);
      catText = cleanOptionalText(cols[2]);
      amount = parseTomanInput(cols[3] ?? '');
      payerText = cleanOptionalText(cols[4]);
      payee = cleanOptionalText(cols[5]);
      methodText = cleanOptionalText(cols[6]);
      statusText = cleanOptionalText(cols[7]);
      notes = cleanOptionalText(cols[8]);
    } else {
      // Compact format starting with [عنوان آیتم, مبلغ, دسته?, پرداخت‌کننده?, پرداخت به?, روش پرداخت?, وضعیت پرداخت?, توضیحات?]
      dateStr = today;
      title = cleanOptionalText(cols[0]);
      amount = parseTomanInput(cols[1] ?? '');
      catText = cleanOptionalText(cols[2]);
      payerText = cleanOptionalText(cols[3]);
      payee = cleanOptionalText(cols[4]);
      methodText = cleanOptionalText(cols[5]);
      statusText = cleanOptionalText(cols[6]);
      notes = cleanOptionalText(cols[7]);
    }

    if (!title) {
      errors.push({
        lineNumber,
        message: `ردیف ${toPersianDigits(lineNumber)}: عنوان آیتم خالی است.`,
      });
      return;
    }

    if (amount <= 0) {
      errors.push({
        lineNumber,
        message: `ردیف ${toPersianDigits(lineNumber)} («${title}»): مبلغ معتبر بزرگ‌تر از صفر وارد نشده است.`,
      });
      return;
    }

    const matchedCategory =
      db.categories.find((c) => c.name === catText) ??
      db.categories.find((c) => catText && c.name.includes(catText));
    const matchedPartner =
      db.partners.find((p) => p.name === payerText) ??
      db.partners.find((p) => payerText && p.name.includes(payerText));

    const paymentMethod = parsePaymentMethod(methodText);
    const paymentStatus = parsePaymentStatus(statusText);

    const candidate: Expense = {
      id: generateId('exp'),
      date: dateStr,
      title,
      categoryId: matchedCategory?.id ?? defaultCatId,
      amount,
      payerPartnerId: matchedPartner?.id ?? defaultPartnerId,
      payee,
      paymentMethod,
      checkNumber: '',
      checkDueDate: '',
      paymentStatus,
      settlementTag: 'unsettled',
      notes,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const fp = expenseFingerprint(candidate);
    if (existingKeys.has(fp) || batchKeys.has(fp)) {
      duplicateLineNumbers.push(lineNumber);
    }
    batchKeys.add(fp);

    validExpenses.push(candidate);
  });

  return {
    validExpenses,
    errors,
    duplicateLineNumbers,
    skippedHeader,
  };
}
