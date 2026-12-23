import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { ProjectDatabase } from '../types/models';
import { APP_VERSION, GITHUB_RELEASES_PAGE_URL } from '../version';
import {
  desktopDownloadAndInstallUpdate,
  desktopOpenExternalUrl,
  getDesktopAppInfo,
  isTauriDesktopRuntime,
  saveEmergencySnapshot,
  subscribeDesktopUpdateProgress,
  type DesktopAppInfo,
} from '../storage/storageAdapter';
import {
  checkForAppUpdate,
  formatBytesMb,
  isSafeGitHubReleaseUrl,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
} from '../utils/updater';
import { toPersianDigits } from '../utils/jalali';

interface UpdateSettingsPanelProps {
  db: ProjectDatabase;
}

export function UpdateSettingsPanel({ db }: UpdateSettingsPanelProps) {
  const [desktopInfo, setDesktopInfo] = useState<DesktopAppInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [checkError, setCheckError] = useState('');

  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [installError, setInstallError] = useState('');
  const [installStatusMsg, setInstallStatusMsg] = useState('');

  useEffect(() => {
    let mounted = true;
    getDesktopAppInfo()
      .then((info) => {
        if (mounted && info) setDesktopInfo(info);
      })
      .catch(() => {
        // Ignore info lookup errors
      });

    const unsubscribe = subscribeDesktopUpdateProgress((p) => {
      if (mounted) setProgress(p);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const currentVersion = desktopInfo?.version || APP_VERSION;
  const isWindowsDesktop = Boolean(
    isTauriDesktopRuntime() &&
      desktopInfo &&
      (desktopInfo.platform === 'windows' || desktopInfo.platform === 'win32')
  );

  const runtimeLabel = desktopInfo
    ? desktopInfo.isPortable
      ? 'نسخه پرتابل ویندوز (Tauri Desktop)'
      : 'نسخه نصبی ویندوز (Tauri Desktop)'
    : 'نسخه وب / HTML آفلاین';

  const handleCheckUpdate = async () => {
    setChecking(true);
    setCheckError('');
    setInstallError('');
    setInstallStatusMsg('');
    try {
      const result = await checkForAppUpdate();
      setUpdateResult(result);
    } catch (err) {
      setUpdateResult(null);
      setCheckError(
        err instanceof Error
          ? err.message
          : 'بررسی نسخه جدید ناموفق بود. لطفاً اتصال اینترنت خود را بررسی کنید.'
      );
    } finally {
      setChecking(false);
    }
  };

  const primaryInstallerAsset = updateResult?.setupExeAsset ?? updateResult?.msiAsset ?? null;

  const handleInstallWindowsUpdate = async () => {
    if (!primaryInstallerAsset || !isTauriDesktopRuntime()) return;
    setInstalling(true);
    setInstallError('');
    setInstallStatusMsg('');
    setProgress({
      phase: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: primaryInstallerAsset.size,
    });

    try {
      // Save an automatic pre-update safety snapshot before launching installer
      await saveEmergencySnapshot(db).catch(() => {});

      const res = await desktopDownloadAndInstallUpdate({
        downloadUrl: primaryInstallerAsset.downloadUrl,
        fileName: primaryInstallerAsset.name,
        expectedSize: primaryInstallerAsset.size,
      });

      if (!res.ok) {
        setInstallError(res.error || 'خطا در دریافت یا اجرای فایل نصب بروزرسانی.');
        setInstalling(false);
        setProgress(null);
        return;
      }

      setInstallStatusMsg(
        'فایل بروزرسانی دریافت و اجرا شد. برنامه تا چند لحظه دیگر بسته می‌شود تا نسخه جدید بدون حذف اطلاعات قبلی جایگزین گردد.'
      );
    } catch (err) {
      setInstallError(
        err instanceof Error ? err.message : 'خطا در اجرای فرآیند بروزرسانی.'
      );
      setInstalling(false);
      setProgress(null);
    }
  };

  const handleOpenExternal = (url: string) => {
    if (!isSafeGitHubReleaseUrl(url)) return;
    desktopOpenExternalUrl(url).catch(() => {});
  };

  const formatPublishedDate = (iso: string): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('fa-IR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  return (
    <div className="space-y-5">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <div>
            <h2 className="text-base font-bold text-[#0F2942]">بروزرسانی نرم‌افزار</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              بررسی انتشار نسخه جدید و نصب مستقیم روی ویندوز بدون نیاز به حذف نسخه قبلی یا از دست
              رفتن داده‌ها
            </p>
          </div>
          <button
            type="button"
            disabled={checking || installing}
            onClick={handleCheckUpdate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2942] hover:bg-[#173A5C] disabled:bg-slate-400 rounded-lg transition-colors cursor-pointer"
          >
            {checking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {checking ? 'در حال بررسی نسخه جدید...' : 'بررسی بروزرسانی'}
          </button>
        </div>

        {/* Current Version & Upgrade Safety Summary */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5">
            <div className="text-slate-500">نسخه فعلی نصب‌شده</div>
            <div className="text-base font-bold text-[#0F2942] mt-1 tabular-nums" dir="ltr">
              v{currentVersion}
            </div>
          </div>

          <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5">
            <div className="text-slate-500">محیط اجرای فعلی</div>
            <div className="font-semibold text-[#0F2942] mt-1">{runtimeLabel}</div>
          </div>

          <div className="bg-teal-50/60 border border-teal-200/80 rounded-lg p-3.5 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0D9488] shrink-0 mt-0.5" />
            <div className="text-[#0F2942] leading-relaxed">
              <div className="font-semibold">حفظ کامل اطلاعات هنگام آپدیت</div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                پایگاه داده پروژه جدا از فایل‌های برنامه نگهداری می‌شود و نصب نسخه جدید بدون حذف
                اطلاعات قبلی انجام می‌گردد.
              </p>
            </div>
          </div>
        </div>

        {/* Check Error */}
        {checkError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-[#991B1B]">
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">خطا در بررسی بروزرسانی</div>
              <p>{checkError}</p>
            </div>
          </div>
        )}

        {/* Up-to-date State */}
        {updateResult && !updateResult.hasUpdate && (
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-[#0F2942] text-sm">
                  نسخه فعلی شما به‌روز است
                </div>
                <p className="text-slate-600">
                  آخرین نسخه منتشرشده{' '}
                  <strong className="text-[#0F2942]" dir="ltr">
                    v{updateResult.latestVersion}
                  </strong>{' '}
                  است که هم‌اکنون در حال استفاده از آن هستید.
                  {updateResult.publishedAt && (
                    <span> (تاریخ انتشار: {formatPublishedDate(updateResult.publishedAt)})</span>
                  )}
                </p>
              </div>
            </div>
            {isSafeGitHubReleaseUrl(updateResult.releaseUrl) &&
              (desktopInfo ? (
                <button
                  type="button"
                  onClick={() => handleOpenExternal(updateResult.releaseUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  مشاهده صفحه انتشار
                </button>
              ) : (
                <a
                  href={updateResult.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  مشاهده صفحه انتشار
                </a>
              ))}
          </div>
        )}

        {/* New Update Available Card */}
        {updateResult && updateResult.hasUpdate && (
          <div className="bg-sky-50/60 border border-sky-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-[#0F2942]">
                    نسخه جدید آماده نصب است:
                  </span>
                  <span
                    className="px-2 py-0.5 text-xs font-bold bg-[#0D9488] text-white rounded tabular-nums"
                    dir="ltr"
                  >
                    v{updateResult.latestVersion}
                  </span>
                  {updateResult.publishedAt && (
                    <span className="text-[11px] text-slate-500">
                      منتشرشده در {formatPublishedDate(updateResult.publishedAt)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600">
                  در ویندوز نیازی به حذف نسخه قبلی نیست؛ نصب‌کننده به‌طور خودکار نسخه فعلی را
                  بروزرسانی کرده و تمام اطلاعات مالی شما را حفظ می‌کند.
                </p>
              </div>

              {isWindowsDesktop && primaryInstallerAsset && (
                <button
                  type="button"
                  disabled={installing}
                  onClick={handleInstallWindowsUpdate}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#0D9488] hover:bg-[#0F766E] disabled:bg-slate-400 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  {installing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {installing
                    ? 'در حال دریافت و آماده‌سازی نصب...'
                    : `نصب بروزرسانی (${formatBytesMb(primaryInstallerAsset.size)})`}
                </button>
              )}
            </div>

            {/* Download & Install Progress Bar (Windows Tauri) */}
            {installing && progress && (
              <div className="bg-white border border-sky-200 rounded-lg p-3.5 space-y-2 text-xs tabular-nums">
                <div className="flex items-center justify-between text-[#0F2942] font-medium">
                  <span>
                    {progress.phase === 'downloading'
                      ? 'در حال دریافت فایل نصبی بروزرسانی...'
                      : progress.phase === 'verifying'
                        ? 'در حال بررسی صحت فایل دریافت‌شده...'
                        : 'در حال اجرای نصب‌کننده و بستن نسخه فعلی...'}
                  </span>
                  <span>{toPersianDigits(progress.percent)}٪</span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0D9488] transition-all duration-200"
                    style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
                  />
                </div>
                {progress.totalBytes > 0 && (
                  <div className="text-[11px] text-slate-500">
                    دریافت‌شده: {formatBytesMb(progress.downloadedBytes)} از{' '}
                    {formatBytesMb(progress.totalBytes)}
                  </div>
                )}
              </div>
            )}

            {installStatusMsg && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 font-medium">
                {installStatusMsg}
              </div>
            )}

            {installError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-[#991B1B] font-medium">
                {installError}
              </div>
            )}

            {/* Release Notes (Plain Text, Safe JSX) */}
            {updateResult.notes && (
              <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-1.5">
                <div className="text-xs font-semibold text-[#0F2942]">شرح تغییرات این نسخه</div>
                <div className="text-xs text-slate-600 leading-6 whitespace-pre-line max-h-48 overflow-y-auto">
                  {updateResult.notes}
                </div>
              </div>
            )}

            {/* Direct Download Options (Primary for Web/HTML, Secondary Fallback for Desktop) */}
            <div className="pt-2 border-t border-sky-200/80 space-y-2">
              <div className="text-[11px] font-medium text-slate-600">
                {isWindowsDesktop
                  ? 'دریافت دستی فایل‌های این نسخه (در صورت نیاز):'
                  : 'فایل نسخه جدید را دریافت و اجرا کنید (در ویندوز بدون نیاز به حذف نسخه قبلی روی آن نصب می‌شود):'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {updateResult.setupExeAsset &&
                  (desktopInfo ? (
                    <button
                      type="button"
                      onClick={() => handleOpenExternal(updateResult.setupExeAsset!.downloadUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[#0D9488]" />
                      نسخه نصبی EXE ویندوز ({formatBytesMb(updateResult.setupExeAsset.size)})
                    </button>
                  ) : (
                    <a
                      href={updateResult.setupExeAsset.downloadUrl}
                      download={updateResult.setupExeAsset.name}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      دانلود و نصب نسخه ویندوز ({formatBytesMb(updateResult.setupExeAsset.size)})
                    </a>
                  ))}

                {updateResult.msiAsset &&
                  (desktopInfo ? (
                    <button
                      type="button"
                      onClick={() => handleOpenExternal(updateResult.msiAsset!.downloadUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      بسته نصب MSI ویندوز ({formatBytesMb(updateResult.msiAsset.size)})
                    </button>
                  ) : (
                    <a
                      href={updateResult.msiAsset.downloadUrl}
                      download={updateResult.msiAsset.name}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      بسته نصب MSI ویندوز ({formatBytesMb(updateResult.msiAsset.size)})
                    </a>
                  ))}

                {updateResult.portableExeAsset &&
                  (desktopInfo ? (
                    <button
                      type="button"
                      onClick={() => handleOpenExternal(updateResult.portableExeAsset!.downloadUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      نسخه پرتابل ویندوز ({formatBytesMb(updateResult.portableExeAsset.size)})
                    </button>
                  ) : (
                    <a
                      href={updateResult.portableExeAsset.downloadUrl}
                      download={updateResult.portableExeAsset.name}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      نسخه پرتابل ویندوز ({formatBytesMb(updateResult.portableExeAsset.size)})
                    </a>
                  ))}

                {updateResult.singleFileHtmlAsset &&
                  (desktopInfo ? (
                    <button
                      type="button"
                      onClick={() =>
                        handleOpenExternal(updateResult.singleFileHtmlAsset!.downloadUrl)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      نسخه آفلاین HTML ({formatBytesMb(updateResult.singleFileHtmlAsset.size)})
                    </button>
                  ) : (
                    <a
                      href={updateResult.singleFileHtmlAsset.downloadUrl}
                      download={updateResult.singleFileHtmlAsset.name}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F2942] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      نسخه آفلاین HTML ({formatBytesMb(updateResult.singleFileHtmlAsset.size)})
                    </a>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Quiet Footer Link to Official Releases */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>منبع بروزرسانی: صفحه رسمی انتشارهای حساب ساختمان در GitHub</span>
          {desktopInfo ? (
            <button
              type="button"
              onClick={() => handleOpenExternal(GITHUB_RELEASES_PAGE_URL)}
              className="inline-flex items-center gap-1 text-[#0F2942] hover:text-[#0D9488] font-medium cursor-pointer"
            >
              مشاهده تمام نسخه‌ها
              <ExternalLink className="w-3 h-3" />
            </button>
          ) : (
            <a
              href={GITHUB_RELEASES_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#0F2942] hover:text-[#0D9488] font-medium"
            >
              مشاهده تمام نسخه‌ها
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </section>
    </div>
  );
}
