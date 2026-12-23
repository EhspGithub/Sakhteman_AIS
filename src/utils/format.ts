import { toEnglishDigits, toPersianDigits } from './jalali';
import type { PaymentMethod, PaymentStatus, SettlementTag, TransferPurpose } from '../types/models';

/**
 * Parses a user-entered currency string (Persian/Arabic/English digits, commas, spaces)
 * into a safe non-negative integer Toman amount.
 */
export function parseTomanInput(raw: string | number): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.max(0, Math.round(raw));
  }
  const ascii = toEnglishDigits(String(raw ?? ''))
    .replace(/[,٬،\s_تومانریال]/g, '')
    .trim();
  if (!ascii) return 0;
  const numeric = Number(ascii.replace(/[^\d]/g, ''));
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.trunc(numeric));
}

/**
 * Formats an integer Toman amount with thousand separators and Persian numerals.
 */
export function formatToman(amount: number, options?: { showSign?: boolean; withUnit?: boolean }): string {
  const safe = Number.isFinite(amount) ? Math.trunc(amount) : 0;
  const abs = Math.abs(safe);
  const formatted = toPersianDigits(abs.toLocaleString('en-US'));
  let sign = '';
  if (safe < 0) {
    sign = '−';
  } else if (safe > 0 && options?.showSign) {
    sign = '+';
  }
  const unit = options?.withUnit ? ' تومان' : '';
  return `${sign}${formatted}${unit}`;
}

/**
 * Formats an integer Toman amount for input boxes (ASCII digits with commas for fast editing).
 */
export function formatTomanEditable(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;
  if (safe === 0) return '';
  return safe.toLocaleString('en-US');
}

/**
 * Formats basis points (0..10000) as a clean Persian percentage string.
 * Example: 5000 -> "۵۰٪", 3333 -> "۳۳٫۳۳٪"
 */
export function formatPercentFromBp(bp: number): string {
  const safe = Math.trunc(bp);
  const whole = Math.trunc(safe / 100);
  const frac = Math.abs(safe % 100);
  if (frac === 0) {
    return `${toPersianDigits(whole)}٪`;
  }
  const fracStr = String(frac).padStart(2, '0').replace(/0+$/, '');
  return `${toPersianDigits(whole)}٫${toPersianDigits(fracStr)}٪`;
}

/**
 * Parses a percentage string (e.g. "50", "33.33", "۳۳٫۵") to integer basis points (0..10000).
 */
export function parsePercentToBp(raw: string | number): number {
  const ascii = toEnglishDigits(String(raw ?? ''))
    .replace(/[٫،]/g, '.')
    .replace(/[%٪\s]/g, '')
    .trim();
  if (!ascii) return 0;
  const num = Number(ascii);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(10000, Math.round(num * 100));
}

export function formatBpAsInput(bp: number): string {
  const safe = Math.trunc(bp);
  const whole = Math.trunc(safe / 100);
  const frac = Math.abs(safe % 100);
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0+$/, '')}`;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدی',
  card: 'کارت‌خوان',
  transfer: 'انتقال بانکی',
  check: 'چک',
  other: 'سایر',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paid: 'پرداخت‌شده',
  unpaid: 'پرداخت‌نشده',
};

export const SETTLEMENT_TAG_LABELS: Record<SettlementTag, string> = {
  settled: 'تسویه‌شده',
  unsettled: 'تسویه‌نشده',
};

export const TRANSFER_PURPOSE_LABELS: Record<TransferPurpose, string> = {
  land: 'بابت سهم زمین',
  construction: 'بابت هزینه‌های ساخت',
  general: 'تسویه کلی پروژه',
};

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
