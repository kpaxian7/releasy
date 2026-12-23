import { readJson, writeJson } from "./storage.js";
import { msg } from "./uiLanguage.js";
import {
  deleteSecret,
  getEncryptionBackend,
  isStrongEncryptionAvailable,
  readSecret,
  saveSecret
} from "./vault.js";

const AI_CONFIG_FILE = "ai-translation.json";
const AI_VAULT_STORE = "global";
const AI_VAULT_KEY = "ai-translation-key";

export const DEFAULT_AI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_AI_MODEL = "gpt-4o-mini";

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
        "Base URL 格式不正确，请填写完整的 http:// 或 https:// 地址",
        "Invalid Base URL format; enter a full http:// or https:// URL"
      )
    );
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      msg(`不支持的协议：${parsed.protocol}`, `Unsupported URL protocol: ${parsed.protocol}`)
    );
  }
  return trimmed;
}

export function isLoopbackBaseUrl(baseUrl) {
  try {
    const { hostname } = new URL(baseUrl);
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1" || hostname === "[::1]";
  } catch {
    return false;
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

async function readStoredKey() {
  try {
    const secret = await readSecret(AI_VAULT_STORE, AI_VAULT_KEY);
    const key = typeof secret?.value?.apiKey === "string" ? secret.value.apiKey.trim() : "";
    return key;
  } catch {
    return "";
  }
}

/** 仅供主进程内部翻译适配器读取真实密钥，绝不直接暴露给渲染进程。 */
export async function readAiTranslationRuntime() {
  const { baseUrl, model, translateErrors } = await readStoredMeta();
  const apiKey = await readStoredKey();
  const configured = Boolean(baseUrl && model && (apiKey || isLoopbackBaseUrl(baseUrl)));
  return { baseUrl, model, apiKey, configured, translateErrors };
}

/** 返回渲染层可安全展示的脱敏配置。 */
export async function getAiTranslationConfig() {
  const { baseUrl, model, apiKey, configured, translateErrors } = await readAiTranslationRuntime();
  return {
    baseUrl,
    model,
    hasApiKey: Boolean(apiKey),
    apiKeyPreview: maskApiKey(apiKey),
    configured,
    encryptionAvailable: isStrongEncryptionAvailable(),
    encryptionBackend: getEncryptionBackend(),
    translateErrors
  };
}

/** 保存 AI 翻译配置；支持部分字段更新，apiKey 为空且未传 clearApiKey 时保留已保存的密钥。 */
export async function saveAiTranslationConfig(payload = {}) {
  const stored = await readStoredMeta();
  let baseUrl;
  try {
    baseUrl =
      payload.baseUrl !== undefined ? normalizeBaseUrl(payload.baseUrl) : stored.baseUrl;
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

  await writeJson(AI_CONFIG_FILE, { baseUrl, model, translateErrors });

  if (payload.clearApiKey) {
    await deleteSecret(AI_VAULT_STORE, AI_VAULT_KEY);
  } else if (typeof payload.apiKey === "string" && payload.apiKey.trim()) {
    const nextKey = payload.apiKey.trim();
    try {
      await saveSecret(
        AI_VAULT_STORE,
        AI_VAULT_KEY,
        { apiKey: nextKey },
        { label: "AI Translation API Key", detail: maskApiKey(nextKey) }
      );
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  const config = await getAiTranslationConfig();
  return { ok: true, config };
}
