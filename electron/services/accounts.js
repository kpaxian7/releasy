import crypto from "node:crypto";
import { readJson, updateJson, withFileLock, writeJson } from "./storage.js";
import { encryptValue, readSecret } from "./vault.js";

const ACCOUNTS_FILE = "accounts.json";
const ACCOUNT_APP_CACHE_FILE = "account-app-cache.json";
const VAULT_FILE = "secure-vault.json";

const STORES = ["google", "apple"];
const DEFAULT_INDEX = { google: { accounts: [], activeAccountId: "" }, apple: { accounts: [], activeAccountId: "" } };

function shortHash(input) {
  return crypto.createHash("sha1").update(String(input || "")).digest("hex").slice(0, 12);
}

export function deriveGoogleAccountId(serviceAccount) {
  const email = String(serviceAccount?.client_email || "").trim().toLowerCase();
  if (!email) throw new Error("Google service account is missing client_email");
  return `g_${shortHash(email)}`;
}

export function deriveAppleAccountId({ issuerId, keyId }) {
  const id = String(issuerId || "").trim().toLowerCase();
  const key = String(keyId || "").trim().toUpperCase();
  if (!id || !key) throw new Error("Apple credentials require issuerId and keyId");
  return `a_${shortHash(`${id}:${key}`)}`;
}

export function summarizeGoogleAccount(serviceAccount) {
  return {
    label: serviceAccount?.client_email || "Google service account",
    detail: serviceAccount?.project_id || "Google Cloud Service Account"
  };
}

export function summarizeAppleAccount({ issuerId, keyId }) {
  const issuerShort = String(issuerId || "").slice(0, 8);
  return {
    label: `Key ${keyId || ""}`.trim(),
    detail: issuerShort ? `Issuer ${issuerShort}…` : "App Store Connect API"
  };
}

// strict:用于带锁的读改写。读失败时不能当成空索引再写回,否则账号列表整份被清空(见 storage.js readJson)
async function readIndex({ strict = false } = {}) {
  const stored = await readJson(ACCOUNTS_FILE, null, { strict });
  if (!stored || typeof stored !== "object") return structuredClone(DEFAULT_INDEX);
  const next = structuredClone(DEFAULT_INDEX);
  for (const store of STORES) {
    const bucket = stored[store];
    if (bucket && Array.isArray(bucket.accounts)) {
      next[store].accounts = bucket.accounts.filter((item) => item && item.id);
      const activeId = String(bucket.activeAccountId || "").trim();
      next[store].activeAccountId = next[store].accounts.some((item) => item.id === activeId)
        ? activeId
        : next[store].accounts[0]?.id || "";
    }
  }
  return next;
}

async function writeIndex(index) {
  await writeJson(ACCOUNTS_FILE, index);
  return index;
}

/**
 * 原子保存或更新账号凭据与索引：
 * 1) 先在内存中完成全部密钥加密（任何加密异常均不会改动磁盘已有凭据）；
 * 2) 快照该账号原有的加密记录，单次原子更新 secure-vault.json；
 * 3) 更新 accounts.json 并激活该账号；若索引落盘失败，自动恢复原有凭据快照（绝不误删重导入前可用的旧凭据）。
 */
export async function persistAccountWithSecrets({
  store,
  accountId,
  accountSummary,
  secrets,
  storage = undefined,
  writeIndexOverride = undefined
}) {
  if (!store || !accountId) throw new Error("persistAccountWithSecrets requires store and accountId");
  const list = Array.isArray(secrets) ? secrets : [];
  const now = new Date().toISOString();
  const preparedRecords = list.map((item) => ({
    vaultKey: `${store}:${accountId}:${item.key}`,
    record: {
      serviceName: "releasy",
      updatedAt: now,
      cipherText: encryptValue(item.value, storage),
      summary: item.summary,
      accountId
    }
  }));

  return withFileLock(ACCOUNTS_FILE, async () => {
    const prevIndex = await readIndex({ strict: true });
    /** @type {Record<string, any>} */
    const previousVaultRecords = {};
    await updateJson(VAULT_FILE, {}, (vault) => {
      for (const { vaultKey, record } of preparedRecords) {
        previousVaultRecords[vaultKey] = Object.hasOwn(vault, vaultKey) ? vault[vaultKey] : undefined;
        vault[vaultKey] = record;
      }
      return vault;
    });

    try {
      const nextIndex = structuredClone(prevIndex);
      if (!nextIndex[store]) nextIndex[store] = { accounts: [], activeAccountId: "" };
      const accounts = nextIndex[store].accounts;
      const idx = accounts.findIndex((item) => item.id === accountId);
      const nextAccount = {
        id: accountId,
        label: accountSummary?.label || accountId,
        detail: accountSummary?.detail || "",
        createdAt: accounts[idx]?.createdAt || now,
        updatedAt: now
      };
      if (idx >= 0) accounts[idx] = nextAccount;
      else accounts.push(nextAccount);
      nextIndex[store].activeAccountId = accountId;
      if (typeof writeIndexOverride === "function") {
        await writeIndexOverride(nextIndex);
      } else {
        await writeIndex(nextIndex);
      }
      return { index: nextIndex, account: nextAccount };
    } catch (err) {
      await updateJson(VAULT_FILE, {}, (vault) => {
        for (const { vaultKey } of preparedRecords) {
          if (previousVaultRecords[vaultKey] === undefined) {
            delete vault[vaultKey];
          } else {
            vault[vaultKey] = previousVaultRecords[vaultKey];
          }
        }
        return vault;
      }).catch(() => {});
      throw err;
    }
  });
}

export async function listAccounts() {
  return readIndex();
}

export async function getActiveAccountId(store) {
  const index = await readIndex();
  return index[store]?.activeAccountId || "";
}

export async function setActiveAccountId(store, accountId) {
  return withFileLock(ACCOUNTS_FILE, () => setActiveAccountIdLocked(store, accountId));
}

async function setActiveAccountIdLocked(store, accountId) {
  const index = await readIndex({ strict: true });
  if (!index[store]) return { ok: false, reason: "invalid store", index };
  const exists = index[store].accounts.some((item) => item.id === accountId);
  if (!exists) return { ok: false, reason: "account not found", index };
  index[store].activeAccountId = accountId;
  await writeIndex(index);
  return { ok: true, index };
}

export async function upsertAccount(store, account) {
  if (!account?.id) throw new Error("upsertAccount requires account.id");
  return withFileLock(ACCOUNTS_FILE, () => upsertAccountLocked(store, account));
}

async function upsertAccountLocked(store, account) {
  const index = await readIndex({ strict: true });
  if (!index[store]) index[store] = { accounts: [], activeAccountId: "" };
  const list = index[store].accounts;
  const idx = list.findIndex((item) => item.id === account.id);
  const next = {
    id: account.id,
    label: account.label || account.id,
    detail: account.detail || "",
    createdAt: list[idx]?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  if (!index[store].activeAccountId) {
    index[store].activeAccountId = next.id;
  }
  await writeIndex(index);
  return { index, account: next };
}

async function pruneVaultForAccount(store, accountId) {
  const prefix = `${store}:${accountId}:`;
  await updateJson(VAULT_FILE, {}, (secrets) => {
    let changed = false;
    for (const key of Object.keys(secrets)) {
      if (key.startsWith(prefix)) {
        delete secrets[key];
        changed = true;
      }
    }
    return changed ? secrets : undefined;
  });
}

async function pruneCacheForAccount(store, accountId) {
  await updateJson(ACCOUNT_APP_CACHE_FILE, {}, (cache) => {
    if (!cache?.[store]?.[accountId]) return undefined;
    delete cache[store][accountId];
    return cache;
  });
}

/**
 * 新密钥要接替的 Apple 账号:Issuer ID 相同(同一团队)的其它账号。账号 ID 含 Key ID,
 * 轮换密钥后新旧是两个账号;旧账号要等绑定迁移落盘后才删,这里只查不改。
 */
export async function findSupersededAppleAccounts({ issuerId, accountId }) {
  const normalize = (value) => String(value || "").trim().toLowerCase();
  const target = normalize(issuerId);
  if (!target) return [];
  const index = await readIndex();
  const superseded = [];
  for (const { id } of index.apple.accounts) {
    if (id === accountId) continue;
    const fields = await readSecret("apple", "api-fields", { accountId: id }).catch(() => null);
    if (normalize(fields?.value?.issuerId) === target) superseded.push(id);
  }
  return superseded;
}

export async function removeAccount(store, accountId) {
  // 在账号索引锁内先清凭据与缓存、再移出索引：避免清理失败残留孤儿私钥，或与并发重绑互相覆盖。
  return withFileLock(ACCOUNTS_FILE, async () => {
    await pruneVaultForAccount(store, accountId);
    await pruneCacheForAccount(store, accountId);
    return removeAccountFromIndex(store, accountId);
  });
}

async function removeAccountFromIndex(store, accountId) {
  const index = await readIndex({ strict: true });
  if (!index[store]) return index;
  const remaining = index[store].accounts.filter((item) => item.id !== accountId);
  index[store].accounts = remaining;
  if (index[store].activeAccountId === accountId) {
    index[store].activeAccountId = remaining[0]?.id || "";
  }
  await writeIndex(index);
  return index;
}
