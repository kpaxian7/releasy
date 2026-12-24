import path from "node:path";
import { getElectronModule } from "./electronRuntime.js";
import { readJson, updateJson } from "./storage.js";
import { msg } from "./uiLanguage.js";

const VAULT_FILE = "secure-vault.json";
const SERVICE_NAME = "releasy";

let testSafeStorageOverride = null;

export function setSafeStorageForTests(customStorage) {
  testSafeStorageOverride = customStorage || null;
}

function resolveSafeStorage(customStorage) {
  if (customStorage) return customStorage;
  if (testSafeStorageOverride) return testSafeStorageOverride;
  return getElectronModule()?.safeStorage || null;
}

export function getEncryptionBackend(customStorage) {
  const storage = resolveSafeStorage(customStorage);
  if (storage && typeof storage.getSelectedStorageBackend === "function") {
    try {
      return storage.getSelectedStorageBackend() || "unknown";
    } catch {
      return "unknown";
    }
  }
  if (process.platform === "darwin") return "keychain";
  if (process.platform === "win32") return "dpapi";
  return "os_default";
}

/**
 * 检查操作系统级强加密是否可用：
 * Linux 下无桌面密钥环时 Electron safeStorage 会回退到 `basic_text`（固定硬编码密钥混淆），
 * `isEncryptionAvailable()` 仍可能返回 true，此处显式拒绝 `basic_text` 以保护 .p8 与服务账号私钥。
 */
export function isStrongEncryptionAvailable(customStorage) {
  const storage = resolveSafeStorage(customStorage);
  if (!storage || typeof storage.isEncryptionAvailable !== "function" || !storage.isEncryptionAvailable()) {
    return false;
  }
  if (typeof storage.getSelectedStorageBackend === "function") {
    try {
      if (storage.getSelectedStorageBackend() === "basic_text") {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * 被动检查加密后端可用性（不触发操作系统钥匙串弹窗）：
 * macOS 上调用 `safeStorage.isEncryptionAvailable()` 会立刻访问/创建钥匙串条目并在二进制变更时弹出密码框；
 * 启动与设置页只读展示使用本函数，仅在真正加密写入或解密已有凭据（encryptValue / decryptValue）时才触碰钥匙串。
 */
export function getPassiveEncryptionStatus(customStorage = undefined) {
  if (customStorage) {
    return {
      available: isStrongEncryptionAvailable(customStorage),
      backend: getEncryptionBackend(customStorage)
    };
  }
  const storage = resolveSafeStorage();
  if (!storage) {
    return { available: false, backend: "unavailable" };
  }
  if (process.platform === "darwin") {
    return { available: true, backend: "keychain" };
  }
  if (process.platform === "win32") {
    return { available: true, backend: "dpapi" };
  }
  const backend = getEncryptionBackend(storage);
  return {
    available: backend !== "basic_text" && backend !== "unknown",
    backend
  };
}

function assertStrongEncryption(customStorage) {
  const storage = resolveSafeStorage(customStorage);
  const backend = getEncryptionBackend(storage);
  if (backend === "basic_text") {
    throw new Error(
      msg(
        "当前 Linux 环境未启用系统密钥环（safeStorage 回退为不安全的 basic_text），已拒绝明文保存私钥。请启用 gnome-keyring 或 kwallet 后重试。",
        "System keyring is not active on this Linux session (Electron safeStorage fell back to insecure basic_text). Enable gnome-keyring or kwallet before storing private keys."
      )
    );
  }
  // Electron 45+ 已弃用同步 isEncryptionAvailable()：真实运行时内直接校验加解密方法存在并交由底层调用把关，
  // 既避免弃用警告，也保证仅在实际读写凭据时才触发系统钥匙串访问。
  if (!customStorage && !testSafeStorageOverride && storage && typeof storage.isAsyncEncryptionAvailable === "function") {
    if (typeof storage.encryptString !== "function" || typeof storage.decryptString !== "function") {
      throw new Error(
        msg(
          "当前系统未启用 Electron safeStorage 强加密，无法安全保存或读取敏感凭据。",
          "OS keychain encryption (Electron safeStorage) is unavailable; cannot securely store or read credentials."
        )
      );
    }
    return;
  }
  if (!isStrongEncryptionAvailable(storage)) {
    throw new Error(
      msg(
        "当前系统未启用 Electron safeStorage 强加密，无法安全保存或读取敏感凭据。",
        "OS keychain encryption (Electron safeStorage) is unavailable; cannot securely store or read credentials."
      )
    );
  }
}

export function encryptValue(value, customStorage) {
  const storage = resolveSafeStorage(customStorage);
  assertStrongEncryption(storage);
  return storage.encryptString(JSON.stringify(value)).toString("base64");
}

export function decryptValue(cipherText, customStorage) {
  const storage = resolveSafeStorage(customStorage);
  assertStrongEncryption(storage);
  if (typeof cipherText !== "string" || !cipherText) {
    throw new Error(msg("无效的密文记录。", "Invalid encrypted vault record."));
  }
  return JSON.parse(storage.decryptString(Buffer.from(cipherText, "base64")));
}

function buildVaultKey(store, key, accountId) {
  if (store === "global") return `global:${key}`;
  if (!accountId) return `${store}:${key}`;
  return `${store}:${accountId}:${key}`;
}

function parseVaultKey(rawKey) {
  const parts = rawKey.split(":");
  if (parts[0] === "global" && parts.length === 2) {
    return { store: "global", accountId: "", key: parts[1] };
  }
  if (parts.length === 3) {
    return { store: parts[0], accountId: parts[1], key: parts[2] };
  }
  if (parts.length === 2) {
    return { store: parts[0], accountId: "", key: parts[1] };
  }
  return { store: parts[0], accountId: "", key: parts.slice(1).join(":") };
}

export async function saveSecret(store, key, value, summary, options = {}) {
  const accountId = options.accountId || "";
  const record = {
    serviceName: SERVICE_NAME,
    updatedAt: new Date().toISOString(),
    cipherText: encryptValue(value, options.storage),
    summary,
    accountId
  };
  await updateJson(VAULT_FILE, {}, (secrets) => {
    secrets[buildVaultKey(store, key, accountId)] = record;
    return secrets;
  });
  return record;
}

export async function readSecret(store, key, options = {}) {
  const accountId = options.accountId || "";
  const secrets = await readJson(VAULT_FILE, {});
  const record = secrets[buildVaultKey(store, key, accountId)];
  if (!record) return null;
  return { ...record, value: decryptValue(record.cipherText, options.storage) };
}

/** 仅读取未加密的摘要元信息（如脱敏预览），不解密 cipherText、不访问系统钥匙串。 */
export async function readSecretSummary(store, key, options = {}) {
  const accountId = options.accountId || "";
  const secrets = await readJson(VAULT_FILE, {});
  const record = secrets[buildVaultKey(store, key, accountId)];
  if (!record || typeof record !== "object") return null;
  return {
    summary: record.summary,
    updatedAt: record.updatedAt,
    accountId: record.accountId || accountId
  };
}

export async function deleteSecret(store, key, options = {}) {
  const accountId = options.accountId || "";
  const vaultKey = buildVaultKey(store, key, accountId);
  let removed = false;
  await updateJson(VAULT_FILE, {}, (secrets) => {
    if (!(vaultKey in secrets)) return undefined;
    delete secrets[vaultKey];
    removed = true;
    return secrets;
  });
  return removed;
}

export async function listSecretSummaries(store) {
  const secrets = await readJson(VAULT_FILE, {});
  return Object.entries(secrets)
    .filter(([rawKey, record]) => rawKey.startsWith(`${store}:`) && record && typeof record === "object")
    .map(([rawKey, record]) => {
      const parsed = parseVaultKey(rawKey);
      return {
        key: rawKey,
        accountId: record.accountId || parsed.accountId || "",
        summary: record.summary,
        updatedAt: record.updatedAt
      };
    });
}

export function summarizeCredential(store, key, value, filePath) {
  if (store === "google" && key === "service-account") {
    return {
      label: value.client_email || path.basename(filePath || "service-account.json"),
      detail: value.project_id || "Google Cloud Service Account",
      fileName: filePath ? path.basename(filePath) : undefined
    };
  }

  if (store === "apple" && key === "p8-key") {
    return {
      label: filePath ? path.basename(filePath) : "AuthKey.p8",
      detail: "App Store Connect API Key",
      fileName: filePath ? path.basename(filePath) : undefined
    };
  }

  return {
    label: key,
    detail: store
  };
}
