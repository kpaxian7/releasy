import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { errorMessage } from "../services/appCache.js";
import { getElectronModule } from "../services/electronRuntime.js";
import { readJson, updateJson } from "../services/storage.js";
import { msg } from "../services/uiLanguage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_ROOT_URL = pathToFileURL(path.resolve(__dirname, "../../dist") + path.sep).toString();
// 仅由主进程自身维护的已授权本机文件路径表（绝不读取渲染层可写的草稿文件，杜绝通过 save-draft 绕过路径白名单）
const AUTHORIZED_PATHS_FILE = "authorized-paths.json";
const MAX_PERSISTED_AUTHORIZED_PATHS = 500;

const authorizedFilePaths = new Set();
let persistedPathsLoaded = false;

function normalizeHostPath(rawPath) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  return path.resolve(trimmed);
}

function getActiveDevServerUrl() {
  const app = getElectronModule()?.app || null;
  if (app?.isPackaged) return "";
  return process.env.VITE_DEV_SERVER_URL || "";
}

export class UnauthorizedPathError extends Error {
  constructor(filePath) {
    super(
      msg(
        `未授权读取该本机路径（仅允许通过文件选择框或拖拽导入的文件）：${path.basename(String(filePath || ""))}`,
        `Unauthorized host file access blocked (only files chosen via dialog or drag-and-drop are permitted): ${path.basename(String(filePath || ""))}`
      )
    );
    this.name = "UnauthorizedPathError";
    this.code = "UNAUTHORIZED_FILE_PATH";
  }
}

function persistAuthorizedPathsAsync(pathsToPersist) {
  if (!pathsToPersist.length) return;
  void updateJson(AUTHORIZED_PATHS_FILE, { schemaVersion: 1, paths: [] }, (current) => {
    const existing = Array.isArray(current?.paths) ? current.paths : [];
    const merged = Array.from(new Set([...existing, ...pathsToPersist])).slice(-MAX_PERSISTED_AUTHORIZED_PATHS);
    return { schemaVersion: 1, paths: merged };
  }).catch(() => {});
}

export function authorizeFilePath(filePath, { persist = true } = /** @type {any} */ ({})) {
  const normalized = normalizeHostPath(filePath);
  if (normalized) {
    authorizedFilePaths.add(normalized);
    if (persist) persistAuthorizedPathsAsync([normalized]);
  }
  return normalized;
}

export function authorizeFilePaths(filePaths, { persist = true } = /** @type {any} */ ({})) {
  if (!Array.isArray(filePaths)) return [];
  const added = filePaths.map((item) => normalizeHostPath(item)).filter(Boolean);
  for (const p of added) authorizedFilePaths.add(p);
  if (persist && added.length > 0) persistAuthorizedPathsAsync(added);
  return added;
}

export function resetAuthorizedFilePathsForTests() {
  authorizedFilePaths.clear();
  persistedPathsLoaded = false;
}

async function hydratePersistedAuthorizedPathsOnce() {
  if (persistedPathsLoaded) return;
  persistedPathsLoaded = true;
  try {
    const stored = await readJson(AUTHORIZED_PATHS_FILE, { schemaVersion: 1, paths: [] });
    if (Array.isArray(stored?.paths)) {
      for (const p of stored.paths) {
        if (typeof p === "string" && p.trim()) {
          const normalized = normalizeHostPath(p);
          if (normalized) authorizedFilePaths.add(normalized);
        }
      }
    }
  } catch {
    // ignore missing or unreadable registry
  }
}

export async function assertAuthorizedFilePath(filePath) {
  const normalized = normalizeHostPath(filePath);
  if (!normalized) {
    throw new UnauthorizedPathError(filePath);
  }
  if (authorizedFilePaths.has(normalized)) return normalized;
  await hydratePersistedAuthorizedPathsOnce();
  if (authorizedFilePaths.has(normalized)) return normalized;
  throw new UnauthorizedPathError(filePath);
}

export function isTrustedSenderFrame(event, { isPackaged } = /** @type {any} */ ({})) {
  const frameUrl = String(event?.senderFrame?.url || event?.sender?.getURL?.() || "");
  if (!frameUrl) return false;
  const packaged =
    typeof isPackaged === "boolean"
      ? isPackaged
      : Boolean(getElectronModule()?.app?.isPackaged);
  const devServerUrl = packaged ? "" : process.env.VITE_DEV_SERVER_URL || getActiveDevServerUrl();
  if (devServerUrl) {
    try {
      const expectedOrigin = new URL(devServerUrl).origin;
      const actualOrigin = new URL(frameUrl).origin;
      if (actualOrigin === expectedOrigin) return true;
    } catch {
      // ignore invalid URL
    }
  }
  return frameUrl.startsWith(DIST_ROOT_URL);
}

function buildIpcFailure(channel, err, onError) {
  const reason = errorMessage(err);
  const code = typeof err?.code === "string" && err.code ? err.code : "IPC_ERROR";
  console.error(`[ipc:${channel}] failed`, { code, reason });
  if (typeof onError === "function") {
    return onError(err, { code, reason });
  }
  return {
    ok: false,
    status: "error",
    reason,
    error: { code, message: reason },
    apps: [],
    versions: [],
    builds: [],
    bundles: [],
    declarations: [],
    results: [],
    logs: [reason]
  };
}

/**
 * 统一包装 ipcMain.handle：
 * 1) 校验渲染帧来源（打包态强制忽略 VITE_DEV_SERVER_URL）；
 * 2) 按通道声明的返回契约捕获未处理异常（支持 onError 返回数组/null 等精确回退类型）。
 */
export function handleIpc(channel, handler, options = {}) {
  const ipcMain = getElectronModule()?.ipcMain || null;
  if (!ipcMain) return;
  ipcMain.handle(channel, async (event, payload) => {
    if (!isTrustedSenderFrame(event)) {
      const err = new Error("Untrusted IPC sender frame");
      err.code = "UNTRUSTED_SENDER";
      return buildIpcFailure(channel, err, options.onError);
    }
    try {
      return await handler(event, payload);
    } catch (err) {
      return buildIpcFailure(channel, err, options.onError);
    }
  });
}

export function registerSecurityIpc() {
  const ipcMain = getElectronModule()?.ipcMain || null;
  if (!ipcMain) return;
  ipcMain.on("file:authorize-dropped", (event, filePath) => {
    if (!isTrustedSenderFrame(event)) return;
    if (typeof filePath === "string" && filePath.length <= 4096) {
      authorizeFilePath(filePath);
    }
  });
}
