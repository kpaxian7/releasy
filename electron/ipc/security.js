import electron from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { errorMessage } from "../services/appCache.js";
import { readJson } from "../services/storage.js";
import { msg } from "../services/uiLanguage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_ROOT_URL = pathToFileURL(path.resolve(__dirname, "../../dist") + path.sep).toString();
const DRAFTS_FILE = "metadata-drafts.json";

const authorizedFilePaths = new Set();
let persistedDraftPathsLoaded = false;

function normalizeHostPath(rawPath) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  return path.resolve(trimmed);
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

export function authorizeFilePath(filePath) {
  const normalized = normalizeHostPath(filePath);
  if (normalized) authorizedFilePaths.add(normalized);
  return normalized;
}

export function authorizeFilePaths(filePaths) {
  if (!Array.isArray(filePaths)) return [];
  return filePaths.map((item) => authorizeFilePath(item)).filter(Boolean);
}

export function resetAuthorizedFilePathsForTests() {
  authorizedFilePaths.clear();
  persistedDraftPathsLoaded = false;
}

async function hydratePersistedDraftPathsOnce() {
  if (persistedDraftPathsLoaded) return;
  persistedDraftPathsLoaded = true;
  try {
    const drafts = await readJson(DRAFTS_FILE, {});
    for (const [key, record] of Object.entries(drafts || {})) {
      if (!key.startsWith("shots:") || !Array.isArray(record?.data)) continue;
      for (const shot of record.data) {
        if (typeof shot?.filePath === "string" && shot.filePath.trim()) {
          authorizeFilePath(shot.filePath);
        }
      }
    }
  } catch {
    // 忽略草稿恢复读取异常
  }
}

export async function assertAuthorizedFilePath(filePath) {
  const normalized = normalizeHostPath(filePath);
  if (!normalized) {
    throw new UnauthorizedPathError(filePath);
  }
  if (authorizedFilePaths.has(normalized)) return normalized;
  await hydratePersistedDraftPathsOnce();
  if (authorizedFilePaths.has(normalized)) return normalized;
  throw new UnauthorizedPathError(filePath);
}

export function isTrustedSenderFrame(event) {
  const frameUrl = String(event?.senderFrame?.url || event?.sender?.getURL?.() || "");
  if (!frameUrl) return false;
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    try {
      const expectedOrigin = new URL(devServerUrl).origin;
      const actualOrigin = new URL(frameUrl).origin;
      if (actualOrigin === expectedOrigin) return true;
    } catch {
      // ignore invalid URL
    }
  }
  // 生产构建或本地 smoke 测试加载 dist/ 下的 file:// 页面
  return frameUrl.startsWith(DIST_ROOT_URL);
}

function buildIpcFailure(channel, err) {
  const reason = errorMessage(err);
  const code = typeof err?.code === "string" && err.code ? err.code : "IPC_ERROR";
  console.error(`[ipc:${channel}] failed`, { code, reason });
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
 * 1) 校验渲染帧来源（防止任何非本应用页面触发主进程能力）；
 * 2) 统一捕获未处理异常，绝不把裸 Electron RPC 异常抛回渲染进程。
 */
export function handleIpc(channel, handler) {
  const ipcMain = typeof electron === "object" && electron ? electron.ipcMain : null;
  if (!ipcMain) return;
  ipcMain.handle(channel, async (event, payload) => {
    if (!isTrustedSenderFrame(event)) {
      const err = new Error("Untrusted IPC sender frame");
      err.code = "UNTRUSTED_SENDER";
      return buildIpcFailure(channel, err);
    }
    try {
      return await handler(event, payload);
    } catch (err) {
      return buildIpcFailure(channel, err);
    }
  });
}

export function registerSecurityIpc() {
  const ipcMain = typeof electron === "object" && electron ? electron.ipcMain : null;
  if (!ipcMain) return;
  ipcMain.on("file:authorize-dropped", (event, filePath) => {
    if (!isTrustedSenderFrame(event)) return;
    if (typeof filePath === "string" && filePath.length <= 4096) {
      authorizeFilePath(filePath);
    }
  });
}
