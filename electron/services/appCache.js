import { listAccounts } from "./accounts.js";
import { readJson, updateJson } from "./storage.js";
import { msg } from "./uiLanguage.js";

const ACCOUNT_APP_CACHE_FILE = "account-app-cache.json";

export const MAX_CREDENTIAL_FILE_BYTES = 1024 * 1024;
export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function errorMessage(err) {
  return (
    err?.errors?.[0]?.message ||
    err?.response?.data?.error?.message ||
    err?.message ||
    String(err)
  );
}

export class AccountResolutionError extends Error {
  constructor(store, accountId) {
    const storeName = store === "apple" ? "App Store Connect" : "Google Play";
    super(
      msg(
        `所绑定的 ${storeName} 开发者账号（${accountId}）不存在或已被移除，已阻止跨账号操作。请重新绑定对应账号。`,
        `Bound ${storeName} developer account (${accountId}) was not found or has been removed. Operation blocked to prevent cross-account access.`
      )
    );
    this.name = "AccountResolutionError";
    this.code = "ACCOUNT_NOT_FOUND";
  }
}

/**
 * 解析商店请求使用的账号 ID（Fail-Closed）：
 * - 若调用方显式指定了 accountId，则该账号必须存在于账号注册表中，否则立即抛错，绝不静默切换至其他激活账号；
 * - 仅在未指定 accountId 的全局查询（如绑定页首次拉取当前默认账号应用列表）时使用 activeAccountId。
 */
export async function resolveAccountId(store, payload) {
  const explicit = String(payload?.accountId || "").trim();
  const bucket = (await listAccounts())[store];
  if (explicit) {
    if (bucket?.accounts?.some((item) => item.id === explicit)) {
      return explicit;
    }
    throw new AccountResolutionError(store, explicit);
  }
  return bucket?.activeAccountId || "";
}

function sanitizeCachedApp(appItem = {}) {
  const appId = String(appItem.id || appItem.packageName || appItem.appleId || "").trim();
  if (!appId) return null;
  return {
    id: appId,
    name: String(appItem.name || appId),
    platform: String(appItem.platform || ""),
    ...(appItem.appIconUrl ? { appIconUrl: String(appItem.appIconUrl) } : {}),
    ...(appItem.packageName ? { packageName: String(appItem.packageName) } : {}),
    ...(appItem.appleId ? { appleId: String(appItem.appleId) } : {}),
    ...(appItem.bundleId ? { bundleId: String(appItem.bundleId) } : {}),
    ...(appItem.issuerId ? { issuerId: String(appItem.issuerId) } : {}),
    ...(appItem.projectId ? { projectId: String(appItem.projectId) } : {}),
    ...(appItem.source ? { source: String(appItem.source) } : {})
  };
}

function mergeCachedApps(existing = [], incoming = []) {
  const byId = new Map();
  for (const appItem of [...existing, ...incoming]) {
    const normalized = sanitizeCachedApp(appItem);
    if (normalized) byId.set(normalized.id, normalized);
  }
  return Array.from(byId.values());
}

export async function saveAccountAppCache(store, accountId, apps, { merge = false } = {}) {
  if (!accountId) return null;
  const index = await listAccounts();
  const account = index[store]?.accounts.find((item) => item.id === accountId);
  if (!account) return null;

  let record = null;
  await updateJson(ACCOUNT_APP_CACHE_FILE, {}, (cache) => {
    const storeBucket = cache[store] && typeof cache[store] === "object" ? cache[store] : {};
    const existingApps =
      merge && storeBucket[accountId]?.apps ? storeBucket[accountId].apps : [];
    record = {
      store,
      accountId,
      updatedAt: new Date().toISOString(),
      account: {
        id: account.id,
        label: account.label,
        detail: account.detail
      },
      apps: mergeCachedApps(existingApps, apps)
    };
    storeBucket[accountId] = record;
    cache[store] = storeBucket;
    return cache;
  });
  return record;
}

export async function loadAccountAppCache() {
  const cache = await readJson(ACCOUNT_APP_CACHE_FILE, {});
  const index = await listAccounts();
  const result = {};
  for (const store of ["google", "apple"]) {
    const bucket = cache[store];
    if (!bucket || typeof bucket !== "object") continue;
    const accountIds = (index[store]?.accounts || []).map((item) => item.id);
    for (const accountId of accountIds) {
      const record = bucket[accountId];
      if (!record) continue;
      result[store] ??= {};
      result[store][accountId] = {
        ...record,
        apps: mergeCachedApps([], record.apps || [])
      };
    }
  }
  return result;
}
