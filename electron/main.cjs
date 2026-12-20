/**
 * BackSynck — Proceso Principal de Electron (Windows Desktop Fase 1)
 * Integra bandeja del sistema (System Tray), notificaciones nativas de Windows,
 * inicio automático con el sistema operativo y puente IPC seguro hacia el panel React.
 */
const path = require('node:path');
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, dialog, nativeImage } = require('electron');

const APP_URL = process.env.BACKSYNCK_UI_URL || 'http://127.0.0.1:3000';
let mainWindow = null;
let tray = null;
let isQuitting = false;
let minimizeToTrayEnabled = true;

// Enforce single instance on Windows desktop
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createTrayIcon() {
  const iconPath = path.join(__dirname, 'tray-icon.svg');
  const img = nativeImage.createFromPath(iconPath);
  return img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 18, height: 18 });
}

function buildTrayMenu(statusText = 'Protegido · AES-256-GCM') {
  return Menu.buildFromTemplate([
    { label: `BackSynck — ${statusText}`, enabled: false },
    { type: 'separator' },
    {
      label: 'Abrir panel de control',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Ejecutar copia rápida ahora',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('backsynck:tray-action', 'quick-backup');
        }
      },
    },
    {
      label: 'Bloquear bóveda local',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('backsynck:tray-action', 'lock-vault');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Salir de BackSynck',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('BackSynck — Copias de Seguridad Cifradas AES-256');
  tray.setContextMenu(buildTrayMenu());
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'BackSynck',
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(APP_URL);

  mainWindow.on('close', (event) => {
    if (!isQuitting && minimizeToTrayEnabled) {
      event.preventDefault();
      mainWindow.hide();
      if (Notification.isSupported()) {
        new Notification({
          title: 'BackSynck sigue activo en segundo plano',
          body: 'Las copias automáticas cifradas con AES-256 continúan desde la bandeja del sistema.',
        }).show();
      }
    }
  });
}

// IPC Handlers (strictly scoped, no arbitrary shell or filesystem execution)
ipcMain.handle('backsynck:notify', (_event, payload) => {
  if (!Notification.isSupported()) return { delivered: false };
  const title = typeof payload?.title === 'string' ? payload.title.slice(0, 80) : 'BackSynck';
  const body = typeof payload?.body === 'string' ? payload.body.slice(0, 240) : '';
  new Notification({ title, body }).show();
  return { delivered: true };
});

ipcMain.handle('backsynck:sync-desktop-prefs', (_event, prefs) => {
  if (typeof prefs?.minimizeToTray === 'boolean') {
    minimizeToTrayEnabled = prefs.minimizeToTray;
  }
  if (typeof prefs?.launchAtStartup === 'boolean' && process.platform === 'win32') {
    app.setLoginItemSettings({
      openAtLogin: prefs.launchAtStartup,
      args: ['--minimized'],
    });
  }
  if (tray && typeof prefs?.statusLabel === 'string') {
    tray.setContextMenu(buildTrayMenu(prefs.statusLabel.slice(0, 48)));
  }
  return { ok: true };
});

ipcMain.handle('backsynck:select-folder', async () => {
  if (!mainWindow) return { canceled: true, paths: [] };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Seleccionar carpeta de origen para respaldo cifrado',
    properties: ['openDirectory', 'multiSelections'],
  });
  return { canceled: result.canceled, paths: result.filePaths };
});

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.backsynck.desktop');
  }
  createWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !minimizeToTrayEnabled) {
    app.quit();
  }
});
