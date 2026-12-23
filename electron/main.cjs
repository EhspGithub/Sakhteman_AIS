const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const USER_DATA_DIR = app.getPath('userData');
const SQLITE_PATH = path.join(USER_DATA_DIR, 'hesab-sakhteman.sqlite');
const JSON_FALLBACK_PATH = path.join(USER_DATA_DIR, 'hesab-sakhteman.json');
const EMERGENCY_PATH = path.join(USER_DATA_DIR, 'emergency-pre-restore.json');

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

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (sqliteDb) {
    try {
      sqliteDb.close();
    } catch {
      // Ignore close error
    }
  }
  if (process.platform !== 'darwin') app.quit();
});
