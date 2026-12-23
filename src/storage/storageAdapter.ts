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
  isPackaged: boolean;
  isPortable: boolean;
}

export interface DesktopUpdateProgress {
  phase: 'downloading' | 'verifying' | 'launching';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

interface ElectronDesktopBridge {
  loadDatabase: () => Promise<ProjectDatabase | null>;
  saveDatabase: (db: ProjectDatabase) => Promise<boolean>;
  saveEmergencySnapshot?: (db: ProjectDatabase) => Promise<boolean>;
  getAppInfo?: () => Promise<DesktopAppInfo>;
  checkForUpdates?: () => Promise<{
    ok: boolean;
    currentVersion: string;
    release?: unknown;
    error?: string;
  }>;
  downloadAndInstallUpdate?: (payload: {
    downloadUrl: string;
    fileName: string;
    expectedSize: number;
  }) => Promise<{ ok: boolean; fileName?: string; error?: string }>;
  openExternalUrl?: (url: string) => Promise<boolean>;
  onUpdateProgress?: (callback: (progress: DesktopUpdateProgress) => void) => () => void;
}

declare global {
  interface Window {
    hesabDesktop?: ElectronDesktopBridge;
  }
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

export function getStorageRuntimeMode(): 'electron-sqlite' | 'browser-indexeddb' {
  if (typeof window !== 'undefined' && window.hesabDesktop) {
    return 'electron-sqlite';
  }
  return 'browser-indexeddb';
}

export async function loadProjectDatabase(): Promise<ProjectDatabase> {
  // 1. Electron SQLite desktop runtime
  if (typeof window !== 'undefined' && window.hesabDesktop) {
    try {
      const loaded = await window.hesabDesktop.loadDatabase();
      if (loaded && loaded.project && Array.isArray(loaded.partners)) {
        return loaded;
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
  if (typeof window !== 'undefined' && window.hesabDesktop) {
    await window.hesabDesktop.saveDatabase(db);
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
  if (typeof window !== 'undefined' && window.hesabDesktop?.saveEmergencySnapshot) {
    await window.hesabDesktop.saveEmergencySnapshot(db);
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
