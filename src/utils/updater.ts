import {
  APP_VERSION,
  GITHUB_LATEST_RELEASE_API,
  GITHUB_REPO_SLUG,
} from '../version';
import { desktopCheckForUpdates } from '../storage/storageAdapter';
import { toEnglishDigits, toPersianDigits } from './jalali';

export interface ReleaseAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseUrl: string;
  publishedAt: string;
  notes: string;
  setupExeAsset: ReleaseAssetInfo | null;
  msiAsset: ReleaseAssetInfo | null;
  portableExeAsset: ReleaseAssetInfo | null;
  singleFileHtmlAsset: ReleaseAssetInfo | null;
}

export interface UpdateDownloadProgress {
  phase: 'downloading' | 'verifying' | 'launching';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = toEnglishDigits(String(raw ?? ''))
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0];
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function isSafeGitHubReleaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname !== 'github.com') return false;
    return parsed.pathname.startsWith(`/${GITHUB_REPO_SLUG}/releases/`);
  } catch {
    return false;
  }
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ مگابایت';
  const mb = bytes / (1024 * 1024);
  const formatted = mb >= 10 ? mb.toFixed(1) : mb.toFixed(2);
  return `${toPersianDigits(formatted.replace('.', '٫'))} مگابایت`;
}

interface RawGitHubAsset {
  name?: unknown;
  size?: unknown;
  browser_download_url?: unknown;
}

interface RawGitHubRelease {
  tag_name?: unknown;
  name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  body?: unknown;
  assets?: unknown;
}

function toVerifiedAsset(raw: RawGitHubAsset): ReleaseAssetInfo | null {
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const size = typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : 0;
  const downloadUrl =
    typeof raw.browser_download_url === 'string' ? raw.browser_download_url.trim() : '';
  if (!name || !isSafeGitHubReleaseUrl(downloadUrl)) return null;
  return { name, size, downloadUrl };
}

export function parseLatestReleasePayload(
  payload: unknown,
  currentVersion: string
): UpdateCheckResult {
  const data = (payload && typeof payload === 'object' ? payload : {}) as RawGitHubRelease;
  const rawTag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
  const normalizedLatest = rawTag.replace(/^v/i, '');
  const normalizedCurrent = currentVersion.replace(/^v/i, '');

  if (!parseSemver(normalizedLatest)) {
    throw new Error('پاسخ دریافتی از سرور انتشار دارای شماره نسخه معتبر نیست.');
  }

  const rawAssets = Array.isArray(data.assets) ? (data.assets as RawGitHubAsset[]) : [];
  const verifiedAssets = rawAssets
    .map(toVerifiedAsset)
    .filter((a): a is ReleaseAssetInfo => a !== null);

  const setupExeAsset =
    verifiedAssets.find((a) => /setup.*\.exe$/i.test(a.name)) ??
    verifiedAssets.find((a) => /\.exe$/i.test(a.name) && !/portable/i.test(a.name)) ??
    null;

  const msiAsset =
    verifiedAssets.find((a) => /\.msi$/i.test(a.name)) ?? null;

  const portableExeAsset =
    verifiedAssets.find((a) => /portable.*\.exe$/i.test(a.name)) ?? null;

  const singleFileHtmlAsset =
    verifiedAssets.find((a) => /\.html$/i.test(a.name)) ?? null;

  const rawHtmlUrl = typeof data.html_url === 'string' ? data.html_url.trim() : '';
  const releaseUrl = isSafeGitHubReleaseUrl(rawHtmlUrl)
    ? rawHtmlUrl
    : `https://github.com/${GITHUB_REPO_SLUG}/releases/tag/v${normalizedLatest}`;

  return {
    currentVersion: normalizedCurrent,
    latestVersion: normalizedLatest,
    hasUpdate: compareSemver(normalizedLatest, normalizedCurrent) > 0,
    releaseName:
      typeof data.name === 'string' && data.name.trim()
        ? data.name.trim()
        : `نسخه ${normalizedLatest}`,
    releaseUrl,
    publishedAt: typeof data.published_at === 'string' ? data.published_at : '',
    notes: typeof data.body === 'string' ? data.body.trim() : '',
    setupExeAsset,
    msiAsset,
    portableExeAsset,
    singleFileHtmlAsset,
  };
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  // Prefer Tauri native backend check when running in Windows Desktop app
  const desktopRes = await desktopCheckForUpdates();
  if (desktopRes !== null) {
    if (!desktopRes.ok || !desktopRes.release) {
      throw new Error(
        desktopRes.error || 'بررسی بروزرسانی ناموفق بود. اتصال اینترنت خود را بررسی کنید.'
      );
    }
    return parseLatestReleasePayload(desktopRes.release, desktopRes.currentVersion || APP_VERSION);
  }

  // Fallback for browser / standalone single-file HTML runtime
  const response = await fetch(GITHUB_LATEST_RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error('هنوز نسخه منتشرشده‌ای در مخزن یافت نشد.');
    }
    if (response.status === 403) {
      throw new Error('محدودیت موقت درخواست به GitHub رخ داده است؛ چند دقیقه بعد دوباره تلاش کنید.');
    }
    throw new Error(`خطا در دریافت اطلاعات نسخه جدید (کد ${toPersianDigits(response.status)}).`);
  }

  const json: unknown = await response.json();
  return parseLatestReleasePayload(json, APP_VERSION);
}
