import { createRequire } from "node:module";

let cachedElectron;

/**
 * 仅在真实 Electron 主进程运行时内加载 `electron` 内置对象：
 * 纯 Node 环境（如 `npm test` 并发 worker）下 `process.versions.electron` 不存在，
 * 直接返回 `null` 可避免触发 Electron 45+ `node_modules/electron/index.js` 的多进程并发下载与解压竞态。
 */
export function getElectronModule() {
  if (cachedElectron !== undefined) return cachedElectron;
  if (!process.versions?.electron) {
    cachedElectron = null;
    return null;
  }
  const req = createRequire(import.meta.url);
  const mod = req("electron");
  cachedElectron = typeof mod === "object" && mod ? mod : null;
  return cachedElectron;
}
