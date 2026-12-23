/**
 * Pure TypeScript Jalali (Solar Hijri / Shamsi) calendar utilities.
 * Zero external dependencies, 100% offline deterministic math.
 * Based on the standard Borkowski / Jalaali astronomical integer algorithm.
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toEnglishDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - div(a, b) * b;
}

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = JALALI_BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = JALALI_BREAKS[0];
  let jm = 0;
  let jump = 0;

  for (let i = 1; i < bl; i += 1) {
    jm = JALALI_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) {
      break;
    }
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) {
    leap = 4;
  }

  return { leap, gy, march };
}

export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): { gy: number; gm: number; gd: number } {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): { jy: number; jm: number; jd: number } {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  if (k >= 0) {
    if (k <= 185) {
      const jm = 1 + div(k, 31);
      const jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) {
      k += 1;
    }
  }
  const jm = 7 + div(k, 30);
  const jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function gregorianToJalali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } {
  return d2j(g2d(gy, gm, gd));
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  return d2g(j2d(jy, jm, jd));
}

export function formatJalaliParts(jy: number, jm: number, jd: number): string {
  const y = String(jy).padStart(4, '0');
  const m = String(jm).padStart(2, '0');
  const d = String(jd).padStart(2, '0');
  return `${y}/${m}/${d}`;
}

export function getTodayJalali(): string {
  const now = new Date();
  const { jy, jm, jd } = gregorianToJalali(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return formatJalaliParts(jy, jm, jd);
}

export function dateToJalali(date: Date): string {
  const { jy, jm, jd } = gregorianToJalali(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return formatJalaliParts(jy, jm, jd);
}

/**
 * Normalizes a user-entered Jalali date string (supports -, /, Persian/Arabic digits, single-digit month/day).
 * Returns YYYY/MM/DD in ASCII digits if valid, or null if invalid.
 */
export function normalizeJalaliDate(raw: string): string | null {
  if (!raw || !raw.trim()) return null;
  const clean = toEnglishDigits(raw.trim()).replace(/[-.\s]+/g, '/');
  const match = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (!match) return null;
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  const jd = Number(match[3]);
  if (jy < 1300 || jy > 1500) return null;
  if (jm < 1 || jm > 12) return null;
  const maxDays = jalaliMonthLength(jy, jm);
  if (jd < 1 || jd > maxDays) return null;
  return formatJalaliParts(jy, jm, jd);
}

export function isValidJalaliDate(raw: string): boolean {
  return normalizeJalaliDate(raw) !== null;
}

/**
 * Compares two normalized Jalali dates (YYYY/MM/DD).
 * Returns negative if a < b, 0 if equal, positive if a > b.
 */
export function compareJalaliDates(a: string, b: string): number {
  const na = normalizeJalaliDate(a) ?? a;
  const nb = normalizeJalaliDate(b) ?? b;
  return na.localeCompare(nb);
}

/**
 * Returns (target - base) in days using JDN integer arithmetic.
 */
export function diffJalaliDays(baseDate: string, targetDate: string): number | null {
  const nb = normalizeJalaliDate(baseDate);
  const nt = normalizeJalaliDate(targetDate);
  if (!nb || !nt) return null;
  const [by, bm, bd] = nb.split('/').map(Number);
  const [ty, tm, td] = nt.split('/').map(Number);
  return j2d(ty, tm, td) - j2d(by, bm, bd);
}

export function addDaysToJalali(baseDate: string, days: number): string {
  const nb = normalizeJalaliDate(baseDate) ?? getTodayJalali();
  const [by, bm, bd] = nb.split('/').map(Number);
  const { jy, jm, jd } = d2j(j2d(by, bm, bd) + days);
  return formatJalaliParts(jy, jm, jd);
}

export function formatJalaliDisplay(date: string): string {
  if (!date) return '—';
  const norm = normalizeJalaliDate(date);
  return toPersianDigits(norm ?? date);
}

export const JALALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];
