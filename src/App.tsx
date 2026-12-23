import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  LayoutDashboard,
  Menu,
  Plus,
  Settings,
  Table2,
  X,
} from 'lucide-react';
import type {
  AuditActionType,
  AuditEntityType,
  AuditLogEntry,
  Expense,
  ExpenseCategory,
  LandInfo,
  LandShareTransfer,
  Partner,
  ProjectDatabase,
  ProjectInfo,
  SharePeriod,
} from './types/models';
import {
  calculateProjectFinancials,
  createBlankProjectDatabase,
  createInitialSeedDatabase,
} from './engine/accounting';
import {
  loadEmergencySnapshot,
  loadProjectDatabase,
  saveEmergencySnapshot,
  saveProjectDatabase,
} from './storage/storageAdapter';
import { formatToman, generateId } from './utils/format';
import { formatJalaliDisplay, getTodayJalali } from './utils/jalali';
import { DashboardReportsView } from './components/DashboardReportsView';
import { ExpensesGridView } from './components/ExpensesGridView';
import { SettingsView } from './components/SettingsView';
import { PrintReportView, type PrintReportConfig } from './components/PrintReportView';

type MainSection = 'dashboard' | 'expenses' | 'settings';

function appendAudit(
  db: ProjectDatabase,
  entityType: AuditEntityType,
  action: AuditActionType,
  summary: string,
  before?: unknown,
  after?: unknown
): AuditLogEntry[] {
  const entry: AuditLogEntry = {
    id: generateId('log'),
    timestamp: new Date().toISOString(),
    jalaliDate: getTodayJalali(),
    entityType,
    action,
    summary,
    before,
    after,
  };
  // Keep latest 500 audit log entries for fast offline storage
  return [...db.auditLogs.slice(-499), entry];
}

export default function App() {
  const [db, setDb] = useState<ProjectDatabase | null>(null);
  const [activeSection, setActiveSection] = useState<MainSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [printConfig, setPrintConfig] = useState<PrintReportConfig | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Initial offline load (IndexedDB or Electron SQLite)
  useEffect(() => {
    let mounted = true;
    loadProjectDatabase().then((loaded) => {
      if (mounted) setDb(loaded);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Mutate database atomically & persist offline automatically
  const commitDatabase = useCallback(
    (updater: (prev: ProjectDatabase) => ProjectDatabase, feedbackMsg?: string) => {
      setDb((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        saveProjectDatabase(next).catch(() => {
          showToast('خطا در ذخیره‌سازی محلی؛ لطفاً فایل پشتیبان تهیه کنید.');
        });
        return next;
      });
      if (feedbackMsg) showToast(feedbackMsg);
    },
    [showToast]
  );

  const fullReport = useMemo(() => {
    if (!db) return null;
    return calculateProjectFinancials(db);
  }, [db]);

  // Trigger native browser / Electron A4 PDF print after rendering dedicated PrintReportView
  const handleTriggerPrint = useCallback((config: PrintReportConfig) => {
    setPrintConfig(config);
    setTimeout(() => {
      window.print();
    }, 120);
  }, []);

  // --- Domain Handlers ---
  const handleAddExpense = useCallback(
    (expense: Expense) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          expenses: [...prev.expenses, expense],
          auditLogs: appendAudit(
            prev,
            'expense',
            'create',
            `ثبت هزینه «${expense.title}» به مبلغ ${formatToman(expense.amount, { withUnit: true })}`,
            undefined,
            expense
          ),
        }),
        'هزینه جدید ثبت و ذخیره شد.'
      );
    },
    [commitDatabase]
  );

  const handleAddExpensesBatch = useCallback(
    (expenses: Expense[]) => {
      const total = expenses.reduce((s, e) => s + e.amount, 0);
      commitDatabase(
        (prev) => ({
          ...prev,
          expenses: [...prev.expenses, ...expenses],
          auditLogs: appendAudit(
            prev,
            'expense',
            'create',
            `ورود گروهی ${expenses.length} ردیف هزینه از Excel به جمع ${formatToman(total, {
              withUnit: true,
            })}`
          ),
        }),
        `${expenses.length} ردیف هزینه وارد و ذخیره شد.`
      );
    },
    [commitDatabase]
  );

  const handleUpdateExpense = useCallback(
    (updated: Expense) => {
      commitDatabase((prev) => {
        const old = prev.expenses.find((e) => e.id === updated.id);
        return {
          ...prev,
          expenses: prev.expenses.map((e) => (e.id === updated.id ? updated : e)),
          auditLogs: appendAudit(
            prev,
            'expense',
            'update',
            `ویرایش هزینه «${updated.title}» (${formatToman(updated.amount, { withUnit: true })})`,
            old,
            updated
          ),
        };
      });
    },
    [commitDatabase]
  );

  const handleDeleteExpense = useCallback(
    (id: string) => {
      commitDatabase(
        (prev) => {
          const target = prev.expenses.find((e) => e.id === id);
          return {
            ...prev,
            expenses: prev.expenses.filter((e) => e.id !== id),
            auditLogs: appendAudit(
              prev,
              'expense',
              'delete',
              `حذف هزینه «${target?.title ?? id}» (${formatToman(target?.amount ?? 0, {
                withUnit: true,
              })})`,
              target
            ),
          };
        },
        'ردیف هزینه حذف شد و محاسبات به‌روزرسانی گردید.'
      );
    },
    [commitDatabase]
  );

  const handleMarkCheckPaid = useCallback(
    (expenseId: string) => {
      commitDatabase(
        (prev) => {
          const target = prev.expenses.find((e) => e.id === expenseId);
          if (!target) return prev;
          const updated: Expense = {
            ...target,
            paymentStatus: 'paid',
            updatedAt: new Date().toISOString(),
          };
          return {
            ...prev,
            expenses: prev.expenses.map((e) => (e.id === expenseId ? updated : e)),
            auditLogs: appendAudit(
              prev,
              'expense',
              'update',
              `تغییر وضعیت چک شماره ${target.checkNumber || '—'} («${target.title}») به پرداخت‌شده`,
              target,
              updated
            ),
          };
        },
        'چک به‌عنوان پرداخت‌شده ثبت شد و تراز شرکا به‌روزرسانی گردید.'
      );
    },
    [commitDatabase]
  );

  const handleUpdateProject = useCallback(
    (project: ProjectInfo) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          project,
          auditLogs: appendAudit(
            prev,
            'project',
            'update',
            `به‌روزرسانی مشخصات پروژه «${project.name}»`
          ),
        }),
        'اطلاعات پروژه ذخیره شد.'
      );
    },
    [commitDatabase]
  );

  const handleUpdateLand = useCallback(
    (land: LandInfo) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          land,
          auditLogs: appendAudit(
            prev,
            'land',
            'update',
            `به‌روزرسانی اطلاعات زمین (ارزش توافق‌شده: ${formatToman(land.totalAgreedValue, {
              withUnit: true,
            })})`,
            prev.land,
            land
          ),
        }),
        'اطلاعات زمین به‌روزرسانی شد.'
      );
    },
    [commitDatabase]
  );

  const handleAddLandTransfer = useCallback(
    (transfer: LandShareTransfer) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          landShareTransfers: [...prev.landShareTransfers, transfer],
          auditLogs: appendAudit(
            prev,
            'land_transfer',
            'create',
            `ثبت معامله انتقال سهم زمین به مبلغ ${formatToman(transfer.agreedAmount, {
              withUnit: true,
            })}`,
            undefined,
            transfer
          ),
        }),
        'معامله انتقال سهم زمین ثبت شد.'
      );
    },
    [commitDatabase]
  );

  const handleUpdateLandTransfer = useCallback(
    (updated: LandShareTransfer) => {
      commitDatabase(
        (prev) => {
          const old = prev.landShareTransfers.find((t) => t.id === updated.id);
          return {
            ...prev,
            landShareTransfers: prev.landShareTransfers.map((t) =>
              t.id === updated.id ? updated : t
            ),
            auditLogs: appendAudit(
              prev,
              'land_transfer',
              'update',
              `ویرایش معامله انتقال سهم زمین (${formatToman(updated.agreedAmount, {
                withUnit: true,
              })})`,
              old,
              updated
            ),
          };
        },
        'معامله انتقال سهم زمین ویرایش شد و محاسبات به‌روزرسانی گردید.'
      );
    },
    [commitDatabase]
  );

  const handleDeleteLandTransfer = useCallback(
    (id: string) => {
      commitDatabase(
        (prev) => {
          const target = prev.landShareTransfers.find((t) => t.id === id);
          return {
            ...prev,
            landShareTransfers: prev.landShareTransfers.filter((t) => t.id !== id),
            auditLogs: appendAudit(
              prev,
              'land_transfer',
              'delete',
              `حذف معامله انتقال سهم زمین (${formatToman(target?.agreedAmount ?? 0, {
                withUnit: true,
              })})`,
              target
            ),
          };
        },
        'معامله انتقال سهم زمین حذف شد.'
      );
    },
    [commitDatabase]
  );

  const handleAddPartner = useCallback(
    (partner: Partner) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          partners: [...prev.partners, partner],
          land: {
            ...prev.land,
            initialOwnershipShares: {
              ...prev.land.initialOwnershipShares,
              [partner.id]: 0,
            },
            externalPayments: {
              ...prev.land.externalPayments,
              [partner.id]: 0,
            },
          },
          auditLogs: appendAudit(prev, 'partner', 'create', `افزودن شریک جدید «${partner.name}»`),
        }),
        `شریک «${partner.name}» اضافه شد.`
      );
    },
    [commitDatabase]
  );

  const handleUpdatePartner = useCallback(
    (partner: Partner) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          partners: prev.partners.map((p) => (p.id === partner.id ? partner : p)),
          auditLogs: appendAudit(
            prev,
            'partner',
            'update',
            `ویرایش اطلاعات شریک «${partner.name}» (${partner.active ? 'فعال' : 'غیرفعال'})`
          ),
        }),
        'اطلاعات شریک به‌روزرسانی شد.'
      );
    },
    [commitDatabase]
  );

  const handleAddSharePeriod = useCallback(
    (period: SharePeriod) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          sharePeriods: [...prev.sharePeriods, period],
          auditLogs: appendAudit(
            prev,
            'share_period',
            'create',
            `ثبت بازه جدید درصد مشارکت از تاریخ ${formatJalaliDisplay(period.effectiveDate)}`,
            undefined,
            period
          ),
        }),
        'بازه جدید درصد مشارکت ثبت شد.'
      );
    },
    [commitDatabase]
  );

  const handleUpdateSharePeriod = useCallback(
    (updated: SharePeriod) => {
      commitDatabase(
        (prev) => {
          const old = prev.sharePeriods.find((sp) => sp.id === updated.id);
          return {
            ...prev,
            sharePeriods: prev.sharePeriods.map((sp) => (sp.id === updated.id ? updated : sp)),
            auditLogs: appendAudit(
              prev,
              'share_period',
              'update',
              `ویرایش بازه درصد مشارکت (تاریخ مؤثر: ${formatJalaliDisplay(updated.effectiveDate)})`,
              old,
              updated
            ),
          };
        },
        'بازه درصد مشارکت ویرایش شد و محاسبات به‌روزرسانی گردید.'
      );
    },
    [commitDatabase]
  );

  const handleDeleteSharePeriod = useCallback(
    (id: string) => {
      commitDatabase(
        (prev) => {
          if (prev.sharePeriods.length <= 1) return prev;
          const target = prev.sharePeriods.find((sp) => sp.id === id);
          if (!target) return prev;
          return {
            ...prev,
            sharePeriods: prev.sharePeriods.filter((sp) => sp.id !== id),
            auditLogs: appendAudit(
              prev,
              'share_period',
              'delete',
              `حذف بازه درصد مشارکت با تاریخ مؤثر ${formatJalaliDisplay(target.effectiveDate)}`,
              target
            ),
          };
        },
        'بازه درصد مشارکت حذف شد و محاسبات بر اساس بازه‌های باقی‌مانده به‌روزرسانی گردید.'
      );
    },
    [commitDatabase]
  );

  const handleAddCategory = useCallback(
    (category: ExpenseCategory) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          categories: [...prev.categories, category],
          auditLogs: appendAudit(
            prev,
            'category',
            'create',
            `افزودن دسته هزینه جدید «${category.name}»`
          ),
        }),
        `دسته «${category.name}» اضافه شد.`
      );
    },
    [commitDatabase]
  );

  const handleUpdateCategory = useCallback(
    (category: ExpenseCategory) => {
      commitDatabase(
        (prev) => ({
          ...prev,
          categories: prev.categories.map((c) => (c.id === category.id ? category : c)),
          auditLogs: appendAudit(
            prev,
            'category',
            'update',
            `ویرایش دسته هزینه «${category.name}» (${category.active ? 'فعال' : 'غیرفعال'})`
          ),
        }),
        'دسته‌بندی به‌روزرسانی شد.'
      );
    },
    [commitDatabase]
  );

  const handleRestoreBackup = useCallback(
    async (newDb: ProjectDatabase, summary: string) => {
      if (db) {
        await saveEmergencySnapshot(db);
      }
      const restored: ProjectDatabase = {
        ...newDb,
        auditLogs: appendAudit(newDb, 'backup', 'restore', summary),
      };
      await saveProjectDatabase(restored);
      setDb(restored);
      setSettingsVersion((v) => v + 1);
      showToast('فایل پشتیبان با موفقیت بازیابی شد.');
    },
    [db, showToast]
  );

  const handleRestoreEmergency = useCallback(async (): Promise<boolean> => {
    const snap = await loadEmergencySnapshot();
    if (!snap) return false;
    await saveProjectDatabase(snap);
    setDb(snap);
    setSettingsVersion((v) => v + 1);
    showToast('اطلاعات از اسنپ‌شات اضطراری بازگردانده شد.');
    return true;
  }, [showToast]);

  const handleResetBlankProject = useCallback(() => {
    if (db) saveEmergencySnapshot(db).catch(() => {});
    const blank = createBlankProjectDatabase();
    blank.auditLogs = [
      {
        ...blank.auditLogs[0],
        summary: 'پاک کردن دیتای نمونه و ایجاد پروژه خام جدید',
      },
    ];
    saveProjectDatabase(blank).catch(() => {});
    setDb(blank);
    setSettingsVersion((v) => v + 1);
    setActiveSection('settings');
    showToast('دیتای نمونه پاک شد و پروژه خام برای ثبت اطلاعات شما آماده است.');
  }, [db, showToast]);

  const handleLoadSampleProject = useCallback(() => {
    if (db) saveEmergencySnapshot(db).catch(() => {});
    const sample = createInitialSeedDatabase();
    saveProjectDatabase(sample).catch(() => {});
    setDb(sample);
    setSettingsVersion((v) => v + 1);
    setActiveSection('dashboard');
    showToast('پروژه نمونه با سناریوی واقعی زمین و ساخت بارگذاری شد.');
  }, [db, showToast]);

  if (!db || !fullReport) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-sm text-slate-600">
        در حال بارگذاری اطلاعات مالی پروژه...
      </div>
    );
  }

  const navItems: Array<{ id: MainSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'داشبورد و گزارش‌ها', icon: LayoutDashboard },
    { id: 'expenses', label: 'هزینه‌ها', icon: Table2 },
    { id: 'settings', label: 'تنظیمات و اطلاعات پایه', icon: Settings },
  ];

  const sectionTitle =
    activeSection === 'dashboard'
      ? 'داشبورد و گزارش‌های مالی'
      : activeSection === 'expenses'
        ? 'دفتر جدولی هزینه‌های ساخت'
        : 'تنظیمات و اطلاعات پایه پروژه';

  return (
    <>
      <div className="no-print min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
        {/* Desktop RTL Right Sidebar (240px) */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-[#0F2942] text-white border-l border-[#173A5C] sticky top-0 h-screen">
          <div className="px-5 py-5 border-b border-white/10">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-5 h-5 text-[#2DD4BF] shrink-0" />
              <span className="text-base font-bold tracking-tight whitespace-nowrap">
                حساب ساختمان
              </span>
            </div>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1">
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeSection === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveSection(id)}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white/12 text-white font-semibold'
                      : 'text-slate-300 hover:bg-white/6 hover:text-white'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#2DD4BF]' : ''}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Quiet Project Footer Context */}
          <div className="px-5 py-4 border-t border-white/10 text-xs text-slate-300 space-y-1">
            <div className="font-medium text-white truncate" title={db.project.name}>
              {db.project.name}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              امروز: {formatJalaliDisplay(getTodayJalali())}
            </div>
          </div>
        </aside>

        {/* Mobile Slide-Over Sidebar */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-50 w-64 max-w-[80vw] bg-[#0F2942] text-white flex flex-col h-full">
              <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
                <span className="text-base font-bold">حساب ساختمان</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 px-3 py-4 space-y-1">
                {navItems.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveSection(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm rounded-lg ${
                      activeSection === id
                        ? 'bg-white/12 text-white font-semibold'
                        : 'text-slate-300 hover:bg-white/6'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>
            </aside>
          </div>
        )}

        {/* Main Workspace Viewport */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Clean Top Bar */}
          <header className="bg-white border-b border-slate-200 px-4 lg:px-8 py-3.5 flex items-center justify-between gap-6 sticky top-0 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 text-slate-600 hover:text-[#0F2942] cursor-pointer"
                aria-label="منو"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-400 hidden sm:inline truncate max-w-[220px]">
                  {db.project.name}
                </span>
                <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
                  /
                </span>
                <h1 className="font-bold text-[#0F2942] whitespace-nowrap">{sectionTitle}</h1>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {activeSection !== 'expenses' && (
                <button
                  type="button"
                  onClick={() => setActiveSection('expenses')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  ثبت هزینه جدید
                </button>
              )}
            </div>
          </header>

          {/* Main Content Area */}
          <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
            {activeSection === 'dashboard' && (
              <DashboardReportsView
                db={db}
                fullReport={fullReport}
                onMarkCheckPaid={handleMarkCheckPaid}
                onTriggerPrint={handleTriggerPrint}
              />
            )}

            {activeSection === 'expenses' && (
              <ExpensesGridView
                db={db}
                onAddExpense={handleAddExpense}
                onAddExpensesBatch={handleAddExpensesBatch}
                onUpdateExpense={handleUpdateExpense}
                onDeleteExpense={handleDeleteExpense}
              />
            )}

            {activeSection === 'settings' && (
              <SettingsView
                key={settingsVersion}
                db={db}
                onUpdateProject={handleUpdateProject}
                onUpdateLand={handleUpdateLand}
                onAddLandTransfer={handleAddLandTransfer}
                onUpdateLandTransfer={handleUpdateLandTransfer}
                onDeleteLandTransfer={handleDeleteLandTransfer}
                onAddPartner={handleAddPartner}
                onUpdatePartner={handleUpdatePartner}
                onAddSharePeriod={handleAddSharePeriod}
                onUpdateSharePeriod={handleUpdateSharePeriod}
                onDeleteSharePeriod={handleDeleteSharePeriod}
                onAddCategory={handleAddCategory}
                onUpdateCategory={handleUpdateCategory}
                onRestoreBackup={handleRestoreBackup}
                onRestoreEmergency={handleRestoreEmergency}
                onResetBlankProject={handleResetBlankProject}
                onLoadSampleProject={handleLoadSampleProject}
              />
            )}
          </main>
        </div>

        {/* Clean Non-Blocking Feedback Toast */}
        {toast && (
          <div className="fixed bottom-5 left-5 z-50 bg-[#0F2942] text-white text-xs font-medium px-4 py-2.5 rounded-lg shadow-lg">
            {toast}
          </div>
        )}
      </div>

      {/* Dedicated A4 Print / PDF Document View (Hidden on Screen, Active on Print) */}
      {printConfig && <PrintReportView db={db} report={fullReport} config={printConfig} />}
    </>
  );
}
