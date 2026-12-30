import { BrowserWindow, app } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerAllIpcHandlers } from "./ipc/index.js";
import { errorMessage } from "./services/appCache.js";
import { isMockMode, seedMockAccountsIfNeeded } from "./services/mockStore.js";
import { ensureWindow, getMainWindow, installCsp, isCreatingWindow } from "./window.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (isMockMode()) {
  const mockUserData = path.resolve(__dirname, "..", ".mock-userdata");
  app.setPath("userData", mockUserData);
  app.commandLine.appendSwitch("use-mock-keychain");
  console.info("[mock] sandbox active — userData isolated at", mockUserData);
}

registerAllIpcHandlers();

// 同一份 userData 只允许一个主进程实例，防止并发覆盖本地草稿与凭据库
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!app.isReady() || isCreatingWindow()) return;
    const win = getMainWindow();
    if (!win || win.isDestroyed()) {
      ensureWindow().catch((err) => console.error("[window] create failed", errorMessage(err)));
      return;
    }
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app
    .whenReady()
    .then(async () => {
      installCsp();
      await seedMockAccountsIfNeeded();
      if (!app.isPackaged && process.platform === "darwin" && app.dock) {
        app.dock.setIcon(path.join(__dirname, "assets", "icon.png"));
      }
      await ensureWindow();
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          ensureWindow().catch((err) => console.error("[window] activate failed", errorMessage(err)));
        }
      });
    })
    .catch((err) => {
      console.error("[app:ready] startup failed", errorMessage(err));
    });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
