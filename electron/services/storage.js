import electron from "electron";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

function resolveUserDataDir() {
  if (process.env.RELEASY_USER_DATA_DIR) {
    return process.env.RELEASY_USER_DATA_DIR;
  }
  const app = typeof electron === "object" && electron ? electron.app : null;
  if (!app || typeof app.getPath !== "function") {
    throw new Error("Electron app.getPath('userData') is unavailable outside Electron without RELEASY_USER_DATA_DIR");
  }
  return app.getPath("userData");
}

export function userDataPath(fileName) {
  return path.join(resolveUserDataDir(), fileName);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// 同一文件的读改写按文件名串行:绑定界面状态(400ms 防抖)与截图队列(600ms 防抖)等多路写入
// 共用 metadata-drafts.json,并发时后写的会覆盖先写的改动。
const fileChains = new Map();

/** 在该文件的串行队列里执行 fn(用于「读 → 改 → 写」整体互斥)。 */
export function withFileLock(fileName, fn) {
  const prev = fileChains.get(fileName) || Promise.resolve();
  const run = prev.then(fn, fn);
  // 链上只保留完成信号,失败不影响后续排队
  fileChains.set(
    fileName,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
}

/**
 * strict:只有「文件不存在」才回退到默认值,其它读错误(EBUSY / EPERM / EMFILE 等)抛出。
 * 读改写必须用它:把一次读失败当成空文件,再在空值上写回,整份凭据或草稿就被清空了。
 */
export async function readJson(fileName, fallback, { strict = false } = {}) {
  const target = userDataPath(fileName);
  let raw;
  try {
    raw = await fs.readFile(target, "utf8");
  } catch (err) {
    if (strict && err?.code !== "ENOENT") throw err;
    return fallback;
  }
  try {
    const parsed = JSON.parse(raw);
    if (isPlainObject(fallback) && !isPlainObject(parsed)) {
      throw new Error(`expected JSON object in ${fileName}`);
    }
    return parsed;
  } catch (err) {
    // 内容损坏:调用方会在空值基础上写回、覆盖原文件,所以先把坏文件留档再回退到默认值。
    // strict 模式下若连备份都失败，必须抛错而非静默覆盖原文件。
    const backup = userDataPath(`${fileName}.corrupt-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`);
    try {
      await fs.copyFile(target, backup);
      console.error(`[storage] ${fileName} is corrupted; backup saved to ${path.basename(backup)}:`, err.message);
    } catch (backupErr) {
      console.error(`[storage] ${fileName} is corrupted and backup failed:`, backupErr.message);
      if (strict) throw err;
    }
    return fallback;
  }
}

export async function writeJson(fileName, value) {
  await fs.mkdir(resolveUserDataDir(), { recursive: true });
  // 先写临时文件再原子改名:直接覆盖写时,并发读可能读到截断的半个文件
  const target = userDataPath(fileName);
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fs.rename(temp, target);
        break;
      } catch (err) {
        const retryable = process.platform === "win32" && (err?.code === "EPERM" || err?.code === "EBUSY");
        if (!retryable || attempt >= 4) throw err;
        await new Promise((resolve) => setTimeout(resolve, 30 * (attempt + 1)));
      }
    }
  } catch (err) {
    await fs.unlink(temp).catch(() => {});
    throw err;
  }
}

/** 带锁的读改写:mutate 接收当前值,返回要写回的新值(返回 undefined 表示不写)。 */
export async function updateJson(fileName, fallback, mutate) {
  return withFileLock(fileName, async () => {
    const current = await readJson(fileName, fallback, { strict: true });
    const next = await mutate(current);
    if (next !== undefined) await writeJson(fileName, next);
    return next === undefined ? current : next;
  });
}
