import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Expense,
  PaymentMethod,
  PaymentStatus,
  ProjectDatabase,
} from '../types/models';
import { validateExpense } from '../engine/accounting';
import {
  formatToman,
  formatTomanEditable,
  generateId,
  parseTomanInput,
  PAYMENT_METHOD_LABELS,
} from '../utils/format';
import {
  compareJalaliDates,
  getTodayJalali,
  normalizeJalaliDate,
  toPersianDigits,
} from '../utils/jalali';
import { exportExpensesToExcel } from '../utils/excelExport';
import { parseExcelExpensesTsv } from '../utils/excelImport';

interface ExpensesGridViewProps {
  db: ProjectDatabase;
  onAddExpense: (expense: Expense) => void;
  onAddExpensesBatch: (expenses: Expense[]) => void;
  onUpdateExpense: (expense: Expense) => void;
  onDeleteExpense: (id: string) => void;
}

type SortField = 'date' | 'amount' | 'category' | 'payer';
type SortDir = 'asc' | 'desc';

interface DraftExpenseRow {
  date: string;
  title: string;
  categoryId: string;
  amountText: string;
  payerPartnerId: string;
  payee: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  notes: string;
}

export function ExpensesGridView({
  db,
  onAddExpense,
  onAddExpensesBatch,
  onUpdateExpense,
  onDeleteExpense,
}: ExpensesGridViewProps) {
  const activeCategories = useMemo(
    () => db.categories.filter((c) => c.active).sort((a, b) => a.order - b.order),
    [db.categories]
  );
  const activePartners = useMemo(() => db.partners.filter((p) => p.active), [db.partners]);
  const categoryNameMap = useMemo(
    () => new Map(db.categories.map((c) => [c.id, c.name])),
    [db.categories]
  );
  const partnerNameMap = useMemo(
    () => new Map(db.partners.map((p) => [p.id, p.name])),
    [db.partners]
  );

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterPayer, setFilterPayer] = useState('');
  const [filterPaymentStatus, setFilterPaymentStatus] = useState<'' | PaymentStatus>('');
  const [filterFromDate, setFilterFromDate] = useState('');
  const [filterToDate, setFilterToDate] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // Inline delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Excel multi-row paste inline panel (no modal popup)
  const [showPasteBar, setShowPasteBar] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFeedback, setPasteFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Quick-add inline bottom row state (default: transfer + paid)
  const createEmptyDraft = (): DraftExpenseRow => ({
    date: getTodayJalali(),
    title: '',
    categoryId: activeCategories[0]?.id ?? db.categories[0]?.id ?? '',
    amountText: '',
    payerPartnerId: activePartners[0]?.id ?? db.partners[0]?.id ?? '',
    payee: '',
    paymentMethod: 'transfer',
    paymentStatus: 'paid',
    notes: '',
  });

  const [draft, setDraft] = useState<DraftExpenseRow>(createEmptyDraft);
  const [draftError, setDraftError] = useState('');
  const quickTitleRef = useRef<HTMLInputElement | null>(null);

  // Live preview of pasted Excel TSV lines
  const pastePreview = useMemo(() => {
    if (!pasteText.trim()) return null;
    return parseExcelExpensesTsv(pasteText, db);
  }, [pasteText, db]);

  // Filtered and sorted rows
  const visibleExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const normFrom = filterFromDate.trim() ? normalizeJalaliDate(filterFromDate) : null;
    const normTo = filterToDate.trim() ? normalizeJalaliDate(filterToDate) : null;

    const list = db.expenses.filter((exp) => {
      if (filterCategory && exp.categoryId !== filterCategory) return false;
      if (filterPayer && exp.payerPartnerId !== filterPayer) return false;
      if (filterPaymentStatus && exp.paymentStatus !== filterPaymentStatus) return false;
      if (normFrom && compareJalaliDates(exp.date, normFrom) < 0) return false;
      if (normTo && compareJalaliDates(exp.date, normTo) > 0) return false;
      if (q) {
        const hay = [
          exp.title,
          exp.payee,
          exp.notes,
          exp.checkNumber,
          exp.date,
          categoryNameMap.get(exp.categoryId) ?? '',
          partnerNameMap.get(exp.payerPartnerId) ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'date') {
        cmp = compareJalaliDates(a.date, b.date);
      } else if (sortField === 'amount') {
        cmp = a.amount - b.amount;
      } else if (sortField === 'category') {
        cmp = (categoryNameMap.get(a.categoryId) ?? '').localeCompare(
          categoryNameMap.get(b.categoryId) ?? '',
          'fa'
        );
      } else if (sortField === 'payer') {
        cmp = (partnerNameMap.get(a.payerPartnerId) ?? '').localeCompare(
          partnerNameMap.get(b.payerPartnerId) ?? '',
          'fa'
        );
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [
    db.expenses,
    searchQuery,
    filterCategory,
    filterPayer,
    filterPaymentStatus,
    filterFromDate,
    filterToDate,
    sortField,
    sortDir,
    categoryNameMap,
    partnerNameMap,
  ]);

  const totals = useMemo(() => {
    let paid = 0;
    let unpaid = 0;
    for (const e of visibleExpenses) {
      if (e.paymentStatus === 'paid') paid += e.amount;
      else unpaid += e.amount;
    }
    return { paid, unpaid, all: paid + unpaid };
  }, [visibleExpenses]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#0D9488]" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#0D9488]" />
    );
  };

  // Inline cell update with automatic persistence (preserves hidden/legacy fields)
  const handleCellPatch = (expense: Expense, patch: Partial<Expense>) => {
    const next: Expense = {
      ...expense,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    onUpdateExpense(next);
  };

  // Commit the inline quick-add row
  const handleCommitDraft = () => {
    setDraftError('');
    const normDate = normalizeJalaliDate(draft.date);
    const amount = parseTomanInput(draft.amountText);

    const candidate: Expense = {
      id: generateId('exp'),
      date: normDate ?? draft.date,
      title: draft.title.trim(),
      categoryId: draft.categoryId || activeCategories[0]?.id || '',
      amount,
      payerPartnerId: draft.payerPartnerId || activePartners[0]?.id || '',
      payee: draft.payee.trim(),
      paymentMethod: draft.paymentMethod,
      checkNumber: '',
      checkDueDate: '',
      paymentStatus: draft.paymentStatus,
      settlementTag: 'unsettled',
      notes: draft.notes.trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const errors = validateExpense(candidate);
    if (errors.length > 0) {
      setDraftError(errors[0]);
      return;
    }

    onAddExpense(candidate);
    setDraft((prev) => ({
      ...createEmptyDraft(),
      date: candidate.date,
      categoryId: prev.categoryId,
      payerPartnerId: prev.payerPartnerId,
    }));
    setTimeout(() => quickTitleRef.current?.focus(), 20);
  };

  const handleDraftKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCommitDraft();
    }
  };

  // Import validated Excel TSV rows safely without affecting existing records
  const handleConfirmExcelImport = () => {
    if (!pasteText.trim()) {
      setPasteFeedback({ type: 'error', text: 'لطفاً ابتدا ردیف‌های اکسل را در کادر بالا بچسبانید.' });
      return;
    }

    const parsed = parseExcelExpensesTsv(pasteText, db);
    if (parsed.validExpenses.length === 0) {
      setPasteFeedback({
        type: 'error',
        text:
          parsed.errors[0]?.message ??
          'هیچ ردیف معتبری با عنوان و مبلغ صحیح یافت نشد. لطفاً قالب ستون‌ها را بررسی کنید.',
      });
      return;
    }

    onAddExpensesBatch(parsed.validExpenses);
    setPasteText('');
    setPasteFeedback({
      type: 'success',
      text: `${toPersianDigits(parsed.validExpenses.length)} ردیف هزینه با موفقیت به جدول اضافه شد${
        parsed.errors.length > 0
          ? ` (${toPersianDigits(parsed.errors.length)} ردیف دارای خطا ثبت نشد)`
          : ''
      }.`,
    });
  };

  const hasActiveFilters = Boolean(
    searchQuery || filterCategory || filterPayer || filterPaymentStatus || filterFromDate || filterToDate
  );

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Fast Actions + Search + Filters */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                quickTitleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                quickTitleRef.current?.focus();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              ردیف هزینه جدید
            </button>

            <button
              type="button"
              onClick={() => {
                setShowPasteBar((v) => !v);
                setPasteFeedback(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                showPasteBar
                  ? 'bg-teal-50 text-[#0F766E] border-teal-300'
                  : 'bg-white text-[#0F2942] border-slate-300 hover:bg-slate-50'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              ورود چندردیفی از Excel
            </button>

            <button
              type="button"
              onClick={() => exportExpensesToExcel(visibleExpenses, db)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#0D9488]" />
              خروجی Excel جدول
            </button>
          </div>

          <div className="text-xs text-slate-500">
            ویرایش مستقیم درون سلول‌ها · ذخیره خودکار آنی · بدون پاپ‌آپ
          </div>
        </div>

        {/* Inline Excel Multi-Row Paste Drawer (Not a modal) */}
        {showPasteBar && (
          <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-[#0F2942]">
                ورود چندردیفی از Excel (جداشده با Tab)
              </div>
              <button
                type="button"
                onClick={() => setShowPasteBar(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              ترتیب ستون‌های استاندارد (۹ ستون):{' '}
              <strong className="text-[#0F2942]">
                تاریخ شمسی، عنوان آیتم، دسته هزینه، مبلغ، پرداخت‌کننده، پرداخت به، روش پرداخت،
                وضعیت پرداخت، توضیحات
              </strong>{' '}
              (یا حالت سریع ۲ ستونه: عنوان آیتم و مبلغ). پیش‌فرض روش پرداخت «انتقال بانکی» و وضعیت
              پرداخت «پرداخت‌شده» است.
            </p>
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value);
                if (pasteFeedback) setPasteFeedback(null);
              }}
              placeholder={
                '1404/03/20\tخرید سیمان پاکتی\tسیمان و گچ\t45000000\tمهندس محمدی\tمصالح فروشی امید\tانتقال بانکی\tپرداخت‌شده\tتحویل پای کار'
              }
              className="w-full p-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488] tabular-nums"
            />

            {/* Live Pre-Import Validation Summary */}
            {pastePreview && (
              <div className="space-y-2 text-[11px] tabular-nums">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1 text-[#0F766E] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    ردیف معتبر آماده ثبت: {toPersianDigits(pastePreview.validExpenses.length)}
                  </span>
                  {pastePreview.skippedHeader && (
                    <span className="text-slate-500">ردیف سربرگ به‌صورت خودکار نادیده گرفته شد.</span>
                  )}
                  {pastePreview.errors.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[#DC2626] font-medium">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      ردیف دارای خطا: {toPersianDigits(pastePreview.errors.length)}
                    </span>
                  )}
                </div>

                {pastePreview.duplicateLineNumbers.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-md px-2.5 py-1.5">
                    هشدار احتمال تکرار: ردیف‌های{' '}
                    <strong>
                      {pastePreview.duplicateLineNumbers.map((n) => toPersianDigits(n)).join('، ')}
                    </strong>{' '}
                    مشابه هزینه‌های موجود یا تکراری در همین متن هستند. در صورت تأیید، داده‌های قبلی
                    تغییر نمی‌کنند و این ردیف‌ها به‌عنوان رکورد جدید اضافه می‌شوند.
                  </div>
                )}

                {pastePreview.errors.length > 0 && (
                  <div className="bg-red-50 border border-red-200 text-[#991B1B] rounded-md px-2.5 py-2 space-y-1 max-h-28 overflow-y-auto">
                    {pastePreview.errors.slice(0, 6).map((err) => (
                      <div key={err.lineNumber}>• {err.message}</div>
                    ))}
                    {pastePreview.errors.length > 6 && (
                      <div className="text-red-700 font-medium">
                        و {toPersianDigits(pastePreview.errors.length - 6)} خطای دیگر...
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {pasteFeedback && (
                  <span
                    className={`text-xs font-medium ${
                      pasteFeedback.type === 'success' ? 'text-[#0F766E]' : 'text-[#DC2626]'
                    }`}
                  >
                    {pasteFeedback.text}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleConfirmExcelImport}
                disabled={Boolean(pastePreview && pastePreview.validExpenses.length === 0)}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] disabled:bg-slate-300 rounded-md cursor-pointer"
              >
                افزودن ردیف‌های اکسل به جدول
              </button>
            </div>
          </div>
        )}

        {/* Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-1 border-t border-slate-100">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جست‌وجو در عنوان، پرداخت به، دسته، توضیحات..."
              className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0D9488]"
            />
          </div>

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0D9488]"
          >
            <option value="">همه دسته‌های هزینه</option>
            {db.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {!c.active ? ' (غیرفعال)' : ''}
              </option>
            ))}
          </select>

          <select
            value={filterPayer}
            onChange={(e) => setFilterPayer(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0D9488]"
          >
            <option value="">همه پرداخت‌کنندگان</option>
            {db.partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={filterPaymentStatus}
            onChange={(e) => setFilterPaymentStatus(e.target.value as '' | PaymentStatus)}
            className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0D9488]"
          >
            <option value="">همه وضعیت‌های پرداخت</option>
            <option value="paid">پرداخت‌شده</option>
            <option value="unpaid">پرداخت‌نشده</option>
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={filterFromDate}
              onChange={(e) => setFilterFromDate(e.target.value)}
              placeholder="از تاریخ"
              dir="ltr"
              className="w-1/2 px-2 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0D9488] tabular-nums text-left"
            />
            <input
              type="text"
              value={filterToDate}
              onChange={(e) => setFilterToDate(e.target.value)}
              placeholder="تا تاریخ"
              dir="ltr"
              className="w-1/2 px-2 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#0D9488] tabular-nums text-left"
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterCategory('');
                  setFilterPayer('');
                  setFilterPaymentStatus('');
                  setFilterFromDate('');
                  setFilterToDate('');
                }}
                title="پاک کردن فیلترها"
                className="p-1.5 text-slate-500 hover:text-[#DC2626] shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Editable Excel-Style Spreadsheet Table (9 Optimized Columns, No Desktop Horizontal Scroll) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto ledger-scroll">
          <table className="w-full min-w-[880px] border-collapse text-xs">
            <thead>
              <tr className="bg-[#F1F5F9] border-b border-slate-200 text-[#0F2942] font-semibold">
                <th className="py-2.5 px-1.5 text-center w-9 border-l border-slate-200/80">ردیف</th>
                <th className="py-2.5 px-1.5 text-right w-[88px] border-l border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => toggleSort('date')}
                    className="inline-flex items-center gap-1 hover:text-[#0D9488] cursor-pointer"
                  >
                    تاریخ
                    {renderSortIcon('date')}
                  </button>
                </th>
                <th className="py-2.5 px-1.5 text-right min-w-[145px] border-l border-slate-200/80">
                  عنوان آیتم
                </th>
                <th className="py-2.5 px-1.5 text-right w-[114px] border-l border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => toggleSort('category')}
                    className="inline-flex items-center gap-1 hover:text-[#0D9488] cursor-pointer whitespace-nowrap"
                  >
                    دسته هزینه
                    {renderSortIcon('category')}
                  </button>
                </th>
                <th className="py-2.5 px-1.5 text-right w-[112px] border-l border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => toggleSort('amount')}
                    className="inline-flex items-center gap-1 hover:text-[#0D9488] cursor-pointer whitespace-nowrap"
                  >
                    مبلغ
                    {renderSortIcon('amount')}
                  </button>
                </th>
                <th className="py-2.5 px-1.5 text-right w-[116px] border-l border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => toggleSort('payer')}
                    className="inline-flex items-center gap-1 hover:text-[#0D9488] cursor-pointer whitespace-nowrap"
                  >
                    پرداخت‌کننده
                    {renderSortIcon('payer')}
                  </button>
                </th>
                <th className="py-2.5 px-1.5 text-right w-[110px] border-l border-slate-200/80 whitespace-nowrap">
                  پرداخت به
                </th>
                <th className="py-2.5 px-1.5 text-right w-[98px] border-l border-slate-200/80 whitespace-nowrap">
                  روش پرداخت
                </th>
                <th className="py-2.5 px-1.5 text-right w-[94px] border-l border-slate-200/80 whitespace-nowrap">
                  وضعیت پرداخت
                </th>
                <th className="py-2.5 px-1.5 text-right min-w-[115px] border-l border-slate-200/80">
                  توضیحات
                </th>
                <th className="py-2.5 px-1.5 text-center w-12">حذف</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200/70 tabular-nums">
              {visibleExpenses.map((exp, index) => (
                <EditableExpenseRow
                  key={exp.id}
                  index={index}
                  expense={exp}
                  db={db}
                  activeCategories={activeCategories}
                  confirmDelete={confirmDeleteId === exp.id}
                  onRequestDelete={() => setConfirmDeleteId(exp.id)}
                  onCancelDelete={() => setConfirmDeleteId(null)}
                  onConfirmDelete={() => {
                    onDeleteExpense(exp.id);
                    setConfirmDeleteId(null);
                  }}
                  onPatch={(patch) => handleCellPatch(exp, patch)}
                />
              ))}

              {/* Always-Ready Inline Quick-Add Bottom Row (Zero Popups!) */}
              <tr className="bg-teal-50/40 border-t-2 border-teal-200">
                <td className="py-2 px-1.5 text-center text-[#0F766E] font-bold border-l border-slate-200/80">
                  +
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <input
                    type="text"
                    value={draft.date}
                    onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                    onKeyDown={handleDraftKeyDown}
                    placeholder="1404/03/20"
                    dir="ltr"
                    className="w-full min-w-0 px-1.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488] text-left tabular-nums"
                  />
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <input
                    ref={quickTitleRef}
                    type="text"
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    onKeyDown={handleDraftKeyDown}
                    placeholder="عنوان هزینه جدید..."
                    className="w-full min-w-0 px-1.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  />
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <select
                    value={draft.categoryId}
                    onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
                    className="w-full min-w-0 px-1 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  >
                    {activeCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <input
                    type="text"
                    value={draft.amountText}
                    onChange={(e) => {
                      const num = parseTomanInput(e.target.value);
                      setDraft({ ...draft, amountText: num ? formatTomanEditable(num) : '' });
                    }}
                    onKeyDown={handleDraftKeyDown}
                    placeholder="مبلغ (تومان)"
                    dir="ltr"
                    className="w-full min-w-0 px-1.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488] text-left font-semibold tabular-nums"
                  />
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <select
                    value={draft.payerPartnerId}
                    onChange={(e) => setDraft({ ...draft, payerPartnerId: e.target.value })}
                    className="w-full min-w-0 px-1 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  >
                    {activePartners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <input
                    type="text"
                    value={draft.payee}
                    onChange={(e) => setDraft({ ...draft, payee: e.target.value })}
                    onKeyDown={handleDraftKeyDown}
                    placeholder="پرداخت به..."
                    className="w-full min-w-0 px-1.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  />
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <select
                    value={draft.paymentMethod}
                    onChange={(e) =>
                      setDraft({ ...draft, paymentMethod: e.target.value as PaymentMethod })
                    }
                    className="w-full min-w-0 px-1 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  >
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <select
                    value={draft.paymentStatus}
                    onChange={(e) =>
                      setDraft({ ...draft, paymentStatus: e.target.value as PaymentStatus })
                    }
                    className="w-full min-w-0 px-1 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  >
                    <option value="paid">پرداخت‌شده</option>
                    <option value="unpaid">پرداخت‌نشده</option>
                  </select>
                </td>
                <td className="p-1 border-l border-slate-200/80">
                  <input
                    type="text"
                    value={draft.notes}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    onKeyDown={handleDraftKeyDown}
                    placeholder="توضیحات..."
                    className="w-full min-w-0 px-1.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-[#0D9488]"
                  />
                </td>
                <td className="p-1 text-center">
                  <button
                    type="button"
                    onClick={handleCommitDraft}
                    className="w-full py-1.5 px-1.5 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded transition-colors cursor-pointer"
                  >
                    ثبت
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Inline Validation Error Banner for Draft Row */}
        {draftError && (
          <div className="px-4 py-2 bg-red-50 border-t border-red-200 text-xs text-[#DC2626] font-medium">
            {draftError}
          </div>
        )}

        {/* Sticky Live Summary Footer */}
        <div className="px-4 py-3 bg-[#F8FAFC] border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs tabular-nums">
          <div className="text-slate-600">
            نمایش <strong className="text-[#0F2942]">{toPersianDigits(visibleExpenses.length)}</strong>{' '}
            ردیف از {toPersianDigits(db.expenses.length)} هزینه ثبت‌شده
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-slate-600">
              پرداخت‌شده:{' '}
              <strong className="text-[#16A34A]">{formatToman(totals.paid, { withUnit: true })}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              |
            </span>
            <span className="text-slate-600">
              پرداخت‌نشده:{' '}
              <strong className="text-[#DC2626]">
                {formatToman(totals.unpaid, { withUnit: true })}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              |
            </span>
            <span className="text-[#0F2942] font-bold text-sm">
              جمع کل جدول: {formatToman(totals.all, { withUnit: true })}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

interface EditableExpenseRowProps {
  index: number;
  expense: Expense;
  db: ProjectDatabase;
  activeCategories: ProjectDatabase['categories'];
  confirmDelete: boolean;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onPatch: (patch: Partial<Expense>) => void;
}

function EditableExpenseRow({
  index,
  expense,
  db,
  activeCategories,
  confirmDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onPatch,
}: EditableExpenseRowProps) {
  const [dateDraft, setDateDraft] = useState(expense.date);
  const [titleDraft, setTitleDraft] = useState(expense.title);
  const [amountDraft, setAmountDraft] = useState(formatTomanEditable(expense.amount));
  const [payeeDraft, setPayeeDraft] = useState(expense.payee);
  const [notesDraft, setNotesDraft] = useState(expense.notes);

  const dateInvalid = !normalizeJalaliDate(dateDraft);

  // Keep inactive category/partner accessible if used in this historical row
  const categoryOptions = useMemo(() => {
    const exists = activeCategories.some((c) => c.id === expense.categoryId);
    if (exists) return activeCategories;
    const current = db.categories.find((c) => c.id === expense.categoryId);
    return current ? [current, ...activeCategories] : activeCategories;
  }, [activeCategories, db.categories, expense.categoryId]);

  const partnerOptions = useMemo(() => {
    const active = db.partners.filter((p) => p.active);
    const exists = active.some((p) => p.id === expense.payerPartnerId);
    if (exists) return active;
    const current = db.partners.find((p) => p.id === expense.payerPartnerId);
    return current ? [current, ...active] : active;
  }, [db.partners, expense.payerPartnerId]);

  return (
    <tr className="hover:bg-slate-50/80 transition-colors">
      <td className="py-1.5 px-1.5 text-center text-slate-400 border-l border-slate-200/70">
        {toPersianDigits(index + 1)}
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <input
          type="text"
          value={dateDraft}
          onChange={(e) => setDateDraft(e.target.value)}
          onBlur={() => {
            const norm = normalizeJalaliDate(dateDraft);
            if (norm) {
              setDateDraft(norm);
              if (norm !== expense.date) onPatch({ date: norm });
            } else {
              setDateDraft(expense.date);
            }
          }}
          dir="ltr"
          className={`w-full min-w-0 px-1 py-1 text-xs bg-transparent hover:bg-white focus:bg-white border rounded focus:outline-none text-left tabular-nums ${
            dateInvalid
              ? 'border-red-400 bg-red-50'
              : 'border-transparent focus:border-[#0D9488]'
          }`}
        />
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <input
          type="text"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => {
            const clean = titleDraft.trim();
            if (clean && clean !== expense.title) {
              onPatch({ title: clean });
            } else if (!clean) {
              setTitleDraft(expense.title);
            }
          }}
          className="w-full min-w-0 px-1.5 py-1 text-xs font-medium text-[#0F172A] bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none"
        />
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <select
          value={expense.categoryId}
          onChange={(e) => onPatch({ categoryId: e.target.value })}
          className="w-full min-w-0 px-1 py-1 text-xs bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none"
        >
          {categoryOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {!c.active ? ' (غیرفعال)' : ''}
            </option>
          ))}
        </select>
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <input
          type="text"
          value={amountDraft}
          onChange={(e) => {
            const num = parseTomanInput(e.target.value);
            setAmountDraft(num ? formatTomanEditable(num) : '');
          }}
          onBlur={() => {
            const num = parseTomanInput(amountDraft);
            if (num > 0) {
              setAmountDraft(formatTomanEditable(num));
              if (num !== expense.amount) onPatch({ amount: num });
            } else {
              setAmountDraft(formatTomanEditable(expense.amount));
            }
          }}
          dir="ltr"
          className="w-full min-w-0 px-1 py-1 text-xs font-semibold text-[#0F2942] bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none text-left tabular-nums"
        />
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <select
          value={expense.payerPartnerId}
          onChange={(e) => onPatch({ payerPartnerId: e.target.value })}
          className="w-full min-w-0 px-1 py-1 text-xs bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none"
        >
          {partnerOptions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <input
          type="text"
          value={payeeDraft}
          onChange={(e) => setPayeeDraft(e.target.value)}
          onBlur={() => {
            if (payeeDraft.trim() !== expense.payee) onPatch({ payee: payeeDraft.trim() });
          }}
          placeholder="—"
          className="w-full min-w-0 px-1.5 py-1 text-xs text-slate-700 bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none"
        />
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <select
          value={expense.paymentMethod}
          onChange={(e) => onPatch({ paymentMethod: e.target.value as PaymentMethod })}
          className="w-full min-w-0 px-1 py-1 text-xs bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none"
        >
          {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <select
          value={expense.paymentStatus}
          onChange={(e) => onPatch({ paymentStatus: e.target.value as PaymentStatus })}
          className={`w-full min-w-0 px-1 py-1 text-xs font-medium bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none ${
            expense.paymentStatus === 'paid' ? 'text-[#16A34A]' : 'text-[#DC2626]'
          }`}
        >
          <option value="paid" className="text-[#16A34A]">
            پرداخت‌شده
          </option>
          <option value="unpaid" className="text-[#DC2626]">
            پرداخت‌نشده
          </option>
        </select>
      </td>

      <td className="p-1 border-l border-slate-200/70">
        <input
          type="text"
          value={notesDraft}
          onChange={(e) => setNotesDraft(e.target.value)}
          onBlur={() => {
            if (notesDraft.trim() !== expense.notes) onPatch({ notes: notesDraft.trim() });
          }}
          placeholder="—"
          className="w-full min-w-0 px-1.5 py-1 text-xs text-slate-600 bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-[#0D9488] rounded focus:outline-none"
        />
      </td>

      <td className="p-1 text-center">
        {confirmDelete ? (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={onConfirmDelete}
              className="px-1.5 py-0.5 text-[10px] font-semibold text-white bg-[#DC2626] rounded cursor-pointer"
            >
              حذف
            </button>
            <button
              type="button"
              onClick={onCancelDelete}
              className="px-1 py-0.5 text-[10px] text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              لغو
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onRequestDelete}
            title="حذف این ردیف هزینه"
            className="p-1 text-slate-400 hover:text-[#DC2626] transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </td>
    </tr>
  );
}
