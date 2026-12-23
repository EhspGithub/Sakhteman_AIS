import type { BackupFileEnvelope, ProjectDatabase } from '../types/models';
import { CURRENT_SCHEMA_VERSION, validateSharesSum } from '../engine/accounting';
import { getTodayJalali, isValidJalaliDate } from '../utils/jalali';

/**
 * Deterministic 32-bit FNV-1a hex checksum for offline backup integrity verification.
 */
export function computeDataChecksum(data: ProjectDatabase): string {
  const str = JSON.stringify(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createBackupEnvelope(db: ProjectDatabase): BackupFileEnvelope {
  const cloned = JSON.parse(JSON.stringify(db)) as ProjectDatabase;
  return {
    app: 'hesab-sakhteman',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    exportedJalaliDate: getTodayJalali(),
    checksum: computeDataChecksum(cloned),
    data: cloned,
  };
}

export interface BackupValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  data: ProjectDatabase | null;
  meta: {
    exportedJalaliDate: string;
    projectName: string;
    partnersCount: number;
    expensesCount: number;
    transfersCount: number;
    totalConstructionExpenses: number;
  } | null;
}

export function parseAndValidateBackupJson(jsonText: string): BackupValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      valid: false,
      errors: ['فایل انتخاب‌شده ساختار معتبر JSON ندارد.'],
      warnings: [],
      data: null,
      meta: null,
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      errors: ['ساختار فایل پشتیبان نامعتبر است.'],
      warnings: [],
      data: null,
      meta: null,
    };
  }

  const envelope = parsed as Partial<BackupFileEnvelope>;
  let candidate: ProjectDatabase | null = null;
  let exportedJalaliDate = 'نامشخص';

  if (envelope.app === 'hesab-sakhteman' && envelope.data) {
    candidate = envelope.data;
    exportedJalaliDate = envelope.exportedJalaliDate ?? 'نامشخص';
    if (envelope.checksum) {
      const actualChecksum = computeDataChecksum(envelope.data);
      if (actualChecksum !== envelope.checksum) {
        warnings.push('کد صحت فایل پشتیبان (Checksum) مطابقت ندارد؛ ممکن است فایل دستی ویرایش شده باشد.');
      }
    }
  } else if ('project' in envelope && 'partners' in envelope) {
    candidate = parsed as ProjectDatabase;
    warnings.push('فایل پشتیبان بدون سربرگ استاندارد است و به صورت مستقیم بررسی شد.');
  } else {
    return {
      valid: false,
      errors: ['این فایل مربوط به اپلیکیشن «حساب ساختمان» نیست.'],
      warnings: [],
      data: null,
      meta: null,
    };
  }

  if (!candidate.project || typeof candidate.project.name !== 'string') {
    errors.push('اطلاعات پروژه در فایل پشتیبان یافت نشد.');
  }

  if (!Array.isArray(candidate.partners) || candidate.partners.length === 0) {
    errors.push('فهرست شرکا در فایل پشتیبان نامعتبر یا خالی است.');
  }

  if (!Array.isArray(candidate.sharePeriods) || candidate.sharePeriods.length === 0) {
    errors.push('بازه‌های درصد مشارکت در فایل پشتیبان یافت نشد.');
  } else {
    for (const sp of candidate.sharePeriods) {
      const check = validateSharesSum(sp.shares ?? {});
      if (!check.valid) {
        errors.push(`مجموع درصد مشارکت در بازه ${sp.effectiveDate} برابر ۱۰۰ درصد نیست.`);
      }
    }
  }

  if (!Array.isArray(candidate.categories)) {
    errors.push('فهرست دسته‌بندی هزینه‌ها نامعتبر است.');
  }

  if (!Array.isArray(candidate.expenses)) {
    errors.push('فهرست هزینه‌ها نامعتبر است.');
  } else {
    for (let i = 0; i < candidate.expenses.length; i += 1) {
      const exp = candidate.expenses[i];
      if (!Number.isInteger(exp.amount) || exp.amount < 0) {
        errors.push(`مبلغ هزینه ردیف ${i + 1} عدد صحیح معتبر نیست.`);
        break;
      }
      if (!isValidJalaliDate(exp.date)) {
        warnings.push(`تاریخ هزینه ردیف ${i + 1} (${exp.date}) استاندارد نیست.`);
      }
    }
  }

  if (!Array.isArray(candidate.partnerTransfers)) {
    errors.push('فهرست انتقال وجه شرکا نامعتبر است.');
  }

  if (!candidate.land || typeof candidate.land.totalAgreedValue !== 'number') {
    errors.push('اطلاعات زمین در فایل پشتیبان ناقص است.');
  }

  if (!Array.isArray(candidate.landShareTransfers)) {
    candidate.landShareTransfers = [];
  }

  if (!Array.isArray(candidate.auditLogs)) {
    candidate.auditLogs = [];
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      warnings,
      data: null,
      meta: null,
    };
  }

  const totalConstructionExpenses = candidate.expenses.reduce(
    (sum, e) => sum + (Number.isInteger(e.amount) ? e.amount : 0),
    0
  );

  return {
    valid: true,
    errors: [],
    warnings,
    data: candidate,
    meta: {
      exportedJalaliDate,
      projectName: candidate.project.name,
      partnersCount: candidate.partners.length,
      expensesCount: candidate.expenses.length,
      transfersCount: candidate.partnerTransfers.length,
      totalConstructionExpenses,
    },
  };
}

export function downloadBackupFile(db: ProjectDatabase): void {
  const envelope = createBackupEnvelope(db);
  const blob = new Blob([JSON.stringify(envelope, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = (db.project.name || 'hesab-sakhteman')
    .replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '_')
    .slice(0, 40);
  const datePart = envelope.exportedJalaliDate.replace(/\//g, '-');
  const fileName = `Backup_${safeName}_${datePart}.json`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
