import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Printer,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  Expense,
  PartnerTransfer,
  PaymentMethod,
  ProjectDatabase,
  ProjectFinancialReport,
  TransferPurpose,
} from '../types/models';
import { calculateProjectFinancials } from '../engine/accounting';
import {
  formatPercentFromBp,
  formatToman,
  formatTomanEditable,
  generateId,
  parseTomanInput,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  TRANSFER_PURPOSE_LABELS,
} from '../utils/format';
import {
  compareJalaliDates,
  formatJalaliDisplay,
  getTodayJalali,
  normalizeJalaliDate,
  toPersianDigits,
} from '../utils/jalali';
import { exportFullFinancialReportExcel } from '../utils/excelExport';
import type { PrintReportConfig } from './PrintReportView';

interface DashboardReportsViewProps {
  db: ProjectDatabase;
  fullReport: ProjectFinancialReport;
  onAddPartnerTransfer: (transfer: PartnerTransfer) => void;
  onDeletePartnerTransfer: (id: string) => void;
  onMarkCheckPaid: (expenseId: string) => void;
  onTriggerPrint: (config: PrintReportConfig) => void;
  showTransferFormSignal?: number;
}

type ReportSubTab = 'overview' | 'date_range' | 'categories' | 'partners_perf';

const CHART_COLORS = [
  '#0F2942',
  '#0D9488',
  '#2563EB',
  '#D97706',
  '#7C3AED',
  '#059669',
  '#DC2626',
  '#475569',
  '#0891B2',
  '#65A30D',
];

export function DashboardReportsView({
  db,
  fullReport,
  onAddPartnerTransfer,
  onDeletePartnerTransfer,
  onMarkCheckPaid,
  onTriggerPrint,
}: DashboardReportsViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<ReportSubTab>('overview');
  const [chartMode, setChartMode] = useState<'bar' | 'pie'>('bar');

  // Date range report filters
  const [fromDateInput, setFromDateInput] = useState('');
  const [toDateInput, setToDateInput] = useState('');

  // PDF print panel options
  const [showPrintOptions, setShowPrintOptions] = useState(false);
  const [printOrientation, setPrintOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [printDetail, setPrintDetail] = useState<'summary' | 'detailed'>('detailed');

  // Partner transfer inline entry state
  const activePartners = useMemo(() => db.partners.filter((p) => p.active), [db.partners]);
  const [transferDate, setTransferDate] = useState(getTodayJalali());
  const [transferFrom, setTransferFrom] = useState(activePartners[1]?.id ?? db.partners[0]?.id ?? '');
  const [transferTo, setTransferTo] = useState(activePartners[0]?.id ?? db.partners[1]?.id ?? '');
  const [transferAmountText, setTransferAmountText] = useState('');
  const [transferPurpose, setTransferPurpose] = useState<TransferPurpose>('construction');
  const [transferMethod, setTransferMethod] = useState<PaymentMethod>('transfer');
  const [transferRef, setTransferRef] = useState('');
  const [transferNotes, setTransferNotes] = useState('');
  const [transferError, setTransferError] = useState('');
  const [confirmDeleteTransferId, setConfirmDeleteTransferId] = useState<string | null>(null);

  const partnerMap = useMemo(() => new Map(db.partners.map((p) => [p.id, p.name])), [db.partners]);
  const categoryMap = useMemo(
    () => new Map(db.categories.map((c) => [c.id, c.name])),
    [db.categories]
  );

  // Date-filtered report computation
  const dateRangeValid = useMemo(() => {
    const f = fromDateInput.trim() ? normalizeJalaliDate(fromDateInput) : null;
    const t = toDateInput.trim() ? normalizeJalaliDate(toDateInput) : null;
    return { from: f, to: t };
  }, [fromDateInput, toDateInput]);

  const dateRangeReport = useMemo(() => {
    if (!dateRangeValid.from && !dateRangeValid.to) return fullReport;
    return calculateProjectFinancials(db, {
      fromDate: dateRangeValid.from ?? undefined,
      toDate: dateRangeValid.to ?? undefined,
    });
  }, [db, fullReport, dateRangeValid]);

  const dateRangeExpenses = useMemo(() => {
    return db.expenses
      .filter((e) => {
        if (dateRangeValid.from && compareJalaliDates(e.date, dateRangeValid.from) < 0) return false;
        if (dateRangeValid.to && compareJalaliDates(e.date, dateRangeValid.to) > 0) return false;
        return true;
      })
      .sort((a, b) => compareJalaliDates(b.date, a.date));
  }, [db.expenses, dateRangeValid]);

  const handlePrefillSettlement = (
    fromPartnerId: string,
    toPartnerId: string,
    amount: number,
    purpose: TransferPurpose
  ) => {
    setTransferDate(getTodayJalali());
    setTransferFrom(fromPartnerId);
    setTransferTo(toPartnerId);
    setTransferAmountText(formatTomanEditable(amount));
    setTransferPurpose(purpose);
    setTransferNotes(
      purpose === 'land'
        ? 'تسویه مانده سهم زمین بین شرکا'
        : purpose === 'construction'
          ? 'تسویه مانده هزینه‌های ساخت بین شرکا'
          : 'تسویه نهایی تجمیعی بین شرکا'
    );
    setTransferError('');
    const el = document.getElementById('partner-transfer-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSubmitTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setTransferError('');
    const normDate = normalizeJalaliDate(transferDate);
    const amount = parseTomanInput(transferAmountText);

    if (!normDate) {
      setTransferError('تاریخ شمسی معتبر نیست (مثال: 1404/03/20).');
      return;
    }
    if (!transferFrom || !transferTo) {
      setTransferError('شریک پرداخت‌کننده و دریافت‌کننده را انتخاب کنید.');
      return;
    }
    if (transferFrom === transferTo) {
      setTransferError('پرداخت‌کننده و دریافت‌کننده نمی‌توانند یکسان باشند.');
      return;
    }
    if (amount <= 0) {
      setTransferError('مبلغ انتقال باید عدد صحیح بزرگ‌تر از صفر باشد.');
      return;
    }

    onAddPartnerTransfer({
      id: generateId('pt'),
      date: normDate,
      fromPartnerId: transferFrom,
      toPartnerId: transferTo,
      amount,
      purpose: transferPurpose,
      paymentMethod: transferMethod,
      referenceNumber: transferRef.trim(),
      notes: transferNotes.trim(),
      createdAt: new Date().toISOString(),
    });

    setTransferAmountText('');
    setTransferRef('');
    setTransferNotes('');
  };

  const currentPeriodLabel = useMemo(() => {
    if (activeSubTab === 'date_range' && (dateRangeValid.from || dateRangeValid.to)) {
      const f = dateRangeValid.from ? formatJalaliDisplay(dateRangeValid.from) : 'ابتدا';
      const t = dateRangeValid.to ? formatJalaliDisplay(dateRangeValid.to) : 'امروز';
      return `از ${f} تا ${t}`;
    }
    return 'کل دوره پروژه';
  }, [activeSubTab, dateRangeValid]);

  const handleExportExcel = () => {
    const useFiltered = activeSubTab === 'date_range' && (dateRangeValid.from || dateRangeValid.to);
    exportFullFinancialReportExcel(
      db,
      useFiltered ? dateRangeReport : fullReport,
      useFiltered ? dateRangeExpenses : db.expenses,
      currentPeriodLabel
    );
  };

  const handleExecutePrint = () => {
    const useFiltered = activeSubTab === 'date_range' && (dateRangeValid.from || dateRangeValid.to);
    setShowPrintOptions(false);
    onTriggerPrint({
      orientation: printOrientation,
      detailLevel: printDetail,
      title: 'گزارش مالی و تسویه حساب شرکا',
      periodLabel: currentPeriodLabel,
      expenses: useFiltered ? dateRangeExpenses : db.expenses,
    });
  };

  const partnerPerfChartData = useMemo(
    () =>
      fullReport.partnerSummaries.map((p) => ({
        name: p.partnerName,
        سهم_تعهد_ساخت: p.constructionShareObligation,
        پرداخت_واقعی_ساخت: p.constructionPaid,
        آورده_خالص_کل: p.netCashContributed,
      })),
    [fullReport.partnerSummaries]
  );

  return (
    <div className="space-y-6">
      {/* Top Sub-Navigation & Export Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {(
            [
              { id: 'overview', label: 'نمای کلی و تسویه شرکا' },
              { id: 'date_range', label: 'گزارش بازه زمانی' },
              { id: 'categories', label: 'دسته‌بندی هزینه‌ها' },
              { id: 'partners_perf', label: 'عملکرد مالی شرکا' },
            ] as Array<{ id: ReportSubTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSubTab === tab.id
                  ? 'bg-white text-[#0F2942] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-[#0F2942]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#0D9488]" />
            خروجی Excel
          </button>

          <button
            type="button"
            onClick={() => setShowPrintOptions((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#0F2942] rounded-lg hover:bg-[#173A5C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            خروجی PDF / چاپ A4
          </button>

          {showPrintOptions && (
            <div className="absolute left-0 top-11 z-30 w-72 bg-white border border-slate-200 rounded-xl shadow-lg p-4 space-y-3">
              <div className="text-xs font-semibold text-[#0F2942]">تنظیمات چاپ و PDF استاندارد A4</div>
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-500">جهت کاغذ A4</div>
                <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPrintOrientation('landscape')}
                    className={`py-1.5 text-xs rounded-md cursor-pointer ${
                      printOrientation === 'landscape'
                        ? 'bg-white text-[#0F2942] font-semibold shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    افقی (Landscape)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintOrientation('portrait')}
                    className={`py-1.5 text-xs rounded-md cursor-pointer ${
                      printOrientation === 'portrait'
                        ? 'bg-white text-[#0F2942] font-semibold shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    عمودی (Portrait)
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-500">سطح جزئیات گزارش</div>
                <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPrintDetail('detailed')}
                    className={`py-1.5 text-xs rounded-md cursor-pointer ${
                      printDetail === 'detailed'
                        ? 'bg-white text-[#0F2942] font-semibold shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    تفصیلی (با ریز جدول)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintDetail('summary')}
                    className={`py-1.5 text-xs rounded-md cursor-pointer ${
                      printDetail === 'summary'
                        ? 'bg-white text-[#0F2942] font-semibold shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    خلاصه مدیریتی
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowPrintOptions(false)}
                  className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={handleExecutePrint}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0D9488] rounded-lg hover:bg-[#0F766E] cursor-pointer"
                >
                  تهیه و چاپ PDF
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* KPI Strip (Always visible as executive baseline) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">ارزش کل توافق‌شده زمین</div>
          <div className="text-xl font-bold text-[#0F2942] tabular-nums mt-1.5">
            {formatToman(fullReport.totalLandAgreedValue)}
            <span className="text-xs font-normal text-slate-500 mr-1">تومان</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 flex items-center gap-1.5 tabular-nums">
            <span>پرداخت به فروشنده: {formatToman(fullReport.totalLandExternalPaid)}</span>
            {fullReport.totalLandExternalRemaining > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-red-600">
                  مانده: {formatToman(fullReport.totalLandExternalRemaining)}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">مجموع هزینه‌های ساخت (پرداخت‌شده)</div>
          <div className="text-xl font-bold text-[#0F2942] tabular-nums mt-1.5">
            {formatToman(fullReport.totalConstructionPaid)}
            <span className="text-xs font-normal text-slate-500 mr-1">تومان</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 flex items-center gap-1.5 tabular-nums">
            <span>کل ثبت‌شده: {formatToman(fullReport.totalConstructionAll)}</span>
            <span aria-hidden="true">·</span>
            <span>{toPersianDigits(db.expenses.length)} ردیف</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">بدهی به فروشندگان و چک‌های در جریان</div>
          <div
            className={`text-xl font-bold tabular-nums mt-1.5 ${
              fullReport.totalConstructionUnpaid > 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'
            }`}
          >
            {formatToman(fullReport.totalConstructionUnpaid)}
            <span className="text-xs font-normal text-slate-500 mr-1">تومان</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 tabular-nums">
            {fullReport.pendingChecks.length > 0
              ? `شامل ${toPersianDigits(fullReport.pendingChecks.length)} فقره چک به مبلغ ${formatToman(fullReport.totalChecksPending)}`
              : 'بدون هزینه پرداخت‌نشده یا چک باز'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">مانده قابل تسویه بین شرکا</div>
          <div className="text-xl font-bold text-[#0D9488] tabular-nums mt-1.5">
            {formatToman(fullReport.totalCreditsSum)}
            <span className="text-xs font-normal text-slate-500 mr-1">تومان</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 flex items-center gap-1.5 tabular-nums">
            <span>
              {fullReport.netSettlements.length === 0
                ? 'حساب شرکا متعادل است'
                : `${toPersianDigits(fullReport.netSettlements.length)} حواله تا تسویه کامل`}
            </span>
            <span aria-hidden="true">·</span>
            <span>انتقال ثبت‌شده: {formatToman(fullReport.totalPartnerTransfersAll)}</span>
          </div>
        </div>
      </section>

      {/* TAB 1: OVERVIEW & PARTNER SETTLEMENTS */}
      {activeSubTab === 'overview' && (
        <div className="space-y-6">
          {/* Check Maturity Alerts (if any pending checks exist) */}
          {fullReport.pendingChecks.length > 0 && (
            <section className="bg-white border border-amber-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#D97706]" />
                  <h2 className="text-sm font-bold text-[#0F2942]">
                    چک‌های پرداخت‌نشده و سررسیدها ({toPersianDigits(fullReport.pendingChecks.length)} فقره)
                  </h2>
                </div>
                <span className="text-xs text-slate-500">
                  چک‌های پاس‌نشده تا زمان پرداخت واقعی وارد تسویه نقدی شرکا نمی‌شوند
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2 text-right font-medium">عنوان هزینه</th>
                      <th className="py-2 px-2 text-right font-medium">شماره چک</th>
                      <th className="py-2 px-2 text-right font-medium">سررسید</th>
                      <th className="py-2 px-2 text-right font-medium">مبلغ (تومان)</th>
                      <th className="py-2 px-2 text-right font-medium">صادرکننده (شریک)</th>
                      <th className="py-2 px-2 text-right font-medium">وضعیت زمانی</th>
                      <th className="py-2 px-2 text-left font-medium">اقدام</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {fullReport.pendingChecks.map(({ expense, daysUntilDue, severity }) => (
                      <tr key={expense.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-2 font-medium text-[#0F172A]">
                          {expense.title}
                          {expense.payee && (
                            <span className="text-slate-500 font-normal"> · {expense.payee}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2">{toPersianDigits(expense.checkNumber || '—')}</td>
                        <td className="py-2.5 px-2">{formatJalaliDisplay(expense.checkDueDate)}</td>
                        <td className="py-2.5 px-2 font-semibold">{formatToman(expense.amount)}</td>
                        <td className="py-2.5 px-2">
                          {partnerMap.get(expense.payerPartnerId) ?? '—'}
                        </td>
                        <td className="py-2.5 px-2 font-medium">
                          {severity === 'overdue' ? (
                            <span className="text-[#DC2626]">
                              سررسید گذشته ({toPersianDigits(Math.abs(daysUntilDue))} روز)
                            </span>
                          ) : severity === 'upcoming' ? (
                            <span className="text-[#D97706]">
                              {daysUntilDue === 0
                                ? 'سررسید امروز'
                                : `${toPersianDigits(daysUntilDue)} روز تا سررسید`}
                            </span>
                          ) : (
                            <span className="text-slate-600">
                              {toPersianDigits(daysUntilDue)} روز مانده
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-left">
                          <button
                            type="button"
                            onClick={() => onMarkCheckPaid(expense.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            ثبت به‌عنوان پاس‌شده
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Clear Settlement Recommendation Panel (Combined + Separated Land/Construction) */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-[#0F2942]">وضعیت تسویه نهایی شرکا</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  تطبیق یکپارچه مانده سهم زمین، هزینه‌های پرداخت‌شده ساخت و انتقال‌های ثبت‌شده بین شرکا
                </p>
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                مجموع بستانکاری: {formatToman(fullReport.totalCreditsSum)} · مجموع بدهکاری:{' '}
                {formatToman(fullReport.totalDebtsSum)}
              </div>
            </div>

            {fullReport.netSettlements.length === 0 ? (
              <div className="py-6 text-center text-sm text-[#16A34A] font-medium">
                در حال حاضر حساب تمام شرکا کاملاً متعادل و تسویه است.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {fullReport.netSettlements.map((s) => (
                  <div
                    key={`${s.fromPartnerId}_${s.toPartnerId}`}
                    className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg bg-[#F8FAFC] border border-slate-200"
                  >
                    <div className="space-y-1">
                      <div className="text-sm text-[#0F172A]">
                        <span className="font-bold text-[#DC2626]">
                          {partnerMap.get(s.fromPartnerId) ?? s.fromPartnerId}
                        </span>
                        <span className="mx-2 text-slate-500">باید مبلغ</span>
                        <span className="font-bold text-base text-[#0F2942] tabular-nums">
                          {formatToman(s.amount, { withUnit: true })}
                        </span>
                        <span className="mx-2 text-slate-500">به</span>
                        <span className="font-bold text-[#16A34A]">
                          {partnerMap.get(s.toPartnerId) ?? s.toPartnerId}
                        </span>
                        <span className="mr-1 text-slate-500">پرداخت کند.</span>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 tabular-nums">
                        {fullReport.landSettlements
                          .filter(
                            (ls) =>
                              ls.fromPartnerId === s.fromPartnerId && ls.toPartnerId === s.toPartnerId
                          )
                          .map((ls) => (
                            <span key="land">
                              بابت زمین: {formatToman(ls.amount, { withUnit: true })}
                            </span>
                          ))}
                        {fullReport.constructionSettlements
                          .filter(
                            (cs) =>
                              cs.fromPartnerId === s.fromPartnerId && cs.toPartnerId === s.toPartnerId
                          )
                          .map((cs) => (
                            <span key="build">
                              بابت ساخت: {formatToman(cs.amount, { withUnit: true })}
                            </span>
                          ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        handlePrefillSettlement(s.fromPartnerId, s.toPartnerId, s.amount, 'general')
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      ثبت سند تسویه
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Per-Partner Dedicated Cards (Land + Construction + Combined Breakdown) */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold text-[#0F2942]">گزارش اختصاصی هر شریک</h2>
              <span className="text-xs text-slate-500">
                نمایش تفکیک‌شده تراز زمین و تراز هزینه‌های ساخت به‌همراه جمع نهایی
              </span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {fullReport.partnerSummaries.map((p) => (
                <div
                  key={p.partnerId}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  {/* Partner Header */}
                  <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-base font-bold text-[#0F2942]">
                        {p.partnerName}
                        {!p.active && (
                          <span className="text-xs font-normal text-slate-400 mr-2">(غیرفعال)</span>
                        )}
                      </h3>
                      <div className="text-xs text-slate-500 mt-1 flex items-center gap-2 tabular-nums">
                        <span>سهم ساخت فعلی: {formatPercentFromBp(p.currentShareBasisPoints)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          مالکیت زمین: {formatPercentFromBp(p.currentLandOwnershipBasisPoints)}
                        </span>
                      </div>
                    </div>
                    <div className="text-left tabular-nums">
                      <div
                        className={`text-lg font-bold ${
                          p.netBalance > 0
                            ? 'text-[#16A34A]'
                            : p.netBalance < 0
                              ? 'text-[#DC2626]'
                              : 'text-slate-700'
                        }`}
                      >
                        {formatToman(p.netBalance, { showSign: true })}
                        <span className="text-[11px] font-normal mr-1">تومان</span>
                      </div>
                      <div
                        className={`text-xs font-medium ${
                          p.status === 'creditor'
                            ? 'text-[#16A34A]'
                            : p.status === 'debtor'
                              ? 'text-[#DC2626]'
                              : 'text-slate-500'
                        }`}
                      >
                        {p.status === 'creditor'
                          ? 'طلبکار از پروژه / شرکا'
                          : p.status === 'debtor'
                            ? 'بدهکار جهت تسویه'
                            : 'حساب متعادل (تسویه)'}
                      </div>
                    </div>
                  </div>

                  {/* Two Clean Breakdown Columns: Land vs Construction */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs tabular-nums">
                    {/* Land Column */}
                    <div className="space-y-1.5 border-l-0 sm:border-l sm:border-slate-100 sm:pl-4">
                      <div className="font-semibold text-[#0F2942] mb-2">۱. حساب زمین و انتقال سهم</div>
                      <div className="flex justify-between text-slate-600">
                        <span>ارزش سهم مالکیت زمین:</span>
                        <span>{formatToman(p.landAgreedOwnershipValue)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>پرداخت مستقیم به فروشنده:</span>
                        <span>{formatToman(p.landExternalPaid)}</span>
                      </div>
                      {p.landSharePurchaseObligation > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>خرید سهم از شرکا:</span>
                          <span className="text-[#DC2626]">
                            {formatToman(-p.landSharePurchaseObligation)}
                          </span>
                        </div>
                      )}
                      {p.landShareSaleReceivable > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>فروش سهم به شرکا:</span>
                          <span className="text-[#16A34A]">
                            {formatToman(p.landShareSaleReceivable, { showSign: true })}
                          </span>
                        </div>
                      )}
                      {(p.landTransfersOut > 0 || p.landTransfersIn > 0) && (
                        <div className="flex justify-between text-slate-600">
                          <span>تسویه زمین (خروجی/ورودی):</span>
                          <span>
                            {formatToman(p.landTransfersOut - p.landTransfersIn, { showSign: true })}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between pt-1.5 border-t border-slate-100 font-semibold">
                        <span>مانده حساب زمین:</span>
                        <span
                          className={
                            p.landBalance > 0
                              ? 'text-[#16A34A]'
                              : p.landBalance < 0
                                ? 'text-[#DC2626]'
                                : 'text-slate-700'
                          }
                        >
                          {formatToman(p.landBalance, { showSign: true })}
                        </span>
                      </div>
                    </div>

                    {/* Construction Column */}
                    <div className="space-y-1.5">
                      <div className="font-semibold text-[#0F2942] mb-2">۲. حساب هزینه‌های ساخت</div>
                      <div className="flex justify-between text-slate-600">
                        <span>سهم از ساخت (پرداخت‌شده):</span>
                        <span>{formatToman(p.constructionShareObligation)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>پرداخت واقعی ساخت:</span>
                        <span className="font-medium text-[#0F172A]">
                          {formatToman(p.constructionPaid)}
                        </span>
                      </div>
                      {p.constructionUnpaidProjectedShare > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>سهم آتی از پرداخت‌نشده‌ها:</span>
                          <span>{formatToman(p.constructionUnpaidProjectedShare)}</span>
                        </div>
                      )}
                      {(p.constructionTransfersOut > 0 || p.constructionTransfersIn > 0) && (
                        <div className="flex justify-between text-slate-600">
                          <span>انتقال ساخت (خروجی/ورودی):</span>
                          <span>
                            {formatToman(
                              p.constructionTransfersOut - p.constructionTransfersIn,
                              { showSign: true }
                            )}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between pt-1.5 border-t border-slate-100 font-semibold">
                        <span>مانده حساب ساخت:</span>
                        <span
                          className={
                            p.constructionBalance > 0
                              ? 'text-[#16A34A]'
                              : p.constructionBalance < 0
                                ? 'text-[#DC2626]'
                                : 'text-slate-700'
                          }
                        >
                          {formatToman(p.constructionBalance, { showSign: true })}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Net Cash Summary Footer */}
                  <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                    <span>
                      خالص نقدینگی واردشده توسط شریک:{' '}
                      <strong className="text-[#0F2942]">
                        {formatToman(p.netCashContributed, { withUnit: true })}
                      </strong>
                    </span>
                    {p.generalTransferBalance !== 0 && (
                      <span>
                        تسویه کلی بین شرکا:{' '}
                        <strong>{formatToman(p.generalTransferBalance, { showSign: true })}</strong>
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Partner-to-Partner Transfers Section */}
          <section
            id="partner-transfer-section"
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F2942]">
                  ثبت و سابقه انتقال وجه و تسویه بین شرکا
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  مبالغ ثبت‌شده در این بخش صرفاً مانده بدهی بین شرکا را تسویه می‌کنند و هرگز در مجموع هزینه‌های ساخت محاسبه نمی‌شوند.
                </p>
              </div>
              <span className="text-xs font-semibold text-[#0F2942] tabular-nums">
                جمع انتقال‌ها: {formatToman(fullReport.totalPartnerTransfersAll, { withUnit: true })}
              </span>
            </div>

            {/* Inline Fast Transfer Entry Row */}
            <form
              onSubmit={handleSubmitTransfer}
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-8 gap-2.5 bg-[#F8FAFC] p-3.5 rounded-lg border border-slate-200"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">تاریخ شمسی</label>
                <input
                  type="text"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  placeholder="1404/03/20"
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488] tabular-nums text-left"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-600 mb-1">پرداخت‌کننده (از)</label>
                <select
                  value={transferFrom}
                  onChange={(e) => setTransferFrom(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
                >
                  {db.partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-600 mb-1">دریافت‌کننده (به)</label>
                <select
                  value={transferTo}
                  onChange={(e) => setTransferTo(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
                >
                  {db.partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-600 mb-1">مبلغ (تومان)</label>
                <input
                  type="text"
                  value={transferAmountText}
                  onChange={(e) => {
                    const num = parseTomanInput(e.target.value);
                    setTransferAmountText(num ? formatTomanEditable(num) : '');
                  }}
                  placeholder="مثلاً 300,000,000"
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488] tabular-nums text-left font-medium"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-600 mb-1">بابت</label>
                <select
                  value={transferPurpose}
                  onChange={(e) => setTransferPurpose(e.target.value as TransferPurpose)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
                >
                  <option value="land">بابت سهم زمین</option>
                  <option value="construction">بابت هزینه‌های ساخت</option>
                  <option value="general">تسویه کلی پروژه</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-600 mb-1">روش پرداخت</label>
                <select
                  value={transferMethod}
                  onChange={(e) => setTransferMethod(e.target.value as PaymentMethod)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
                >
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-600 mb-1">پیگیری / توضیحات</label>
                <input
                  type="text"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  placeholder="شماره شبا یا شرح"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0D9488]"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full py-1.5 px-3 text-xs font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] rounded-md transition-colors cursor-pointer"
                >
                  ثبت انتقال وجه
                </button>
              </div>

              {transferError && (
                <div className="col-span-full text-xs text-[#DC2626] font-medium">
                  {transferError}
                </div>
              )}
            </form>

            {/* Partner Transfers List */}
            {db.partnerTransfers.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center">
                هنوز انتقال وجهی بین شرکا ثبت نشده است.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2 text-right font-medium">ردیف</th>
                      <th className="py-2 px-2 text-right font-medium">تاریخ</th>
                      <th className="py-2 px-2 text-right font-medium">پرداخت‌کننده</th>
                      <th className="py-2 px-2 text-right font-medium">دریافت‌کننده</th>
                      <th className="py-2 px-2 text-right font-medium">بابت</th>
                      <th className="py-2 px-2 text-right font-medium">مبلغ (تومان)</th>
                      <th className="py-2 px-2 text-right font-medium">روش و توضیحات</th>
                      <th className="py-2 px-2 text-left font-medium">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {[...db.partnerTransfers]
                      .sort((a, b) => compareJalaliDates(b.date, a.date))
                      .map((tr, idx) => (
                        <tr key={tr.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-2 text-slate-500">{toPersianDigits(idx + 1)}</td>
                          <td className="py-2.5 px-2">{formatJalaliDisplay(tr.date)}</td>
                          <td className="py-2.5 px-2 font-medium text-[#0F172A]">
                            {partnerMap.get(tr.fromPartnerId) ?? tr.fromPartnerId}
                          </td>
                          <td className="py-2.5 px-2 font-medium text-[#0F172A]">
                            {partnerMap.get(tr.toPartnerId) ?? tr.toPartnerId}
                          </td>
                          <td className="py-2.5 px-2 text-slate-600">
                            {TRANSFER_PURPOSE_LABELS[tr.purpose]}
                          </td>
                          <td className="py-2.5 px-2 font-bold text-[#0F2942]">
                            {formatToman(tr.amount)}
                          </td>
                          <td className="py-2.5 px-2 text-slate-600">
                            {PAYMENT_METHOD_LABELS[tr.paymentMethod]}
                            {tr.referenceNumber ? ` · ${tr.referenceNumber}` : ''}
                            {tr.notes ? ` · ${tr.notes}` : ''}
                          </td>
                          <td className="py-2.5 px-2 text-left">
                            {confirmDeleteTransferId === tr.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeletePartnerTransfer(tr.id);
                                    setConfirmDeleteTransferId(null);
                                  }}
                                  className="px-2 py-0.5 text-[11px] font-semibold text-white bg-[#DC2626] rounded cursor-pointer"
                                >
                                  تأیید حذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTransferId(null)}
                                  className="px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  لغو
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTransferId(tr.id)}
                                title="حذف سند انتقال"
                                className="p-1 text-slate-400 hover:text-[#DC2626] transition-colors cursor-pointer"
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

      {/* TAB 2: DATE RANGE REPORT */}
      {activeSubTab === 'date_range' && (
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F2942] flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#0D9488]" />
                  گزارش هزینه‌ها بر اساس بازه تاریخ شمسی
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  بازه دلخواه را وارد کنید تا جمع هزینه‌ها، سهم هر شریک و دسته‌بندی‌ها در آن بازه محاسبه شود.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">از تاریخ (شمسی)</label>
                  <input
                    type="text"
                    value={fromDateInput}
                    onChange={(e) => setFromDateInput(e.target.value)}
                    placeholder="مثلاً 1404/01/01"
                    dir="ltr"
                    className="w-36 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488] tabular-nums text-left"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">تا تاریخ (شمسی)</label>
                  <input
                    type="text"
                    value={toDateInput}
                    onChange={(e) => setToDateInput(e.target.value)}
                    placeholder="مثلاً 1404/12/29"
                    dir="ltr"
                    className="w-36 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0D9488] tabular-nums text-left"
                  />
                </div>
                {(fromDateInput || toDateInput) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFromDateInput('');
                      setToDateInput('');
                    }}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:text-[#0F2942] border border-slate-200 rounded-lg cursor-pointer"
                  >
                    پاک کردن بازه
                  </button>
                )}
              </div>
            </div>

            {/* Range KPI Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
              <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5">
                <div className="text-xs text-slate-500">مجموع هزینه‌های ثبت‌شده در بازه</div>
                <div className="text-lg font-bold text-[#0F2942] mt-1">
                  {formatToman(dateRangeReport.totalConstructionAll, { withUnit: true })}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  تعداد: {toPersianDigits(dateRangeExpenses.length)} ردیف
                </div>
              </div>
              <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5">
                <div className="text-xs text-slate-500">پرداخت‌شده در بازه</div>
                <div className="text-lg font-bold text-[#16A34A] mt-1">
                  {formatToman(dateRangeReport.totalConstructionPaid, { withUnit: true })}
                </div>
              </div>
              <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5">
                <div className="text-xs text-slate-500">پرداخت‌نشده در بازه</div>
                <div className="text-lg font-bold text-[#DC2626] mt-1">
                  {formatToman(dateRangeReport.totalConstructionUnpaid, { withUnit: true })}
                </div>
              </div>
            </div>

            {/* Per-Partner & Per-Category Side-by-Side in Selected Range */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
              <div>
                <h3 className="text-xs font-bold text-[#0F2942] mb-2">
                  عملکرد شرکا در بازه انتخابی
                </h3>
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 text-right font-medium">شریک</th>
                      <th className="py-2 text-right font-medium">سهم ساخت</th>
                      <th className="py-2 text-right font-medium">پرداخت ساخت</th>
                      <th className="py-2 text-right font-medium">اختلاف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dateRangeReport.partnerSummaries.map((p) => (
                      <tr key={p.partnerId}>
                        <td className="py-2 font-medium">{p.partnerName}</td>
                        <td className="py-2">{formatToman(p.constructionShareObligation)}</td>
                        <td className="py-2">{formatToman(p.constructionPaid)}</td>
                        <td
                          className={`py-2 font-semibold ${
                            p.constructionRawBalance > 0
                              ? 'text-[#16A34A]'
                              : p.constructionRawBalance < 0
                                ? 'text-[#DC2626]'
                                : 'text-slate-600'
                          }`}
                        >
                          {formatToman(p.constructionRawBalance, { showSign: true })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3 className="text-xs font-bold text-[#0F2942] mb-2">
                  هزینه‌های هر دسته در بازه انتخابی
                </h3>
                {dateRangeReport.categorySummaries.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">هزینه‌ای در این بازه یافت نشد.</p>
                ) : (
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 text-right font-medium">دسته هزینه</th>
                        <th className="py-2 text-right font-medium">تعداد</th>
                        <th className="py-2 text-right font-medium">جمع کل (تومان)</th>
                        <th className="py-2 text-right font-medium">سهم</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dateRangeReport.categorySummaries.map((c) => (
                        <tr key={c.categoryId}>
                          <td className="py-2 font-medium">{c.categoryName}</td>
                          <td className="py-2 text-slate-500">{toPersianDigits(c.count)}</td>
                          <td className="py-2 font-semibold">{formatToman(c.totalAmount)}</td>
                          <td className="py-2 text-slate-600">
                            {toPersianDigits(c.percentageOfTotal)}٪
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Detailed Expense Rows in Range */}
            <div className="pt-3 border-t border-slate-200">
              <h3 className="text-xs font-bold text-[#0F2942] mb-2">
                جزئیات ریز هزینه‌های بازه ({toPersianDigits(dateRangeExpenses.length)} ردیف)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2 text-right font-medium">تاریخ</th>
                      <th className="py-2 px-2 text-right font-medium">عنوان آیتم</th>
                      <th className="py-2 px-2 text-right font-medium">دسته</th>
                      <th className="py-2 px-2 text-right font-medium">مبلغ (تومان)</th>
                      <th className="py-2 px-2 text-right font-medium">پرداخت‌کننده</th>
                      <th className="py-2 px-2 text-right font-medium">وضعیت پرداخت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dateRangeExpenses.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          موردی در بازه انتخابی یافت نشد.
                        </td>
                      </tr>
                    ) : (
                      dateRangeExpenses.map((exp: Expense) => (
                        <tr key={exp.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-2">{formatJalaliDisplay(exp.date)}</td>
                          <td className="py-2 px-2 font-medium">{exp.title}</td>
                          <td className="py-2 px-2 text-slate-600">
                            {categoryMap.get(exp.categoryId) ?? '—'}
                          </td>
                          <td className="py-2 px-2 font-semibold">{formatToman(exp.amount)}</td>
                          <td className="py-2 px-2">
                            {partnerMap.get(exp.payerPartnerId) ?? '—'}
                          </td>
                          <td
                            className={`py-2 px-2 font-medium ${
                              exp.paymentStatus === 'paid' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                            }`}
                          >
                            {PAYMENT_STATUS_LABELS[exp.paymentStatus]}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: CATEGORY BREAKDOWN & CHART */}
      {activeSubTab === 'categories' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#0F2942]">
                گزارش و مقایسه دسته‌بندی هزینه‌های ساخت
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                سهم دقیق هر دسته هزینه از کل هزینه‌های ثبت‌شده ساخت‌وساز
              </p>
            </div>
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setChartMode('bar')}
                className={`px-3 py-1.5 text-xs rounded-md cursor-pointer ${
                  chartMode === 'bar'
                    ? 'bg-white text-[#0F2942] font-semibold shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                نمودار میله‌ای
              </button>
              <button
                type="button"
                onClick={() => setChartMode('pie')}
                className={`px-3 py-1.5 text-xs rounded-md cursor-pointer ${
                  chartMode === 'pie'
                    ? 'bg-white text-[#0F2942] font-semibold shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                نمودار دایره‌ای
              </button>
            </div>
          </div>

          {fullReport.categorySummaries.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              هنوز هزینه‌ای ثبت نشده است تا نمودار دسته‌بندی نمایش داده شود.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-6 h-80 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  {chartMode === 'bar' ? (
                    <BarChart
                      data={fullReport.categorySummaries}
                      margin={{ top: 10, right: 20, left: 20, bottom: 30 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis
                        dataKey="categoryName"
                        tick={{ fontSize: 11, fill: '#334155' }}
                        interval={0}
                        angle={-20}
                        textAnchor="end"
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#475569' }}
                        tickFormatter={(v: number) =>
                          v >= 1_000_000 ? `${Math.round(v / 1_000_000)}M` : String(v)
                        }
                      />
                      <Tooltip
                        formatter={(value: unknown) => [
                          formatToman(Number(value ?? 0), { withUnit: true }),
                          'مبلغ کل',
                        ]}
                      />
                      <Bar dataKey="totalAmount" radius={[4, 4, 0, 0]}>
                        {fullReport.categorySummaries.map((entry, idx) => (
                          <Cell
                            key={entry.categoryId}
                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  ) : (
                    <PieChart>
                      <Pie
                        data={fullReport.categorySummaries}
                        dataKey="totalAmount"
                        nameKey="categoryName"
                        cx="50%"
                        cy="50%"
                        outerRadius={110}
                        innerRadius={52}
                        paddingAngle={2}
                      >
                        {fullReport.categorySummaries.map((entry, idx) => (
                          <Cell
                            key={entry.categoryId}
                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value: unknown) =>
                          formatToman(Number(value ?? 0), { withUnit: true })
                        }
                      />
                      <Legend />
                    </PieChart>
                  )}
                </ResponsiveContainer>
              </div>

              <div className="lg:col-span-6 overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2 text-right font-medium">دسته هزینه</th>
                      <th className="py-2 px-2 text-right font-medium">تعداد</th>
                      <th className="py-2 px-2 text-right font-medium">پرداخت‌شده</th>
                      <th className="py-2 px-2 text-right font-medium">پرداخت‌نشده</th>
                      <th className="py-2 px-2 text-right font-medium">جمع کل</th>
                      <th className="py-2 px-2 text-right font-medium">سهم</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fullReport.categorySummaries.map((c, idx) => (
                      <tr key={c.categoryId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-2 font-medium text-[#0F172A] flex items-center gap-2">
                          <span
                            className="inline-block w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                          />
                          {c.categoryName}
                        </td>
                        <td className="py-2.5 px-2 text-slate-500">{toPersianDigits(c.count)}</td>
                        <td className="py-2.5 px-2">{formatToman(c.paidAmount)}</td>
                        <td className="py-2.5 px-2 text-[#DC2626]">
                          {c.unpaidAmount > 0 ? formatToman(c.unpaidAmount) : '—'}
                        </td>
                        <td className="py-2.5 px-2 font-bold text-[#0F2942]">
                          {formatToman(c.totalAmount)}
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-[#0D9488]">
                          {toPersianDigits(c.percentageOfTotal)}٪
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-200 font-bold bg-[#F8FAFC]">
                    <tr>
                      <td className="py-2.5 px-2">جمع کل</td>
                      <td className="py-2.5 px-2">
                        {toPersianDigits(
                          fullReport.categorySummaries.reduce((a, b) => a + b.count, 0)
                        )}
                      </td>
                      <td className="py-2.5 px-2">{formatToman(fullReport.totalConstructionPaid)}</td>
                      <td className="py-2.5 px-2 text-[#DC2626]">
                        {formatToman(fullReport.totalConstructionUnpaid)}
                      </td>
                      <td className="py-2.5 px-2">{formatToman(fullReport.totalConstructionAll)}</td>
                      <td className="py-2.5 px-2">۱۰۰٪</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: PARTNER FINANCIAL PERFORMANCE */}
      {activeSubTab === 'partners_perf' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-6">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-bold text-[#0F2942] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#0D9488]" />
              مقایسه عملکرد مالی شرکا (تعهد در برابر پرداخت واقعی)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              مقایسه دقیق سهم تعهدشده هر شریک از هزینه‌های پرداخت‌شده ساخت با پرداخت واقعی انجام‌شده
            </p>
          </div>

          <div className="h-72 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={partnerPerfChartData}
                margin={{ top: 10, right: 20, left: 20, bottom: 10 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#0F2942' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#475569' }}
                  tickFormatter={(v: number) =>
                    v >= 1_000_000 ? `${Math.round(v / 1_000_000)}M` : String(v)
                  }
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatToman(Number(value ?? 0), { withUnit: true }),
                    String(name ?? '').replace(/_/g, ' '),
                  ]}
                />
                <Legend formatter={(value: string) => value.replace(/_/g, ' ')} />
                <Bar dataKey="سهم_تعهد_ساخت" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="پرداخت_واقعی_ساخت" fill="#0F2942" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-2 text-right font-medium">نام شریک</th>
                  <th className="py-2.5 px-2 text-right font-medium">سهم ساخت</th>
                  <th className="py-2.5 px-2 text-right font-medium">تعهد ساخت (پرداخت‌شده)</th>
                  <th className="py-2.5 px-2 text-right font-medium">پرداخت واقعی ساخت</th>
                  <th className="py-2.5 px-2 text-right font-medium">اختلاف ساخت قبل از انتقال</th>
                  <th className="py-2.5 px-2 text-right font-medium">مانده نهایی ساخت</th>
                  <th className="py-2.5 px-2 text-right font-medium">مانده نهایی زمین</th>
                  <th className="py-2.5 px-2 text-right font-medium">مانده کل قابل تسویه</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fullReport.partnerSummaries.map((p) => (
                  <tr key={p.partnerId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-2 font-semibold text-[#0F2942]">{p.partnerName}</td>
                    <td className="py-2.5 px-2">{formatPercentFromBp(p.currentShareBasisPoints)}</td>
                    <td className="py-2.5 px-2">{formatToman(p.constructionShareObligation)}</td>
                    <td className="py-2.5 px-2 font-medium">{formatToman(p.constructionPaid)}</td>
                    <td
                      className={`py-2.5 px-2 font-medium ${
                        p.constructionRawBalance > 0
                          ? 'text-[#16A34A]'
                          : p.constructionRawBalance < 0
                            ? 'text-[#DC2626]'
                            : ''
                      }`}
                    >
                      {formatToman(p.constructionRawBalance, { showSign: true })}
                    </td>
                    <td
                      className={`py-2.5 px-2 font-semibold ${
                        p.constructionBalance > 0
                          ? 'text-[#16A34A]'
                          : p.constructionBalance < 0
                            ? 'text-[#DC2626]'
                            : ''
                      }`}
                    >
                      {formatToman(p.constructionBalance, { showSign: true })}
                    </td>
                    <td
                      className={`py-2.5 px-2 font-semibold ${
                        p.landBalance > 0
                          ? 'text-[#16A34A]'
                          : p.landBalance < 0
                            ? 'text-[#DC2626]'
                            : ''
                      }`}
                    >
                      {formatToman(p.landBalance, { showSign: true })}
                    </td>
                    <td
                      className={`py-2.5 px-2 font-bold ${
                        p.netBalance > 0
                          ? 'text-[#16A34A]'
                          : p.netBalance < 0
                            ? 'text-[#DC2626]'
                            : ''
                      }`}
                    >
                      {formatToman(p.netBalance, { showSign: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
