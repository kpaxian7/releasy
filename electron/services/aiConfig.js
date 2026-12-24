import { readJson, writeJson } from "./storage.js";
import { msg } from "./uiLanguage.js";
import {
  deleteSecret,
  getPassiveEncryptionStatus,
  readSecret,
  readSecretSummary,
  saveSecret
} from "./vault.js";

const AI_CONFIG_FILE = "ai-translation.json";
const AI_VAULT_STORE = "global";
const AI_VAULT_KEY = "ai-translation-key";

export const DEFAULT_AI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_AI_MODEL = "gpt-4o-mini";

export function isLoopbackBaseUrl(baseUrl) {
  try {
    const { hostname } = new URL(baseUrl);
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

export function normalizeBaseUrl(raw) {
  let trimmed = String(raw || "").trim();
  if (!trimmed) return DEFAULT_AI_BASE_URL;
  trimmed = trimmed.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) {
    trimmed = trimmed.slice(0, -"/chat/completions".length).replace(/\/+$/, "");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      msg(
        "Base URL 格式不正确，请填写完整的 https://（或本机 http://127.0.0.1）地址",
        "Invalid Base URL format; enter a full https:// (or local http://127.0.0.1) URL"
      )
    );
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      msg(`不支持的协议：${parsed.protocol}`, `Unsupported URL protocol: ${parsed.protocol}`)
    );
  }
  // 禁止向非本机明文 http:// 端点发送 API Key
  if (parsed.protocol === "http:" && !isLoopbackBaseUrl(trimmed)) {
    throw new Error(
      msg(
        "非本机 AI 接口必须使用 https:// 加密连接，以防明文泄露 API Key",
        "Remote AI endpoints must use https:// to prevent sending your API Key in plaintext"
      )
    );
  }
  return trimmed;
}

export function baseUrlOrigin(baseUrl) {
  try {
    return new URL(normalizeBaseUrl(baseUrl)).origin.toLowerCase();
  } catch {
    return "";
  }
}

function maskApiKey(key) {
  const clean = String(key || "").trim();
  if (!clean) return "";
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

async function readStoredMeta() {
  const stored = await readJson(AI_CONFIG_FILE, {});
  const baseUrl =
    typeof stored?.baseUrl === "string" && stored.baseUrl.trim()
      ? stored.baseUrl.trim()
      : DEFAULT_AI_BASE_URL;
  const model =
    typeof stored?.model === "string" && stored.model.trim()
      ? stored.model.trim()
      : DEFAULT_AI_MODEL;
  const translateErrors = stored?.translateErrors === true;
  return { baseUrl, model, translateErrors };
}

/**
 * 按服务商 origin 隔离读取密钥：
 * - 新结构：{ keysByOrigin: { "https://api.openai.com": "sk-..." } }
 * - 兼容旧结构：{ apiKey: "sk-..." } 仅归属于当时已保存的 storedBaseUrl origin，绝不跨域名发送给其他预设服务商。
 */
async function readKeysByOrigin(storedBaseUrl, storage) {
  try {
    const secret = await readSecret(AI_VAULT_STORE, AI_VAULT_KEY, { storage });
    const val = secret?.value;
    if (!val || typeof val !== "object") return {};
    if (val.keysByOrigin && typeof val.keysByOrigin === "object") {
      return { ...val.keysByOrigin };
    }
    if (typeof val.apiKey === "string" && val.apiKey.trim()) {
      const origin = baseUrlOrigin(storedBaseUrl);
      return origin ? { [origin]: val.apiKey.trim() } : {};
    }
    return {};
  } catch {
    return {};
  }
}

/** 仅供主进程内部翻译适配器读取真实密钥，严格按目标 baseUrl origin 匹配，绝不跨服务商混用密钥。 */
export async function readAiTranslationRuntime(override = {}) {
  const stored = await readStoredMeta();
  let baseUrl = stored.baseUrl;
  if (override.baseUrl !== undefined) {
    baseUrl = normalizeBaseUrl(override.baseUrl);
  }
  const model =
    override.model !== undefined && String(override.model || "").trim()
      ? String(override.model).trim()
      : stored.model;
  const origin = baseUrlOrigin(baseUrl);
  const keysByOrigin = await readKeysByOrigin(stored.baseUrl, override.storage);
  const apiKey = origin && typeof keysByOrigin[origin] === "string" ? keysByOrigin[origin].trim() : "";
  const configured = Boolean(baseUrl && model && (apiKey || isLoopbackBaseUrl(baseUrl)));
  return { baseUrl, model, apiKey, configured, translateErrors: stored.translateErrors };
}

function buildMasksByOrigin(keysByOrigin) {
  /** @type {Record<string, string>} */
  const masks = {};
  for (const [orig, rawKey] of Object.entries(keysByOrigin || {})) {
    if (typeof rawKey === "string" && rawKey.trim()) {
      masks[orig] = maskApiKey(rawKey);
    }
  }
  return masks;
}

/** 返回渲染层可安全展示的脱敏配置；优先从凭据摘要读取脱敏掩码，未实际翻译前不触发系统钥匙串解密。 */
export async function getAiTranslationConfig(payload = {}) {
  const stored = await readStoredMeta();
  let targetBaseUrl = stored.baseUrl;
  if (typeof payload?.baseUrl === "string" && payload.baseUrl.trim()) {
    try {
      targetBaseUrl = normalizeBaseUrl(payload.baseUrl);
    } catch {
      targetBaseUrl = payload.baseUrl.trim();
    }
  }
  const origin = baseUrlOrigin(targetBaseUrl);
  let apiKeyPreview = "";
  const summaryEntry = await readSecretSummary(AI_VAULT_STORE, AI_VAULT_KEY);
  if (summaryEntry) {
    const masks = summaryEntry.summary?.masksByOrigin;
    if (masks && typeof masks === "object") {
      apiKeyPreview = origin && typeof masks[origin] === "string" ? masks[origin] : "";
    } else {
      // 仅旧版无 masksByOrigin 摘要的记录回退一次解密读取
      const keysByOrigin = await readKeysByOrigin(stored.baseUrl, payload.storage);
      const apiKey = origin && typeof keysByOrigin[origin] === "string" ? keysByOrigin[origin].trim() : "";
      apiKeyPreview = maskApiKey(apiKey);
    }
  }
  const hasApiKey = Boolean(apiKeyPreview);
  const configured = Boolean(targetBaseUrl && stored.model && (hasApiKey || isLoopbackBaseUrl(targetBaseUrl)));
  const enc = getPassiveEncryptionStatus(payload.storage);
  return {
    baseUrl: targetBaseUrl,
    model: stored.model,
    hasApiKey,
    apiKeyPreview,
    configured,
    encryptionAvailable: enc.available,
    encryptionBackend: enc.backend,
    translateErrors: stored.translateErrors
  };
}

/** 保存 AI 翻译配置；API Key 严格绑定到当前 baseUrl 的 origin，clearApiKey 仅清除当前 origin 的密钥。 */
export async function saveAiTranslationConfig(payload = {}) {
  const stored = await readStoredMeta();
  let baseUrl;
  try {
    baseUrl =
      payload.baseUrl !== undefined ? normalizeBaseUrl(payload.baseUrl) : normalizeBaseUrl(stored.baseUrl);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  const model =
    payload.model !== undefined ? String(payload.model || "").trim() : stored.model;
  if (!model) {
    return {
      ok: false,
      reason: msg(
        "请填写模型名称（例如 gpt-4o-mini、deepseek-chat）",
        "Please enter a model name (e.g., gpt-4o-mini, deepseek-chat)"
      )
    };
  }

  const translateErrors =
    payload.translateErrors !== undefined ? Boolean(payload.translateErrors) : stored.translateErrors;

  const origin = baseUrlOrigin(baseUrl);
  const keysByOrigin = await readKeysByOrigin(stored.baseUrl, payload.storage);

  if (payload.clearApiKey) {
    if (origin) delete keysByOrigin[origin];
    if (Object.keys(keysByOrigin).length === 0) {
      await deleteSecret(AI_VAULT_STORE, AI_VAULT_KEY);
    } else {
      try {
        const masksByOrigin = buildMasksByOrigin(keysByOrigin);
        await saveSecret(
          AI_VAULT_STORE,
          AI_VAULT_KEY,
          { keysByOrigin },
          {
            label: "AI Translation API Keys",
            detail: `${Object.keys(keysByOrigin).length} provider(s)`,
            masksByOrigin
          },
          { storage: payload.storage }
        );
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    }
  } else if (typeof payload.apiKey === "string" && payload.apiKey.trim()) {
    const nextKey = payload.apiKey.trim();
    if (origin) keysByOrigin[origin] = nextKey;
    try {
      const masksByOrigin = buildMasksByOrigin(keysByOrigin);
      await saveSecret(
        AI_VAULT_STORE,
        AI_VAULT_KEY,
        { keysByOrigin },
        {
          label: "AI Translation API Keys",
          detail: `${origin}: ${maskApiKey(nextKey)}`,
          masksByOrigin
        },
        { storage: payload.storage }
      );
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  await writeJson(AI_CONFIG_FILE, { baseUrl, model, translateErrors });

  const config = await getAiTranslationConfig({ baseUrl, storage: payload.storage });
  return { ok: true, config };
}
