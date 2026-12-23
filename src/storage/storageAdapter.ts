import type { ProjectDatabase } from '../types/models';
import { createInitialSeedDatabase } from '../engine/accounting';

const IDB_NAME = 'HesabSakhtemanDB';
const IDB_VERSION = 1;
const IDB_STORE = 'state';
const MAIN_KEY = 'active_project_v1';
const EMERGENCY_BACKUP_KEY = 'emergency_pre_restore_v1';
const LS_FALLBACK_KEY = 'hesab_sakhteman_fallback_v1';
const LS_EMERGENCY_KEY = 'hesab_sakhteman_emergency_v1';

export interface DesktopAppInfo {
  version: string;
  platform: string;
  arch?: string;
  isPackaged: boolean;
  isPortable: boolean;
  runtime?: string;
}

export interface DesktopUpdateProgress {
  phase: 'downloading' | 'verifying' | 'launching';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface DesktopUpdateCheckResponse {
  ok: boolean;
  currentVersion: string;
  release?: unknown;
  error?: string;
}

export interface DesktopInstallUpdateResponse {
  ok: boolean;
  fileName?: string;
  error?: string;
}

interface TauriGlobalApi {
  core?: {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen: <T = unknown>(
      event: string,
      handler: (event: { payload: T }) => void
    ) => Promise<() => void>;
  };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobalApi;
  }
}

function getTauriInvoke(): TauriGlobalApi['core'] | null {
  if (typeof window !== 'undefined' && typeof window.__TAURI__?.core?.invoke === 'function') {
    return window.__TAURI__.core;
  }
  return null;
}

export function isTauriDesktopRuntime(): boolean {
  return getTauriInvoke() !== null;
}

export async function getDesktopAppInfo(): Promise<DesktopAppInfo | null> {
  const core = getTauriInvoke();
  if (!core) return null;
  try {
    return await core.invoke<DesktopAppInfo>('get_app_info');
  } catch {
    return null;
  }
}

export async function desktopCheckForUpdates(): Promise<DesktopUpdateCheckResponse | null> {
  const core = getTauriInvoke();
  if (!core) return null;
  return core.invoke<DesktopUpdateCheckResponse>('check_for_updates');
}

export async function desktopDownloadAndInstallUpdate(payload: {
  downloadUrl: string;
  fileName: string;
  expectedSize: number;
}): Promise<DesktopInstallUpdateResponse> {
  const core = getTauriInvoke();
  if (!core) {
    return {
      ok: false,
      error: 'نصب مستقیم بروزرسانی فقط در نسخه دسکتاپ ویندوز پشتیبانی می‌شود.',
    };
  }
  return core.invoke<DesktopInstallUpdateResponse>('download_and_install_update', {
    downloadUrl: payload.downloadUrl,
    fileName: payload.fileName,
    expectedSize: payload.expectedSize,
  });
}

export async function desktopOpenExternalUrl(url: string): Promise<boolean> {
  const core = getTauriInvoke();
  if (!core) return false;
  try {
    return await core.invoke<boolean>('open_external_url', { url });
  } catch {
    return false;
  }
}

export function subscribeDesktopUpdateProgress(
  callback: (progress: DesktopUpdateProgress) => void
): () => void {
  if (typeof window === 'undefined' || typeof window.__TAURI__?.event?.listen !== 'function') {
    return () => {};
  }
  let unlistenFn: (() => void) | null = null;
  let disposed = false;

  window.__TAURI__.event
    .listen<DesktopUpdateProgress>('hesab:update-progress', (event) => {
      if (!disposed && event?.payload) {
        callback(event.payload);
      }
    })
    .then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    })
    .catch(() => {
      // Non-fatal
    });

  return () => {
    disposed = true;
    if (unlistenFn) {
      unlistenFn();
      unlistenFn = null;
    }
  };
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
    tx.oncomplete = () => db.close();
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB put failed'));
    tx.oncomplete = () => db.close();
  });
}

export function getStorageRuntimeMode(): 'tauri-desktop' | 'browser-indexeddb' {
  if (isTauriDesktopRuntime()) {
    return 'tauri-desktop';
  }
  return 'browser-indexeddb';
}

export async function loadProjectDatabase(): Promise<ProjectDatabase> {
  // 1. Tauri native desktop storage runtime (with automatic legacy Electron DB migration)
  const core = getTauriInvoke();
  if (core) {
    try {
      const raw = await core.invoke<string | null>('load_database');
      if (raw) {
        const parsed = JSON.parse(raw) as ProjectDatabase;
        if (parsed && parsed.project && Array.isArray(parsed.partners)) {
          return parsed;
        }
      }
    } catch {
      // Fall through to seed
    }
    const seed = createInitialSeedDatabase();
    await saveProjectDatabase(seed);
    return seed;
  }

  // 2. Browser / Single-file HTML IndexedDB runtime
  try {
    const loaded = await idbGet<ProjectDatabase>(MAIN_KEY);
    if (loaded && loaded.project && Array.isArray(loaded.partners)) {
      return loaded;
    }
  } catch {
    // Fallback to localStorage if IDB blocked
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ProjectDatabase;
        if (parsed && parsed.project && Array.isArray(parsed.partners)) {
          return parsed;
        }
      }
    } catch {
      // Ignore parse errors
    }
  }

  const seed = createInitialSeedDatabase();
  await saveProjectDatabase(seed);
  return seed;
}

export async function saveProjectDatabase(db: ProjectDatabase): Promise<void> {
  const core = getTauriInvoke();
  if (core) {
    await core.invoke<boolean>('save_database', {
      serializedJson: JSON.stringify(db),
    });
    return;
  }

  try {
    await idbSet(MAIN_KEY, db);
  } catch {
    // Fallback to localStorage
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(db));
    } catch {
      throw new Error('ذخیره‌سازی در حافظه محلی مرورگر با خطا مواجه شد.');
    }
  }
}

export async function saveEmergencySnapshot(db: ProjectDatabase): Promise<void> {
  const core = getTauriInvoke();
  if (core) {
    await core.invoke<boolean>('save_emergency_snapshot', {
      serializedJson: JSON.stringify(db),
    });
    return;
  }
  try {
    await idbSet(EMERGENCY_BACKUP_KEY, db);
  } catch {
    try {
      localStorage.setItem(LS_EMERGENCY_KEY, JSON.stringify(db));
    } catch {
      // Non-fatal
    }
  }
}

export async function loadEmergencySnapshot(): Promise<ProjectDatabase | null> {
  const core = getTauriInvoke();
  if (core) {
    try {
      const raw = await core.invoke<string | null>('load_emergency_snapshot');
      if (raw) {
        const parsed = JSON.parse(raw) as ProjectDatabase;
        if (parsed && parsed.project) return parsed;
      }
    } catch {
      return null;
    }
    return null;
  }

  try {
    const snap = await idbGet<ProjectDatabase>(EMERGENCY_BACKUP_KEY);
    if (snap && snap.project) return snap;
  } catch {
    try {
      const raw = localStorage.getItem(LS_EMERGENCY_KEY);
      if (raw) return JSON.parse(raw) as ProjectDatabase;
    } catch {
      return null;
    }
  }
  return null;
}
