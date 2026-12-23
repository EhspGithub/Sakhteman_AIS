import { useMemo, useRef, useState } from 'react';
import {
  Download,
  History,
  Layers,
  MapPin,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  ExpenseCategory,
  LandInfo,
  LandShareTransfer,
  Partner,
  ProjectDatabase,
  ProjectInfo,
  SharePeriod,
} from '../types/models';
import {
  BASIS_POINTS_TOTAL,
  computeCurrentLandOwnership,
  sortSharePeriods,
  validateSharesSum,
} from '../engine/accounting';
import {
  formatBpAsInput,
  formatPercentFromBp,
  formatToman,
  formatTomanEditable,
  generateId,
  parsePercentToBp,
  parseTomanInput,
} from '../utils/format';
import {
  formatJalaliDisplay,
  getTodayJalali,
  normalizeJalaliDate,
  toPersianDigits,
} from '../utils/jalali';
import {
  downloadBackupFile,
  parseAndValidateBackupJson,
  type BackupValidationResult,
} from '../storage/backup';
import { getStorageRuntimeMode } from '../storage/storageAdapter';

interface SettingsViewProps {
  db: ProjectDatabase;
  onUpdateProject: (project: ProjectInfo) => void;
  onUpdateLand: (land: LandInfo) => void;
  onAddLandTransfer: (transfer: LandShareTransfer) => void;
  onDeleteLandTransfer: (id: string) => void;
  onAddPartner: (partner: Partner) => void;
  onUpdatePartner: (partner: Partner) => void;
  onAddSharePeriod: (period: SharePeriod) => void;
  onAddCategory: (category: ExpenseCategory) => void;
  onUpdateCategory: (category: ExpenseCategory) => void;
  onRestoreBackup: (newDb: ProjectDatabase, summary: string) => Promise<void>;
  onRestoreEmergency: () => Promise<boolean>;
  onResetBlankProject: () => void;
  onLoadSampleProject: () => void;
}

type SettingsTab = 'project_land' | 'partners_shares' | 'categories' | 'backup' | 'audit';

export function SettingsView({
  db,
  onUpdateProject,
  onUpdateLand,
  onAddLandTransfer,
  onDeleteLandTransfer,
  onAddPartner,
  onUpdatePartner,
  onAddSharePeriod,
  onAddCategory,
  onUpdateCategory,
  onRestoreBackup,
  onRestoreEmergency,
  onResetBlankProject,
  onLoadSampleProject,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('project_land');

  // --- Project Info State ---
  const [projName, setProjName] = useState(db.project.name);
  const [projAddress, setProjAddress] = useState(db.project.address);
  const [projStartDate, setProjStartDate] = useState(db.project.startDate);
  const [projCurrency, setProjCurrency] = useState(db.project.currency);
  const [projDesc, setProjDesc] = useState(db.project.description);
  const [projSavedMsg, setProjSavedMsg] = useState('');

  // --- Land Info State ---
  const [landValueText, setLandValueText] = useState(
    formatTomanEditable(db.land.totalAgreedValue)
  );
  const [landDealDate, setLandDealDate] = useState(db.land.dealDate);
  const [landOwnersNote, setLandOwnersNote] = useState(db.land.initialOwnersNote);
  const [landDesc, setLandDesc] = useState(db.land.description);
  const [landInitShares, setLandInitShares] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const p of db.partners) {
      map[p.id] = formatBpAsInput(db.land.initialOwnershipShares[p.id] ?? 0);
    }
    return map;
  });
  const [landExternalPaid, setLandExternalPaid] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const p of db.partners) {
      map[p.id] = formatTomanEditable(db.land.externalPayments[p.id] ?? 0);
    }
    return map;
  });
  const [landMsg, setLandMsg] = useState('');
  const [landError, setLandError] = useState('');

  // --- New Land Share Transfer State ---
  const [ltDate, setLtDate] = useState(getTodayJalali());
  const [ltSeller, setLtSeller] = useState(db.partners[0]?.id ?? '');
  const [ltBuyer, setLtBuyer] = useState(db.partners[1]?.id ?? db.partners[0]?.id ?? '');
  const [ltPercent, setLtPercent] = useState('50');
  const [ltAmountText, setLtAmountText] = useState('');
  const [ltNotes, setLtNotes] = useState('');
  const [ltError, setLtError] = useState('');
  const [confirmDeleteLtId, setConfirmDeleteLtId] = useState<string | null>(null);

  // --- Partner Add State ---
  const [newPartnerName, setNewPartnerName] = useState('');
  const [newPartnerPhone, setNewPartnerPhone] = useState('');
  const [newPartnerNotes, setNewPartnerNotes] = useState('');
  const [editingPartnerId, setEditingPartnerId] = useState<string | null>(null);
  const [editPartnerName, setEditPartnerName] = useState('');
  const [editPartnerPhone, setEditPartnerPhone] = useState('');
  const [editPartnerNotes, setEditPartnerNotes] = useState('');

  // --- New Dated Share Period State ---
  const sortedPeriods = useMemo(() => sortSharePeriods(db.sharePeriods), [db.sharePeriods]);
  const latestPeriod = sortedPeriods[sortedPeriods.length - 1];
  const [spDate, setSpDate] = useState(getTodayJalali());
  const [spNotes, setSpNotes] = useState('');
  const [spInputs, setSpInputs] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const p of db.partners) {
      map[p.id] = formatBpAsInput(latestPeriod?.shares[p.id] ?? 0);
    }
    return map;
  });
  const [spError, setSpError] = useState('');
  const [spSuccess, setSpSuccess] = useState('');

  // --- Category State ---
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState('');

  // --- Backup & Restore State ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingRestore, setPendingRestore] = useState<BackupValidationResult | null>(null);
  const [backupMessage, setBackupMessage] = useState('');
  const [confirmResetMode, setConfirmResetMode] = useState<'blank' | 'sample' | null>(null);
  const [confirmClearSampleTop, setConfirmClearSampleTop] = useState(false);

  const partnerMap = useMemo(() => new Map(db.partners.map((p) => [p.id, p.name])), [db.partners]);
  const currentLandOwnership = useMemo(
    () => computeCurrentLandOwnership(db.partners, db.land, db.landShareTransfers),
    [db.partners, db.land, db.landShareTransfers]
  );

  const handleSaveProject = (e: React.FormEvent) => {
    e.preventDefault();
    const normDate = normalizeJalaliDate(projStartDate) ?? db.project.startDate;
    onUpdateProject({
      ...db.project,
      name: projName.trim() || db.project.name,
      address: projAddress.trim(),
      startDate: normDate,
      currency: projCurrency.trim() || 'تومان',
      description: projDesc.trim(),
      updatedAt: new Date().toISOString(),
    });
    setProjStartDate(normDate);
    setProjSavedMsg('اطلاعات پروژه ذخیره شد.');
    setTimeout(() => setProjSavedMsg(''), 3000);
  };

  const handleSaveLand = (e: React.FormEvent) => {
    e.preventDefault();
    setLandError('');
    setLandMsg('');

    const normDate = normalizeJalaliDate(landDealDate);
    if (!normDate) {
      setLandError('تاریخ معامله زمین معتبر نیست (مثال: 1404/01/15).');
      return;
    }

    const sharesBp: Record<string, number> = {};
    const externalPaidMap: Record<string, number> = {};
    for (const p of db.partners) {
      sharesBp[p.id] = parsePercentToBp(landInitShares[p.id] ?? '0');
      externalPaidMap[p.id] = parseTomanInput(landExternalPaid[p.id] ?? '0');
    }

    const sumCheck = validateSharesSum(sharesBp);
    if (!sumCheck.valid) {
      setLandError(
        `مجموع درصد مالکیت اولیه زمین باید دقیقاً ۱۰۰٪ باشد (جمع فعلی: ${formatPercentFromBp(
          sumCheck.totalBp
        )}).`
      );
      return;
    }

    onUpdateLand({
      totalAgreedValue: parseTomanInput(landValueText),
      dealDate: normDate,
      initialOwnershipShares: sharesBp,
      externalPayments: externalPaidMap,
      initialOwnersNote: landOwnersNote.trim(),
      description: landDesc.trim(),
    });

    setLandDealDate(normDate);
    setLandMsg('اطلاعات زمین با موفقیت ذخیره و در محاسبات اعمال شد.');
    setTimeout(() => setLandMsg(''), 3500);
  };

  const handleAddLandShareTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setLtError('');
    const normDate = normalizeJalaliDate(ltDate);
    const bp = parsePercentToBp(ltPercent);
    const amount = parseTomanInput(ltAmountText);

    if (!normDate) {
      setLtError('تاریخ انتقال سهم معتبر نیست.');
      return;
    }
    if (!ltSeller || !ltBuyer || ltSeller === ltBuyer) {
      setLtError('شریک فروشنده و خریدار باید دو شریک متفاوت باشند.');
      return;
    }
    if (bp <= 0 || bp > BASIS_POINTS_TOTAL) {
      setLtError('درصد منتقل‌شده باید بین ۰٫۰۱ تا ۱۰۰ درصد باشد.');
      return;
    }
    if (amount <= 0) {
      setLtError('مبلغ توافق‌شده انتقال سهم باید بزرگ‌تر از صفر باشد.');
      return;
    }

    onAddLandTransfer({
      id: generateId('lt'),
      date: normDate,
      sellerPartnerId: ltSeller,
      buyerPartnerId: ltBuyer,
      shareBasisPoints: bp,
      agreedAmount: amount,
      notes: ltNotes.trim(),
      createdAt: new Date().toISOString(),
    });

    setLtAmountText('');
    setLtNotes('');
  };

  const handleAddNewPartner = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPartnerName.trim()) return;
    const id = generateId('partner');
    onAddPartner({
      id,
      name: newPartnerName.trim(),
      phone: newPartnerPhone.trim(),
      active: true,
      notes: newPartnerNotes.trim(),
      createdAt: new Date().toISOString(),
    });
    setSpInputs((prev) => ({ ...prev, [id]: '0' }));
    setLandInitShares((prev) => ({ ...prev, [id]: '0' }));
    setLandExternalPaid((prev) => ({ ...prev, [id]: '' }));
    setNewPartnerName('');
    setNewPartnerPhone('');
    setNewPartnerNotes('');
  };

  const handleSaveNewSharePeriod = (e: React.FormEvent) => {
    e.preventDefault();
    setSpError('');
    setSpSuccess('');

    const normDate = normalizeJalaliDate(spDate);
    if (!normDate) {
      setSpError('تاریخ مؤثر شمسی معتبر نیست (مثال: 1404/06/01).');
      return;
    }

    const shares: Record<string, number> = {};
    for (const p of db.partners) {
      shares[p.id] = parsePercentToBp(spInputs[p.id] ?? '0');
    }

    const check = validateSharesSum(shares);
    if (!check.valid) {
      setSpError(
        `مجموع درصد مشارکت باید دقیقاً ۱۰۰٪ باشد (جمع فعلی: ${formatPercentFromBp(check.totalBp)}).`
      );
      return;
    }

    onAddSharePeriod({
      id: generateId('sp'),
      effectiveDate: normDate,
      shares,
      notes: spNotes.trim() || `تغییر درصد مشارکت از تاریخ ${normDate}`,
      createdAt: new Date().toISOString(),
    });

    setSpNotes('');
    setSpSuccess(
      `بازه جدید از تاریخ ${formatJalaliDisplay(normDate)} ثبت شد؛ هزینه‌های پیش از این تاریخ بدون تغییر باقی می‌مانند.`
    );
    setTimeout(() => setSpSuccess(''), 4500);
  };

  const spCurrentSumBp = useMemo(() => {
    return db.partners.reduce((sum, p) => sum + parsePercentToBp(spInputs[p.id] ?? '0'), 0);
  }, [db.partners, spInputs]);

  const handleEqualizeShares = () => {
    const active = db.partners.filter((p) => p.active);
    if (active.length === 0) return;
    const base = Math.floor(BASIS_POINTS_TOTAL / active.length);
    const rem = BASIS_POINTS_TOTAL - base * active.length;
    const next: Record<string, string> = {};
    for (const p of db.partners) next[p.id] = '0';
    active.forEach((p, idx) => {
      next[p.id] = formatBpAsInput(base + (idx < rem ? 1 : 0));
    });
    setSpInputs(next);
  };

  const handleAddCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCategoryName.trim();
    if (!clean) return;
    const maxOrder = db.categories.reduce((m, c) => Math.max(m, c.order), 0);
    onAddCategory({
      id: generateId('cat'),
      name: clean,
      active: true,
      order: maxOrder + 1,
    });
    setNewCategoryName('');
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMessage('');
    try {
      const text = await file.text();
      const validation = parseAndValidateBackupJson(text);
      setPendingRestore(validation);
    } catch {
      setPendingRestore({
        valid: false,
        errors: ['خواندن فایل انتخاب‌شده ناموفق بود.'],
        warnings: [],
        data: null,
        meta: null,
      });
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore?.valid || !pendingRestore.data) return;
    await onRestoreBackup(
      pendingRestore.data,
      `بازیابی پشتیبان پروژه «${pendingRestore.meta?.projectName ?? ''}»`
    );
    setPendingRestore(null);
    setBackupMessage(
      'نسخه پشتیبان با موفقیت بازیابی شد. یک نسخه اضطراری از اطلاعات قبلی به‌صورت خودکار ذخیره گردید.'
    );
  };

  return (
    <div className="space-y-5">
      {/* Sub-Tabs & Quick Clear Sample Data Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg w-fit">
          {(
            [
              { id: 'project_land', label: 'پروژه و زمین', icon: MapPin },
              { id: 'partners_shares', label: 'شرکا و درصد مشارکت', icon: Users },
              { id: 'categories', label: 'دسته‌بندی هزینه‌ها', icon: Layers },
              { id: 'backup', label: 'پشتیبان‌گیری و بازیابی', icon: ShieldCheck },
              { id: 'audit', label: 'تاریخچه تغییرات', icon: History },
            ] as Array<{ id: SettingsTab; label: string; icon: typeof MapPin }>
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === id
                  ? 'bg-white text-[#0F2942] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-[#0F2942]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setConfirmClearSampleTop((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#DC2626] bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          پاک کردن دیتای نمونه
        </button>
      </div>

      {confirmClearSampleTop && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="text-[#991B1B] leading-relaxed">
            آیا مطمئن هستید که می‌خواهید دیتای نمونه پاک شود و یک پروژه خام بدون هزینه و انتقال وجه
            ایجاد گردد؟ پیش از پاک‌سازی، یک نسخه اضطراری خودکار از اطلاعات فعلی ذخیره می‌شود.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setConfirmClearSampleTop(false);
                onResetBlankProject();
              }}
              className="px-3.5 py-1.5 font-semibold text-white bg-[#DC2626] hover:bg-red-700 rounded-lg cursor-pointer"
            >
              بله، پاک کردن دیتای نمونه
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearSampleTop(false)}
              className="px-3 py-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              انصراف
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: PROJECT & LAND */}
      {activeTab === 'project_land' && (
        <div className="space-y-6">
          {/* Project Info */}
          <form
            onSubmit={handleSaveProject}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F2942]">مشخصات عمومی پروژه</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  نام و اطلاعات پروژه در سربرگ گزارش‌های PDF و فایل‌های Excel درج می‌شود.
                </p>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                ذخیره اطلاعات پروژه
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">نام پروژه</label>
                <input
                  type="text"
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">تاریخ شروع مشارکت (شمسی)</label>
                <input
                  type="text"
                  value={projStartDate}
                  onChange={(e) => setProjStartDate(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488] text-left tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">واحد پول</label>
                <input
                  type="text"
                  value={projCurrency}
                  onChange={(e) => setProjCurrency(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-600 mb-1">آدرس یا مشخصات محل پروژه</label>
                <input
                  type="text"
                  value={projAddress}
                  onChange={(e) => setProjAddress(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">توضیحات عمومی</label>
                <input
                  type="text"
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
                />
              </div>
            </div>
            {projSavedMsg && (
              <div className="text-xs text-[#16A34A] font-medium">{projSavedMsg}</div>
            )}
          </form>

          {/* Land Base Info */}
          <form
            onSubmit={handleSaveLand}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F2942]">
                  اطلاعات اولیه زمین و پرداخت‌های مستقیم به فروشنده اولیه
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  اگر یکی از شرکا ابتدا ۱۰۰٪ زمین را خریداری کرده و سپس سهمی به شریک جدید فروخته،
                  مالکیت اولیه او را ۱۰۰٪ ثبت کرده و انتقال سهم را در جدول پایین وارد کنید.
                </p>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                ذخیره اطلاعات زمین
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">ارزش کل توافق‌شده زمین (تومان)</label>
                <input
                  type="text"
                  value={landValueText}
                  onChange={(e) => {
                    const n = parseTomanInput(e.target.value);
                    setLandValueText(n ? formatTomanEditable(n) : '');
                  }}
                  dir="ltr"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488] text-left font-semibold tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">تاریخ معامله زمین (شمسی)</label>
                <input
                  type="text"
                  value={landDealDate}
                  onChange={(e) => setLandDealDate(e.target.value)}
                  dir="ltr"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488] text-left tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">شرح مالکین اولیه</label>
                <input
                  type="text"
                  value={landOwnersNote}
                  onChange={(e) => setLandOwnersNote(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
                />
              </div>
            </div>

            {/* Per-partner initial land ownership & external payment */}
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs tabular-nums">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3 text-right font-medium">نام شریک</th>
                    <th className="py-2 px-3 text-right font-medium">
                      درصد مالکیت اولیه (قبل از انتقال سهم)
                    </th>
                    <th className="py-2 px-3 text-right font-medium">
                      پرداخت مستقیم به فروشنده اولیه زمین (تومان)
                    </th>
                    <th className="py-2 px-3 text-right font-medium">
                      مالکیت فعلی زمین (پس از انتقال‌ها)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {db.partners.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 px-3 font-medium text-[#0F2942]">{p.name}</td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={landInitShares[p.id] ?? '0'}
                          onChange={(e) =>
                            setLandInitShares((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          dir="ltr"
                          className="w-28 px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488] text-left"
                        />
                        <span className="mr-1.5 text-slate-500">٪</span>
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={landExternalPaid[p.id] ?? ''}
                          onChange={(e) => {
                            const n = parseTomanInput(e.target.value);
                            setLandExternalPaid((prev) => ({
                              ...prev,
                              [p.id]: n ? formatTomanEditable(n) : '',
                            }));
                          }}
                          placeholder="0"
                          dir="ltr"
                          className="w-44 px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488] text-left font-medium"
                        />
                      </td>
                      <td className="py-2 px-3 font-semibold text-[#0D9488]">
                        {formatPercentFromBp(currentLandOwnership[p.id] ?? 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <label className="block text-xs text-slate-600 mb-1">توضیحات تکمیلی معامله زمین</label>
              <input
                type="text"
                value={landDesc}
                onChange={(e) => setLandDesc(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
              />
            </div>

            {landError && <div className="text-xs text-[#DC2626] font-medium">{landError}</div>}
            {landMsg && <div className="text-xs text-[#16A34A] font-medium">{landMsg}</div>}
          </form>

          {/* Inter-Partner Land Share Transfer Transactions */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#0F2942]">
                معاملات انتقال سهم زمین بین شرکا (جدا از هزینه‌های ساخت)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                وقتی شریک جدید درصدی از زمین را از شریک اولیه خریداری می‌کند، تعهد خرید در اینجا ثبت
                می‌شود و پرداخت‌های اقساطی یا نقدی آن از بخش «انتقال وجه بین شرکا (بابت سهم زمین)»
                تسویه می‌گردد.
              </p>
            </div>

            <form
              onSubmit={handleAddLandShareTransfer}
              className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-7 gap-2.5 bg-[#F8FAFC] p-3.5 rounded-lg border border-slate-200 text-xs"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">تاریخ توافق</label>
                <input
                  type="text"
                  value={ltDate}
                  onChange={(e) => setLtDate(e.target.value)}
                  dir="ltr"
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-left tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">فروشنده سهم (شریک)</label>
                <select
                  value={ltSeller}
                  onChange={(e) => setLtSeller(e.target.value)}
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded"
                >
                  {db.partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">خریدار سهم (شریک)</label>
                <select
                  value={ltBuyer}
                  onChange={(e) => setLtBuyer(e.target.value)}
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded"
                >
                  {db.partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">درصد منتقل‌شده</label>
                <input
                  type="text"
                  value={ltPercent}
                  onChange={(e) => setLtPercent(e.target.value)}
                  dir="ltr"
                  placeholder="50"
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-left tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">مبلغ توافق (تومان)</label>
                <input
                  type="text"
                  value={ltAmountText}
                  onChange={(e) => {
                    const n = parseTomanInput(e.target.value);
                    setLtAmountText(n ? formatTomanEditable(n) : '');
                  }}
                  dir="ltr"
                  placeholder="5,000,000,000"
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-left font-medium tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">توضیحات</label>
                <input
                  type="text"
                  value={ltNotes}
                  onChange={(e) => setLtNotes(e.target.value)}
                  placeholder="مبایعه‌نامه سهم"
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full py-1.5 px-3 font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded cursor-pointer"
                >
                  ثبت انتقال سهم
                </button>
              </div>
              {ltError && (
                <div className="col-span-full text-xs text-[#DC2626] font-medium">{ltError}</div>
              )}
            </form>

            {db.landShareTransfers.length === 0 ? (
              <div className="text-xs text-slate-500 py-3 text-center">
                هنوز معامله انتقال سهم زمینی بین شرکا ثبت نشده است.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2 text-right font-medium">تاریخ</th>
                      <th className="py-2 px-2 text-right font-medium">فروشنده سهم</th>
                      <th className="py-2 px-2 text-right font-medium">خریدار سهم</th>
                      <th className="py-2 px-2 text-right font-medium">درصد منتقل‌شده</th>
                      <th className="py-2 px-2 text-right font-medium">مبلغ توافق‌شده (تومان)</th>
                      <th className="py-2 px-2 text-right font-medium">توضیحات</th>
                      <th className="py-2 px-2 text-left font-medium">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {db.landShareTransfers.map((lt) => (
                      <tr key={lt.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-2">{formatJalaliDisplay(lt.date)}</td>
                        <td className="py-2 px-2 font-medium">
                          {partnerMap.get(lt.sellerPartnerId) ?? lt.sellerPartnerId}
                        </td>
                        <td className="py-2 px-2 font-medium">
                          {partnerMap.get(lt.buyerPartnerId) ?? lt.buyerPartnerId}
                        </td>
                        <td className="py-2 px-2 font-semibold text-[#0D9488]">
                          {formatPercentFromBp(lt.shareBasisPoints)}
                        </td>
                        <td className="py-2 px-2 font-bold text-[#0F2942]">
                          {formatToman(lt.agreedAmount)}
                        </td>
                        <td className="py-2 px-2 text-slate-600">{lt.notes || '—'}</td>
                        <td className="py-2 px-2 text-left">
                          {confirmDeleteLtId === lt.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteLandTransfer(lt.id);
                                  setConfirmDeleteLtId(null);
                                }}
                                className="px-2 py-0.5 text-[11px] font-semibold text-white bg-[#DC2626] rounded cursor-pointer"
                              >
                                تأیید
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteLtId(null)}
                                className="px-1.5 py-0.5 text-[11px] text-slate-600 cursor-pointer"
                              >
                                لغو
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLtId(lt.id)}
                              className="p-1 text-slate-400 hover:text-[#DC2626] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: PARTNERS & DATED SHARE PERIODS */}
      {activeTab === 'partners_shares' && (
        <div className="space-y-6">
          {/* Manage Partners */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#0F2942]">مدیریت شرکا</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                غیرفعال کردن شریک هیچ سابقه مالی قبلی را حذف نمی‌کند؛ پس از افزودن شریک جدید، درصد
                مشارکت او را در بخش «بازه‌های تاریخ‌دار درصد مشارکت» تنظیم کنید.
              </p>
            </div>

            <form
              onSubmit={handleAddNewPartner}
              className="grid grid-cols-1 md:grid-cols-4 gap-2.5 bg-[#F8FAFC] p-3.5 rounded-lg border border-slate-200 text-xs"
            >
              <input
                type="text"
                value={newPartnerName}
                onChange={(e) => setNewPartnerName(e.target.value)}
                placeholder="نام و نام خانوادگی شریک جدید"
                className="px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
              />
              <input
                type="text"
                value={newPartnerPhone}
                onChange={(e) => setNewPartnerPhone(e.target.value)}
                placeholder="شماره تماس (اختیاری)"
                dir="ltr"
                className="px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488] text-left tabular-nums"
              />
              <input
                type="text"
                value={newPartnerNotes}
                onChange={(e) => setNewPartnerNotes(e.target.value)}
                placeholder="توضیحات"
                className="px-3 py-2 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                افزودن شریک
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 text-right font-medium">نام شریک</th>
                    <th className="py-2 px-2 text-right font-medium">شماره تماس</th>
                    <th className="py-2 px-2 text-right font-medium">سهم ساخت فعلی</th>
                    <th className="py-2 px-2 text-right font-medium">توضیحات</th>
                    <th className="py-2 px-2 text-right font-medium">وضعیت</th>
                    <th className="py-2 px-2 text-left font-medium">اقدامات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {db.partners.map((p) => {
                    const isEditing = editingPartnerId === p.id;
                    return (
                      <tr key={p.id}>
                        <td className="py-2.5 px-2 font-semibold text-[#0F2942]">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editPartnerName}
                              onChange={(e) => setEditPartnerName(e.target.value)}
                              className="px-2 py-1 border border-slate-300 rounded w-full"
                            />
                          ) : (
                            p.name
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-slate-600" dir="ltr">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editPartnerPhone}
                              onChange={(e) => setEditPartnerPhone(e.target.value)}
                              className="px-2 py-1 border border-slate-300 rounded w-36 text-left"
                            />
                          ) : (
                            toPersianDigits(p.phone || '—')
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-[#0D9488]">
                          {formatPercentFromBp(latestPeriod?.shares[p.id] ?? 0)}
                        </td>
                        <td className="py-2.5 px-2 text-slate-600">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editPartnerNotes}
                              onChange={(e) => setEditPartnerNotes(e.target.value)}
                              className="px-2 py-1 border border-slate-300 rounded w-full"
                            />
                          ) : (
                            p.notes || '—'
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-medium">
                          {p.active ? (
                            <span className="text-[#16A34A]">فعال</span>
                          ) : (
                            <span className="text-slate-400">غیرفعال</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-left">
                          <div className="inline-flex items-center gap-2">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editPartnerName.trim()) {
                                      onUpdatePartner({
                                        ...p,
                                        name: editPartnerName.trim(),
                                        phone: editPartnerPhone.trim(),
                                        notes: editPartnerNotes.trim(),
                                      });
                                    }
                                    setEditingPartnerId(null);
                                  }}
                                  className="text-[#0D9488] font-semibold cursor-pointer"
                                >
                                  ذخیره
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPartnerId(null)}
                                  className="text-slate-500 cursor-pointer"
                                >
                                  انصراف
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPartnerId(p.id);
                                    setEditPartnerName(p.name);
                                    setEditPartnerPhone(p.phone);
                                    setEditPartnerNotes(p.notes);
                                  }}
                                  className="text-[#0F2942] hover:text-[#0D9488] cursor-pointer"
                                >
                                  ویرایش
                                </button>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onUpdatePartner({ ...p, active: !p.active })}
                                  className="text-slate-600 hover:text-[#DC2626] cursor-pointer"
                                >
                                  {p.active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Dated Share Periods */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F2942]">
                  بازه‌های تاریخ‌دار درصد مشارکت (محافظت از سوابق گذشته)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  هر تغییر درصد مشارکت با «تاریخ مؤثر» ثبت می‌شود؛ هزینه‌های قبل از آن تاریخ با درصد
                  قدیم و هزینه‌های از آن تاریخ به بعد با درصد جدید تقسیم می‌شوند.
                </p>
              </div>
              <button
                type="button"
                onClick={handleEqualizeShares}
                className="px-3 py-1.5 text-xs font-medium text-[#0F2942] bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                تقسیم مساوی بین شرکای فعال
              </button>
            </div>

            <form
              onSubmit={handleSaveNewSharePeriod}
              className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">تاریخ مؤثر تغییر (شمسی)</label>
                  <input
                    type="text"
                    value={spDate}
                    onChange={(e) => setSpDate(e.target.value)}
                    dir="ltr"
                    placeholder="1404/06/01"
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded text-left tabular-nums"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-slate-600 mb-1">شرح توافق / دلیل تغییر</label>
                  <input
                    type="text"
                    value={spNotes}
                    onChange={(e) => setSpNotes(e.target.value)}
                    placeholder="مثلاً افزایش سهم شریک اول به ۶۰ درصد از ابتدای مرحله سفت‌کاری"
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                {db.partners.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white border border-slate-200 rounded-md p-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium text-[#0F2942] truncate">{p.name}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <input
                        type="text"
                        value={spInputs[p.id] ?? '0'}
                        onChange={(e) =>
                          setSpInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        dir="ltr"
                        className="w-16 px-2 py-1 border border-slate-300 rounded text-left tabular-nums font-semibold"
                      />
                      <span className="text-slate-500">٪</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <div className="tabular-nums">
                  مجموع درصدها:{' '}
                  <strong
                    className={
                      spCurrentSumBp === BASIS_POINTS_TOTAL ? 'text-[#16A34A]' : 'text-[#DC2626]'
                    }
                  >
                    {formatPercentFromBp(spCurrentSumBp)}
                  </strong>{' '}
                  <span className="text-slate-500">(باید دقیقاً ۱۰۰٪ باشد)</span>
                </div>
                <button
                  type="submit"
                  disabled={spCurrentSumBp !== BASIS_POINTS_TOTAL}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] disabled:bg-slate-300 rounded-lg cursor-pointer"
                >
                  ثبت بازه درصد مشارکت جدید
                </button>
              </div>
              {spError && <div className="text-xs text-[#DC2626] font-medium">{spError}</div>}
              {spSuccess && <div className="text-xs text-[#16A34A] font-medium">{spSuccess}</div>}
            </form>

            {/* Share Periods History Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 text-right font-medium">تاریخ مؤثر</th>
                    {db.partners.map((p) => (
                      <th key={p.id} className="py-2 px-2 text-right font-medium">
                        {p.name}
                      </th>
                    ))}
                    <th className="py-2 px-2 text-right font-medium">توضیحات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedPeriods.map((sp) => (
                    <tr key={sp.id}>
                      <td className="py-2.5 px-2 font-semibold text-[#0F2942]">
                        {formatJalaliDisplay(sp.effectiveDate)}
                      </td>
                      {db.partners.map((p) => (
                        <td key={p.id} className="py-2.5 px-2">
                          {formatPercentFromBp(sp.shares[p.id] ?? 0)}
                        </td>
                      ))}
                      <td className="py-2.5 px-2 text-slate-600">{sp.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: EXPENSE CATEGORIES */}
      {activeTab === 'categories' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-bold text-[#0F2942]">مدیریت دسته‌بندی هزینه‌ها</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              دسته‌های فعال به‌صورت کشویی (Dropdown) در جدول هزینه‌ها نمایش داده می‌شوند. غیرفعال
              کردن یک دسته هیچ سابقه قبلی را حذف نمی‌کند.
            </p>
          </div>

          <form onSubmit={handleAddCategorySubmit} className="flex flex-wrap gap-2.5 text-xs">
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="نام دسته هزینه جدید (مثلاً آسانسور، نمای ساختمان، کابینت...)"
              className="flex-1 min-w-[240px] px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن دسته
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2 text-right font-medium w-12">ردیف</th>
                  <th className="py-2 px-2 text-right font-medium">عنوان دسته</th>
                  <th className="py-2 px-2 text-right font-medium">تعداد هزینه‌های ثبت‌شده</th>
                  <th className="py-2 px-2 text-right font-medium">وضعیت</th>
                  <th className="py-2 px-2 text-left font-medium">اقدامات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {[...db.categories]
                  .sort((a, b) => a.order - b.order)
                  .map((cat, idx) => {
                    const usageCount = db.expenses.filter((e) => e.categoryId === cat.id).length;
                    const isEditing = editingCatId === cat.id;
                    return (
                      <tr key={cat.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-2 text-slate-400">{toPersianDigits(idx + 1)}</td>
                        <td className="py-2.5 px-2 font-medium text-[#0F2942]">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editingCatName}
                              onChange={(e) => setEditingCatName(e.target.value)}
                              className="px-2 py-1 border border-slate-300 rounded w-64"
                            />
                          ) : (
                            cat.name
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-slate-600">
                          {toPersianDigits(usageCount)} ردیف
                        </td>
                        <td className="py-2.5 px-2 font-medium">
                          {cat.active ? (
                            <span className="text-[#16A34A]">فعال</span>
                          ) : (
                            <span className="text-slate-400">غیرفعال</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-left">
                          <div className="inline-flex items-center gap-2">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingCatName.trim()) {
                                      onUpdateCategory({ ...cat, name: editingCatName.trim() });
                                    }
                                    setEditingCatId(null);
                                  }}
                                  className="text-[#0D9488] font-semibold cursor-pointer"
                                >
                                  ذخیره
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCatId(null)}
                                  className="text-slate-500 cursor-pointer"
                                >
                                  انصراف
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCatId(cat.id);
                                    setEditingCatName(cat.name);
                                  }}
                                  className="text-[#0F2942] hover:text-[#0D9488] cursor-pointer"
                                >
                                  تغییر نام
                                </button>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onUpdateCategory({ ...cat, active: !cat.active })}
                                  className="text-slate-600 hover:text-[#DC2626] cursor-pointer"
                                >
                                  {cat.active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: BACKUP, RESTORE & PROJECT RESET */}
      {activeTab === 'backup' && (
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#0F2942]">
                پشتیبان‌گیری و بازیابی استاندارد (قابل انتقال بین نسخه ویندوز و نسخه HTML)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                موتور ذخیره‌سازی فعلی:{' '}
                <strong className="text-[#0F2942]">
                  {getStorageRuntimeMode() === 'electron-sqlite'
                    ? 'دیتابیس محلی SQLite (نسخه دسکتاپ)'
                    : 'حافظه محلی آفلاین IndexedDB (مرورگر / نسخه تک‌فایلی)'}
                </strong>
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                <h3 className="text-sm font-bold text-[#0F2942]">۱. تهیه نسخه پشتیبان کامل</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  تمام اطلاعات پروژه شامل زمین، شرکا، بازه‌های درصد، هزینه‌ها، انتقال وجه و سابقه
                  تغییرات با کد صحت (Checksum) در یک فایل JSON استاندارد ذخیره می‌شود.
                </p>
                <button
                  type="button"
                  onClick={() => downloadBackupFile(db)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded-lg cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  دانلود فایل پشتیبان (JSON)
                </button>
              </div>

              <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                <h3 className="text-sm font-bold text-[#0F2942]">۲. بازیابی امن نسخه پشتیبان</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  فایل ابتدا اعتبارسنجی شده و خلاصه آن نمایش داده می‌شود. پیش از جایگزینی، یک نسخه
                  اضطراری خودکار از اطلاعات فعلی شما نگهداری می‌گردد.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleBackupFileSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-lg cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    انتخاب فایل پشتیبان برای بررسی
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await onRestoreEmergency();
                      setBackupMessage(
                        ok
                          ? 'اطلاعات قبلی از اسنپ‌شات اضطراری با موفقیت بازگردانده شد.'
                          : 'اسنپ‌شات اضطراری قبلی یافت نشد.'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-600 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    بازگشت به اسنپ‌شات اضطراری
                  </button>
                </div>
              </div>
            </div>

            {/* Safe Restore Preview Panel */}
            {pendingRestore && (
              <div className="border border-slate-300 bg-[#F8FAFC] rounded-xl p-4 space-y-3">
                <div className="text-sm font-bold text-[#0F2942]">پیش‌نمایش و اعتبارسنجی فایل پشتیبان</div>
                {!pendingRestore.valid ? (
                  <div className="space-y-1 text-xs text-[#DC2626]">
                    {pendingRestore.errors.map((err, i) => (
                      <div key={i}>• {err}</div>
                    ))}
                  </div>
                ) : (
                  <>
                    {pendingRestore.warnings.length > 0 && (
                      <div className="text-xs text-[#D97706] space-y-1">
                        {pendingRestore.warnings.map((w, i) => (
                          <div key={i}>هشدار: {w}</div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                      <div className="bg-white border border-slate-200 rounded p-2.5">
                        <div className="text-slate-500">نام پروژه در فایل</div>
                        <div className="font-bold text-[#0F2942] mt-0.5">
                          {pendingRestore.meta?.projectName}
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded p-2.5">
                        <div className="text-slate-500">تاریخ پشتیبان</div>
                        <div className="font-semibold mt-0.5">
                          {formatJalaliDisplay(pendingRestore.meta?.exportedJalaliDate ?? '')}
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded p-2.5">
                        <div className="text-slate-500">شرکا و هزینه‌ها</div>
                        <div className="font-semibold mt-0.5">
                          {toPersianDigits(pendingRestore.meta?.partnersCount ?? 0)} شریک ·{' '}
                          {toPersianDigits(pendingRestore.meta?.expensesCount ?? 0)} هزینه
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded p-2.5">
                        <div className="text-slate-500">مجموع هزینه‌های ساخت</div>
                        <div className="font-semibold mt-0.5">
                          {formatToman(pendingRestore.meta?.totalConstructionExpenses ?? 0, {
                            withUnit: true,
                          })}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setPendingRestore(null)}
                        className="px-3.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        انصراف
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmRestore}
                        className="px-4 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-red-700 rounded-lg cursor-pointer"
                      >
                        تأیید و جایگزینی اطلاعات پروژه فعلی
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {backupMessage && (
              <div className="text-xs font-medium text-[#16A34A]">{backupMessage}</div>
            )}
          </section>

          {/* Clean Start / Sample Data Controls */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-[#0F2942]">مدیریت پروژه فعال (شروع جدید)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                پیشنهاد می‌شود پیش از شروع پروژه خام جدید، از اطلاعات فعلی پشتیبان JSON دریافت کنید.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {confirmResetMode ? (
                <div className="flex items-center gap-2 bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg text-xs">
                  <span className="text-[#DC2626] font-medium">
                    {confirmResetMode === 'blank'
                      ? 'آیا از پاک کردن دیتای نمونه و شروع پروژه خام مطمئن هستید؟'
                      : 'اطلاعات فعلی با پروژه نمونه جایگزین شود؟'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmResetMode === 'blank') onResetBlankProject();
                      else onLoadSampleProject();
                      setConfirmResetMode(null);
                    }}
                    className="px-2.5 py-1 font-semibold text-white bg-[#DC2626] rounded cursor-pointer"
                  >
                    بله، انجام شود
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetMode(null)}
                    className="px-2 py-1 text-slate-600 cursor-pointer"
                  >
                    انصراف
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setConfirmResetMode('blank')}
                    className="px-3.5 py-2 text-xs font-medium text-[#DC2626] border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer"
                  >
                    پاک کردن دیتای نمونه (شروع پروژه خام)
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetMode('sample')}
                    className="px-3.5 py-2 text-xs font-medium text-[#0F2942] border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    بارگذاری پروژه نمونه
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 5: AUDIT LOG */}
      {activeTab === 'audit' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#0F2942]">
                سابقه تغییرات و عملیات مالی (Audit Log)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                تمام عملیات ثبت، ویرایش، حذف و بازیابی به‌صورت خودکار با تاریخ و زمان ثبت می‌شوند.
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {toPersianDigits(db.auditLogs.length)} رکورد ثبت‌شده
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2 text-right font-medium w-28">تاریخ شمسی</th>
                  <th className="py-2 px-2 text-right font-medium w-24">ساعت</th>
                  <th className="py-2 px-2 text-right font-medium w-28">نوع عملیات</th>
                  <th className="py-2 px-2 text-right font-medium">شرح تغییرات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...db.auditLogs].reverse().map((log) => {
                  const timeStr = new Date(log.timestamp).toLocaleTimeString('fa-IR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const actionLabel =
                    log.action === 'create'
                      ? 'ثبت جدید'
                      : log.action === 'update'
                        ? 'ویرایش'
                        : log.action === 'delete'
                          ? 'حذف'
                          : 'بازیابی';
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-2 text-slate-600">
                        {formatJalaliDisplay(log.jalaliDate)}
                      </td>
                      <td className="py-2 px-2 text-slate-500">{timeStr}</td>
                      <td
                        className={`py-2 px-2 font-medium ${
                          log.action === 'delete'
                            ? 'text-[#DC2626]'
                            : log.action === 'create'
                              ? 'text-[#16A34A]'
                              : 'text-[#0F2942]'
                        }`}
                      >
                        {actionLabel}
                      </td>
                      <td className="py-2 px-2 text-[#0F172A]">{log.summary}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
