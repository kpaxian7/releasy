import { app, BrowserWindow, dialog, nativeTheme, session as electronSession, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "./services/storage.js";
import { isAllowedExternalUrl } from "./services/externalLinks.js";
import { isMockMode } from "./services/mockStore.js";
import { detectSystemUiLanguage, getUiLanguage, setUiLanguage } from "./services/uiLanguage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getActiveDevServerUrl() {
  if (app?.isPackaged) return "";
  return process.env.VITE_DEV_SERVER_URL || "";
}

export const PREFS_FILE = "ui-prefs.json";
export const THEME_WINDOW_BG = { light: "#FFFFFF", dark: "#141414" };

export function getDefaultPrefs() {
  let systemLocale = "";
  try {
    systemLocale = typeof app?.getLocale === "function" ? app.getLocale() : "";
  } catch {
    // ignore before app is ready
  }
  return {
    uiLanguage: detectSystemUiLanguage(systemLocale),
    theme: "light"
  };
}

export { getUiLanguage, setUiLanguage };

const UNSAVED_DIALOG_TEXT = {
  "zh-CN": {
    message: "有修改还没有同步到商店",
    detail: "关闭或重新加载后，这些修改会丢失。",
    keep: "继续编辑",
    discard: "放弃修改"
  },
  en: {
    message: "Some changes haven't been synced to the stores",
    detail: "They will be lost if you close or reload the window.",
    keep: "Keep editing",
    discard: "Discard changes"
  }
};

// 仅放行 Apple App Store Connect 与 Google Play 官方图标/截图 CDN 域名
const STORE_IMAGE_CSP_SOURCES =
  "https://*.mzstatic.com https://*.googleusercontent.com https://*.ggpht.com";

let mainWindow = null;
let creatingWindow = null;

export function normalizeTheme(value) {
  return value === "dark" ? "dark" : "light";
}

export function applyNativeTheme(theme) {
  nativeTheme.themeSource = theme;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(THEME_WINDOW_BG[theme]);
  }
}

export function getMainWindow() {
  return mainWindow;
}

export function isCreatingWindow() {
  return Boolean(creatingWindow);
}

export function dialogParentFor(event) {
  const fromSender = event?.sender ? BrowserWindow.fromWebContents(event.sender) : null;
  if (fromSender && !fromSender.isDestroyed()) return fromSender;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  return undefined;
}

export function ensureWindow() {
  creatingWindow ??= createWindow().finally(() => {
    creatingWindow = null;
  });
  return creatingWindow;
}

async function createWindow() {
  const defaults = getDefaultPrefs();
  const prefs = await readJson(PREFS_FILE, {}).catch(() => ({}));
  const theme = normalizeTheme(prefs?.theme ?? defaults.theme);
  setUiLanguage(prefs?.uiLanguage ?? defaults.uiLanguage);
  nativeTheme.themeSource = theme;

  const mockActive = isMockMode();
  const windowTitle = mockActive ? "Releasy [MOCK SANDBOX]" : "Releasy";
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 720,
    title: windowTitle,
    icon: path.join(__dirname, "assets", "icon.png"),
    backgroundColor: THEME_WINDOW_BG[theme],
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  if (mockActive) {
    win.on("page-title-updated", (event) => {
      event.preventDefault();
      win.setTitle(windowTitle);
    });
  }
  mainWindow = win;
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url === win.webContents.getURL()) return;
    event.preventDefault();
    if (isAllowedExternalUrl(url)) shell.openExternal(url).catch(() => {});
  });
  win.webContents.on("will-frame-navigate", (event, details) => {
    const url = typeof details === "string" ? details : details?.url || "";
    if (!url || url === win.webContents.getURL()) return;
    event.preventDefault();
    if (isAllowedExternalUrl(url)) shell.openExternal(url).catch(() => {});
  });
  win.webContents.on("will-prevent-unload", (event) => {
    if (win.isDestroyed()) return;
    const text = UNSAVED_DIALOG_TEXT[getUiLanguage()] || UNSAVED_DIALOG_TEXT["zh-CN"];
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: [text.keep, text.discard],
      defaultId: 0,
      cancelId: 0,
      message: text.message,
      detail: text.detail
    });
    if (choice === 1) event.preventDefault();
  });

  const devServerUrl = getActiveDevServerUrl();
  if (devServerUrl) {
    await win.loadURL(devServerUrl);
    if (!win.isDestroyed()) win.webContents.openDevTools({ mode: "detach" });
  } else {
    await win.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

export function installCsp() {
  const devServerUrl = getActiveDevServerUrl();
  const csp = devServerUrl
    ? `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${STORE_IMAGE_CSP_SOURCES}; font-src 'self' data:; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*; object-src 'none'; frame-src 'none'; base-uri 'none'`
    : `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${STORE_IMAGE_CSP_SOURCES}; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'`;
  electronSession.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isAppResource =
      details.url.startsWith("file://") || (devServerUrl && details.url.startsWith(devServerUrl));
    if (!isAppResource) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp]
      }
    });
  });
}
