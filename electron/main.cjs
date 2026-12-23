const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn } = require('child_process');
const https = require('https');
const path = require('path');
const fs = require('fs');

const USER_DATA_DIR = app.getPath('userData');
const SQLITE_PATH = path.join(USER_DATA_DIR, 'hesab-sakhteman.sqlite');
const JSON_FALLBACK_PATH = path.join(USER_DATA_DIR, 'hesab-sakhteman.json');
const EMERGENCY_PATH = path.join(USER_DATA_DIR, 'emergency-pre-restore.json');

const GITHUB_REPO_SLUG = 'EhspGithub/Sakhteman_AIS';
const GITHUB_LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
const INSTALLER_NAME_REGEX = /^HesabSakhteman-Windows-(Setup|Portable)-v\d+\.\d+\.\d+\.exe$/i;

let sqliteDb = null;

function initStorage() {
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  try {
    // Use built-in Node SQLite (Electron 35+ / Node 22.12+) without native compilation issues
    const { DatabaseSync } = require('node:sqlite');
    sqliteDb = new DatabaseSync(SQLITE_PATH);
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  } catch {
    sqliteDb = null;
  }
}

function closeStorage() {
  if (sqliteDb) {
    try {
      sqliteDb.close();
    } catch {
      // Ignore close error
    }
    sqliteDb = null;
  }
}

function loadDatabase() {
  if (sqliteDb) {
    const row = sqliteDb
      .prepare('SELECT payload FROM app_state WHERE key = ?')
      .get('active_project_v1');
    if (row && row.payload) {
      return JSON.parse(row.payload);
    }
  }
  if (fs.existsSync(JSON_FALLBACK_PATH)) {
    const raw = fs.readFileSync(JSON_FALLBACK_PATH, 'utf-8');
    return JSON.parse(raw);
  }
  return null;
}

function saveDatabase(data) {
  const payload = JSON.stringify(data);
  const now = new Date().toISOString();
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO app_state (key, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
      )
      .run('active_project_v1', payload, now);
    return true;
  }
  // Atomic file write fallback
  const tmpPath = `${JSON_FALLBACK_PATH}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf-8');
  fs.renameSync(tmpPath, JSON_FALLBACK_PATH);
  return true;
}

function saveEmergencySnapshot(data) {
  const payload = JSON.stringify(data, null, 2);
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO app_state (key, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
      )
      .run('emergency_pre_restore_v1', payload, new Date().toISOString());
  }
  fs.writeFileSync(EMERGENCY_PATH, payload, 'utf-8');
  return true;
}

function isAllowedInitialAssetUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname !== 'github.com') return false;
    if (!parsed.pathname.startsWith(`/${GITHUB_REPO_SLUG}/releases/download/`)) return false;
    return /\.exe$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isAllowedRedirectUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'https:' && ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      parsed.pathname.startsWith(`/${GITHUB_REPO_SLUG}/releases`)
    );
  } catch {
    return false;
  }
}

function fetchLatestReleaseJson() {
  return new Promise((resolve, reject) => {
    const req = https.get(
      GITHUB_LATEST_RELEASE_URL,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `HesabSakhteman/${app.getVersion()}`,
        },
        timeout: 15000,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode === 404) {
            reject(new Error('هنوز نسخه منتشرشده‌ای در مخزن یافت نشد.'));
            return;
          }
          if (res.statusCode === 403) {
            reject(new Error('محدودیت موقت درخواست به GitHub رخ داده است؛ کمی بعد دوباره تلاش کنید.'));
            return;
          }
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`خطا در بررسی نسخه جدید (کد ${res.statusCode || 0}).`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('پاسخ دریافت‌شده از سرور بروزرسانی معتبر نیست.'));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('زمان اتصال به سرور بروزرسانی به پایان رسید.'));
    });
    req.on('error', () => {
      reject(new Error('امکان برقراری ارتباط با اینترنت وجود ندارد.'));
    });
  });
}

function downloadInstallerWithRedirects(url, destPartPath, expectedSize, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': `HesabSakhteman/${app.getVersion()}`,
          Accept: 'application/octet-stream',
        },
        timeout: 30000,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('تعداد تغییرمسیرهای دانلود بیش از حد مجاز است.'));
            return;
          }
          const nextUrl = new URL(res.headers.location, url).toString();
          if (!isAllowedRedirectUrl(nextUrl)) {
            reject(new Error('نشانی مقصد دانلود معتبر و مجاز نیست.'));
            return;
          }
          downloadInstallerWithRedirects(
            nextUrl,
            destPartPath,
            expectedSize,
            onProgress,
            redirectsLeft - 1
          )
            .then(resolve)
            .catch(reject);
          return;
        }

        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`دانلود فایل نصبی با خطا مواجه شد (کد ${status}).`));
          return;
        }

        const headerLen = Number(res.headers['content-length'] || 0);
        const totalBytes = headerLen > 0 ? headerLen : expectedSize > 0 ? expectedSize : 0;
        let downloadedBytes = 0;
        let lastEmitTime = 0;

        const outStream = fs.createWriteStream(destPartPath);

        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          const now = Date.now();
          if (now - lastEmitTime >= 150 || downloadedBytes === totalBytes) {
            lastEmitTime = now;
            const percent =
              totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress({
              phase: 'downloading',
              percent,
              downloadedBytes,
              totalBytes,
            });
          }
        });

        res.pipe(outStream);

        outStream.on('finish', () => {
          outStream.close(() => {
            if (downloadedBytes <= 0) {
              reject(new Error('فایل دریافت‌شده خالی است.'));
              return;
            }
            if (expectedSize > 0 && downloadedBytes !== expectedSize) {
              reject(new Error('حجم فایل دریافت‌شده با نسخه منتشرشده مطابقت ندارد؛ لطفاً مجدداً تلاش کنید.'));
              return;
            }
            resolve(downloadedBytes);
          });
        });

        const handleFailure = (err) => {
          try {
            outStream.destroy();
          } catch {
            // ignore
          }
          reject(err);
        };

        res.on('error', () => handleFailure(new Error('ارتباط حین دانلود فایل نصبی قطع شد.')));
        outStream.on('error', () => handleFailure(new Error('خطا در ذخیره فایل نصبی موقت روی سیستم.')));
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('زمان دانلود فایل نصبی به پایان رسید.'));
    });
    req.on('error', () => {
      reject(new Error('خطا در اتصال برای دریافت فایل بروزرسانی.'));
    });
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'حساب ساختمان',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(() => {
  initStorage();

  ipcMain.handle('hesab:load-db', () => loadDatabase());
  ipcMain.handle('hesab:save-db', (_event, data) => saveDatabase(data));
  ipcMain.handle('hesab:save-emergency', (_event, data) => saveEmergencySnapshot(data));

  ipcMain.handle('hesab:get-app-info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged,
    isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
  }));

  ipcMain.handle('hesab:check-updates', async () => {
    try {
      const release = await fetchLatestReleaseJson();
      return {
        ok: true,
        currentVersion: app.getVersion(),
        release,
      };
    } catch (err) {
      return {
        ok: false,
        currentVersion: app.getVersion(),
        error: err instanceof Error ? err.message : 'بررسی بروزرسانی ناموفق بود.',
      };
    }
  });

  ipcMain.handle('hesab:open-external', async (_event, rawUrl) => {
    if (!isAllowedExternalUrl(rawUrl)) {
      return false;
    }
    await shell.openExternal(rawUrl);
    return true;
  });

  ipcMain.handle('hesab:download-and-install-update', async (event, payload) => {
    if (process.platform !== 'win32') {
      return {
        ok: false,
        error: 'نصب مستقیم فایل EXE تنها روی سیستم‌عامل ویندوز پشتیبانی می‌شود.',
      };
    }

    const downloadUrl = typeof payload?.downloadUrl === 'string' ? payload.downloadUrl.trim() : '';
    const requestedName = path.basename(typeof payload?.fileName === 'string' ? payload.fileName.trim() : '');
    const expectedSize =
      typeof payload?.expectedSize === 'number' && Number.isFinite(payload.expectedSize)
        ? payload.expectedSize
        : 0;

    if (!isAllowedInitialAssetUrl(downloadUrl)) {
      return {
        ok: false,
        error: 'نشانی فایل بروزرسانی از مخزن رسمی معتبر نیست.',
      };
    }

    if (!INSTALLER_NAME_REGEX.test(requestedName)) {
      return {
        ok: false,
        error: 'نام فایل نصبی معتبر نیست.',
      };
    }

    const updatesDir = path.resolve(app.getPath('temp'), 'hesab-sakhteman-updates');
    fs.mkdirSync(updatesDir, { recursive: true });

    const finalPath = path.resolve(updatesDir, requestedName);
    const partPath = `${finalPath}.part`;

    if (!finalPath.startsWith(updatesDir + path.sep) || !partPath.startsWith(updatesDir + path.sep)) {
      return {
        ok: false,
        error: 'مسیر ذخیره فایل بروزرسانی نامعتبر است.',
      };
    }

    const emitProgress = (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('hesab:update-progress', progress);
      }
    };

    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);

      await downloadInstallerWithRedirects(downloadUrl, partPath, expectedSize, emitProgress);

      emitProgress({
        phase: 'verifying',
        percent: 100,
        downloadedBytes: expectedSize,
        totalBytes: expectedSize,
      });

      fs.renameSync(partPath, finalPath);

      emitProgress({
        phase: 'launching',
        percent: 100,
        downloadedBytes: expectedSize,
        totalBytes: expectedSize,
      });

      // Release SQLite file lock cleanly before launching the Windows NSIS in-place installer
      closeStorage();

      const installerProc = spawn(finalPath, [], {
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      installerProc.unref();

      // Quit current instance so Windows NSIS installer can update program files in-place cleanly
      setTimeout(() => {
        app.quit();
      }, 450);

      return {
        ok: true,
        fileName: requestedName,
      };
    } catch (err) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore cleanup error
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'دریافت یا اجرای فایل بروزرسانی ناموفق بود.',
      };
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  closeStorage();
  if (process.platform !== 'darwin') app.quit();
});
