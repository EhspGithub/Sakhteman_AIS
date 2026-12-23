import type { Expense, ProjectDatabase, ProjectFinancialReport } from '../types/models';
import {
  formatPercentFromBp,
  formatToman,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  TRANSFER_PURPOSE_LABELS,
} from '../utils/format';
import { formatJalaliDisplay, getTodayJalali, toPersianDigits } from '../utils/jalali';

export interface PrintReportConfig {
  orientation: 'portrait' | 'landscape';
  detailLevel: 'summary' | 'detailed';
  title: string;
  periodLabel: string;
  expenses: Expense[];
}

interface PrintReportViewProps {
  db: ProjectDatabase;
  report: ProjectFinancialReport;
  config: PrintReportConfig;
}

export function PrintReportView({ db, report, config }: PrintReportViewProps) {
  const partnerMap = new Map(db.partners.map((p) => [p.id, p.name]));
  const categoryMap = new Map(db.categories.map((c) => [c.id, c.name]));
  const today = getTodayJalali();

  const pageSizeCss = `@media print {
    @page {
      size: A4 ${config.orientation};
      margin: 12mm 10mm 15mm 10mm;
      @bottom-center {
        content: "صفحه " counter(page) " از " counter(pages);
        font-family: Vazirmatn, Tahoma, sans-serif;
        font-size: 8.5pt;
        color: #475569;
      }
    }
  }`;

  const expensesTotal = config.expenses.reduce((sum, e) => sum + e.amount, 0);
  const expensesPaid = config.expenses
    .filter((e) => e.paymentStatus === 'paid')
    .reduce((sum, e) => sum + e.amount, 0);
  const expensesUnpaid = expensesTotal - expensesPaid;

  return (
    <div className="print-only-report bg-white text-[#0F172A] p-2" dir="rtl">
      <style>{pageSizeCss}</style>

      {/* Official Report Header */}
      <div className="border-b-2 border-[#0F2942] pb-3 mb-4 flex items-start justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#0F2942]">{db.project.name}</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {config.title} — {config.detailLevel === 'detailed' ? 'گزارش تفصیلی' : 'گزارش خلاصه مدیریتی'}
          </p>
          {db.project.address && (
            <p className="text-[11px] text-slate-500 mt-0.5">نشانی: {db.project.address}</p>
          )}
        </div>
        <div className="text-left text-xs text-slate-600 space-y-0.5 tabular-nums">
          <div>تاریخ تهیه گزارش: {formatJalaliDisplay(today)}</div>
          <div>بازه گزارش: {config.periodLabel}</div>
          <div>واحد پول: {db.project.currency || 'تومان'}</div>
        </div>
      </div>

      {/* Executive KPI Summary */}
      <div className="grid grid-cols-4 gap-2 mb-4 print-avoid-break">
        <div className="border border-slate-300 p-2 rounded">
          <div className="text-[10px] text-slate-500">ارزش توافق‌شده زمین</div>
          <div className="text-xs font-bold text-[#0F2942] tabular-nums mt-0.5">
            {formatToman(report.totalLandAgreedValue, { withUnit: true })}
          </div>
        </div>
        <div className="border border-slate-300 p-2 rounded">
          <div className="text-[10px] text-slate-500">هزینه‌های ساخت (پرداخت‌شده)</div>
          <div className="text-xs font-bold text-[#0F2942] tabular-nums mt-0.5">
            {formatToman(report.totalConstructionPaid, { withUnit: true })}
          </div>
        </div>
        <div className="border border-slate-300 p-2 rounded">
          <div className="text-[10px] text-slate-500">پرداخت‌نشده / چک در جریان</div>
          <div className="text-xs font-bold text-red-700 tabular-nums mt-0.5">
            {formatToman(report.totalConstructionUnpaid, { withUnit: true })}
          </div>
        </div>
        <div className="border border-slate-300 p-2 rounded">
          <div className="text-[10px] text-slate-500">انتقال وجه ثبت‌شده بین شرکا</div>
          <div className="text-xs font-bold text-[#0F766E] tabular-nums mt-0.5">
            {formatToman(report.totalPartnerTransfersAll, { withUnit: true })}
          </div>
        </div>
      </div>

      {/* Partner Financial Status Table */}
      <div className="mb-4 print-avoid-break">
        <h2 className="text-sm font-bold text-[#0F2942] mb-2">۱. وضعیت جامع حساب شرکا (تفکیک زمین و ساخت)</h2>
        <table className="print-table text-[11px]">
          <thead>
            <tr>
              <th>نام شریک</th>
              <th>سهم ساخت</th>
              <th>مالکیت زمین</th>
              <th>مانده حساب زمین</th>
              <th>سهم از ساخت</th>
              <th>پرداخت واقعی ساخت</th>
              <th>مانده حساب ساخت</th>
              <th>مانده نهایی تجمیعی</th>
              <th>وضعیت</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {report.partnerSummaries.map((p) => (
              <tr key={p.partnerId}>
                <td className="font-semibold">{p.partnerName}</td>
                <td>{formatPercentFromBp(p.currentShareBasisPoints)}</td>
                <td>{formatPercentFromBp(p.currentLandOwnershipBasisPoints)}</td>
                <td className={p.landBalance > 0 ? 'text-green-700' : p.landBalance < 0 ? 'text-red-700' : ''}>
                  {formatToman(p.landBalance, { showSign: true })}
                </td>
                <td>{formatToman(p.constructionShareObligation)}</td>
                <td>{formatToman(p.constructionPaid)}</td>
                <td
                  className={
                    p.constructionBalance > 0
                      ? 'text-green-700'
                      : p.constructionBalance < 0
                        ? 'text-red-700'
                        : ''
                  }
                >
                  {formatToman(p.constructionBalance, { showSign: true })}
                </td>
                <td
                  className={`font-bold ${
                    p.netBalance > 0 ? 'text-green-700' : p.netBalance < 0 ? 'text-red-700' : ''
                  }`}
                >
                  {formatToman(p.netBalance, { showSign: true })}
                </td>
                <td>
                  {p.status === 'creditor' ? 'طلبکار' : p.status === 'debtor' ? 'بدهکار' : 'تسویه'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Settlement Instructions */}
      <div className="mb-4 print-avoid-break">
        <h2 className="text-sm font-bold text-[#0F2942] mb-2">۲. دستورالعمل تسویه نهایی شرکا</h2>
        {report.netSettlements.length === 0 ? (
          <p className="text-xs text-green-700 border border-green-300 bg-green-50 p-2 rounded">
            حساب تمام شرکا در این بازه کاملاً متعادل و تسویه است.
          </p>
        ) : (
          <table className="print-table text-[11px]">
            <thead>
              <tr>
                <th>ردیف</th>
                <th>شریک بدهکار (پرداخت‌کننده)</th>
                <th>شریک بستانکار (دریافت‌کننده)</th>
                <th>مبلغ نهایی قابل پرداخت (تومان)</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {report.netSettlements.map((s, idx) => (
                <tr key={`${s.fromPartnerId}_${s.toPartnerId}`}>
                  <td>{toPersianDigits(idx + 1)}</td>
                  <td className="font-semibold text-red-700">
                    {partnerMap.get(s.fromPartnerId) ?? s.fromPartnerId}
                  </td>
                  <td className="font-semibold text-green-700">
                    {partnerMap.get(s.toPartnerId) ?? s.toPartnerId}
                  </td>
                  <td className="font-bold">{formatToman(s.amount, { withUnit: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Category Breakdown */}
      {report.categorySummaries.length > 0 && (
        <div className="mb-4 print-avoid-break">
          <h2 className="text-sm font-bold text-[#0F2942] mb-2">۳. خلاصه هزینه‌ها بر اساس دسته‌بندی</h2>
          <table className="print-table text-[11px]">
            <thead>
              <tr>
                <th>دسته هزینه</th>
                <th>تعداد</th>
                <th>پرداخت‌شده (تومان)</th>
                <th>پرداخت‌نشده (تومان)</th>
                <th>جمع کل (تومان)</th>
                <th>سهم از کل</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {report.categorySummaries.map((c) => (
                <tr key={c.categoryId}>
                  <td>{c.categoryName}</td>
                  <td>{toPersianDigits(c.count)}</td>
                  <td>{formatToman(c.paidAmount)}</td>
                  <td>{formatToman(c.unpaidAmount)}</td>
                  <td className="font-semibold">{formatToman(c.totalAmount)}</td>
                  <td>{toPersianDigits(c.percentageOfTotal)}٪</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="tabular-nums font-bold bg-slate-50">
              <tr>
                <td>جمع کل</td>
                <td>{toPersianDigits(report.categorySummaries.reduce((a, b) => a + b.count, 0))}</td>
                <td>{formatToman(report.totalConstructionPaid)}</td>
                <td>{formatToman(report.totalConstructionUnpaid)}</td>
                <td>{formatToman(report.totalConstructionAll)}</td>
                <td>۱۰۰٪</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Detailed Expenses & Transfers Tables */}
      {config.detailLevel === 'detailed' && (
        <>
          <div className="mb-4">
            <h2 className="text-sm font-bold text-[#0F2942] mb-2">۴. ریز هزینه‌های ساخت</h2>
            {config.expenses.length === 0 ? (
              <p className="text-xs text-slate-500">هزینه‌ای در این بازه ثبت نشده است.</p>
            ) : (
              <table className="print-table text-[10px]">
                <thead>
                  <tr>
                    <th className="w-8">ردیف</th>
                    <th className="w-20">تاریخ</th>
                    <th>عنوان آیتم</th>
                    <th>دسته</th>
                    <th>مبلغ (تومان)</th>
                    <th>پرداخت‌کننده</th>
                    <th>فروشنده / گیرنده</th>
                    <th>روش / چک</th>
                    <th>وضعیت</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {config.expenses.map((exp, idx) => (
                    <tr key={exp.id}>
                      <td>{toPersianDigits(idx + 1)}</td>
                      <td>{formatJalaliDisplay(exp.date)}</td>
                      <td>
                        <div className="font-medium">{exp.title}</div>
                        {exp.notes && <div className="text-[9px] text-slate-500">{exp.notes}</div>}
                      </td>
                      <td>{categoryMap.get(exp.categoryId) ?? '—'}</td>
                      <td className="font-semibold">{formatToman(exp.amount)}</td>
                      <td>{partnerMap.get(exp.payerPartnerId) ?? '—'}</td>
                      <td>{exp.payee || '—'}</td>
                      <td>
                        {PAYMENT_METHOD_LABELS[exp.paymentMethod]}
                        {exp.paymentMethod === 'check' && exp.checkNumber
                          ? ` (${toPersianDigits(exp.checkNumber)} - ${formatJalaliDisplay(exp.checkDueDate)})`
                          : ''}
                      </td>
                      <td className={exp.paymentStatus === 'paid' ? 'text-green-700' : 'text-red-700'}>
                        {PAYMENT_STATUS_LABELS[exp.paymentStatus]}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="tabular-nums font-bold bg-slate-50">
                  <tr>
                    <td colSpan={4}>
                      جمع کل ریز هزینه‌ها (پرداخت‌شده: {formatToman(expensesPaid)} | پرداخت‌نشده:{' '}
                      {formatToman(expensesUnpaid)})
                    </td>
                    <td colSpan={5}>{formatToman(expensesTotal, { withUnit: true })}</td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          {db.partnerTransfers.length > 0 && (
            <div className="mb-4 print-avoid-break">
              <h2 className="text-sm font-bold text-[#0F2942] mb-2">
                ۵. سابقه انتقال وجه و تسویه‌های بین شرکا
              </h2>
              <table className="print-table text-[10px]">
                <thead>
                  <tr>
                    <th>ردیف</th>
                    <th>تاریخ</th>
                    <th>پرداخت‌کننده</th>
                    <th>دریافت‌کننده</th>
                    <th>بابت</th>
                    <th>مبلغ (تومان)</th>
                    <th>شرح / پیگیری</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {db.partnerTransfers.map((tr, idx) => (
                    <tr key={tr.id}>
                      <td>{toPersianDigits(idx + 1)}</td>
                      <td>{formatJalaliDisplay(tr.date)}</td>
                      <td>{partnerMap.get(tr.fromPartnerId) ?? tr.fromPartnerId}</td>
                      <td>{partnerMap.get(tr.toPartnerId) ?? tr.toPartnerId}</td>
                      <td>{TRANSFER_PURPOSE_LABELS[tr.purpose]}</td>
                      <td className="font-semibold">{formatToman(tr.amount)}</td>
                      <td>{[tr.referenceNumber, tr.notes].filter(Boolean).join(' — ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Partner Signature Block */}
      <div className="mt-8 pt-4 border-t border-slate-300 grid grid-cols-2 gap-8 print-avoid-break">
        {db.partners.map((p) => (
          <div key={p.id} className="text-center">
            <div className="text-xs font-semibold text-[#0F2942]">{p.name}</div>
            <div className="text-[10px] text-slate-500 mt-1">تأیید و امضای شریک</div>
            <div className="h-10 border-b border-dashed border-slate-300 mx-8 mt-4" />
          </div>
        ))}
      </div>
    </div>
  );
}
