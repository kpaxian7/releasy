import crypto from "node:crypto";
import { unicodeLength } from "../../shared/limits.js";
import { readAiTranslationRuntime } from "../services/aiConfig.js";
import { readJson, updateJson } from "../services/storage.js";
import { msg } from "../services/uiLanguage.js";

/**
 * 本地直连 OpenAI 兼容接口翻译适配器（BYOK，无任何自建服务端依赖）：
 * - 支持 OpenAI、DeepSeek、OpenRouter、Moonshot、通义千问、Gemini OpenAI 兼容端点及本地 Ollama / LM Studio；
 * - 按 Unicode 码点校验字符上限，超限时自动发起同语言压缩改写（shorten）；
 * - 本地落盘 LRU 翻译缓存（最多 600 条），避免重复消耗用户 Token。
 */

const TRANSLATE_TIMEOUT_MS = 60_000;
const CACHE_FILE = "translation-cache.json";
const MAX_CACHE_ENTRIES = 600;

function failed(reason, extra = {}) {
  return { translations: {}, provider: "fallback", fallback: true, reason, ...extra };
}

function charCount(text) {
  return unicodeLength(text);
}

function normalizeText(text) {
  return String(text || "").replace(/\r\n/g, "\n").trim();
}

function buildCacheKey({ baseUrl, model, sourceLang, targetLang, maxLength, normalizedText }) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([baseUrl, model, sourceLang, targetLang, maxLength ?? null, normalizedText]))
    .digest("hex");
}

function buildSystemPrompt(maxLength) {
  const lines = [
    "You are a professional translator for mobile app store listings and UI messages",
    "(title, subtitle, short description, full description, keywords, release notes, and store review notices).",
    "Translate the user-provided text from the source language into EACH target language.",
    "Return ONLY a valid JSON object whose keys are the EXACT target language codes provided,",
    "and whose values are the translated strings. Do NOT include markdown fences, commentary, or extra keys.",
    "Preserve original meaning, tone, line breaks, and placeholders such as {name} or %s."
  ];
  if (Number.isFinite(maxLength) && maxLength > 0) {
    lines.push(
      `HARD CONSTRAINT: each translated value MUST be AT MOST ${maxLength} characters long`,
      "(count Unicode characters including spaces and punctuation).",
      "If a literal translation exceeds the limit, rephrase concisely while preserving the core meaning. NEVER exceed the limit."
    );
  }
  return lines.join(" ");
}

function buildShortenSystemPrompt(maxLength) {
  return [
    "You are a professional copy editor for mobile app store metadata.",
    "For EACH entry in `items`, rewrite `text` in the SAME language so that the result is",
    `AT MOST ${maxLength} characters long (count characters including spaces and punctuation).`,
    "Preserve the core meaning, do NOT truncate abruptly, do NOT add ellipses, and do NOT switch languages.",
    "Return ONLY a valid JSON object whose keys are the EXACT language codes provided and whose values are the shortened strings."
  ].join(" ");
}

/** 兼容部分模型即使要求 JSON 仍包裹 ```json ... ``` 代码块的情况。 */
function parseJsonObject(rawContent) {
  const trimmed = String(rawContent || "").trim();
  if (!trimmed) throw new Error(msg("模型返回内容为空", "Model returned an empty response"));

  const candidates = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidates.unshift(fenceMatch[1].trim());
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // try next candidate
    }
  }
  throw new Error(msg("模型返回的内容不是有效的 JSON 对象", "Model response is not a valid JSON object"));
}

async function requestChatCompletion({ baseUrl, model, apiKey, messages, useJsonFormat = true }) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body = {
    model,
    temperature: 0.2,
    messages,
    ...(useJsonFormat ? { response_format: { type: "json_object" } } : {})
  };

  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS)
    });
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    throw new Error(
      timedOut
        ? msg("AI 翻译请求超时，请检查网络或模型响应速度", "AI translation request timed out; check your network or model latency")
        : msg(`无法连接 AI 接口（${baseUrl}）`, `Could not connect to AI endpoint (${baseUrl})`),
      { cause: err }
    );
  }

  // 部分兼容模型不支持 response_format: json_object（返回 400），自动降级重试一次
  if (res.status === 400 && useJsonFormat) {
    const errText = await res.text().catch(() => "");
    if (/response_format|json_object/i.test(errText)) {
      return requestChatCompletion({ baseUrl, model, apiKey, messages, useJsonFormat: false });
    }
    let detail;
    try {
      detail = JSON.parse(errText)?.error?.message || "";
    } catch {
      detail = errText.slice(0, 160);
    }
    throw new Error(
      detail
        ? msg(`AI 接口请求无效（400）：${detail}`, `Invalid AI request (400): ${detail}`)
        : msg("AI 接口请求无效（400）", "Invalid AI request (400)")
    );
  }

  if (!res.ok) {
    let detail = "";
    try {
      const errBody = await res.json();
      detail = errBody?.error?.message || "";
    } catch {
      // ignore
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        msg(
          "AI 接口鉴权失败（401/403），请在设置中检查 API Key 是否正确",
          "AI authentication failed (401/403); verify your API Key in Settings"
        )
      );
    }
    if (res.status === 429) {
      throw new Error(
        msg(
          "AI 接口触发限流或额度不足（429），请稍后重试",
          "AI rate limit or quota exceeded (429); try again later"
        )
      );
    }
    throw new Error(
      detail
        ? msg(`AI 接口错误（${res.status}）：${detail}`, `AI endpoint error (${res.status}): ${detail}`)
        : msg(`AI 接口返回错误（HTTP ${res.status}）`, `AI endpoint returned HTTP ${res.status}`)
    );
  }

  const json = await res.json().catch(() => null);
  if (!json || typeof json !== "object") {
    throw new Error(msg("AI 接口响应不是有效的 JSON", "AI endpoint response is not valid JSON"));
  }
  if (json.error) {
    throw new Error(
      json.error.message
        ? msg(`AI 接口错误：${json.error.message}`, `AI endpoint error: ${json.error.message}`)
        : msg("AI 接口返回错误", "AI endpoint returned an error")
    );
  }

  const content = json.choices?.[0]?.message?.content;
  return parseJsonObject(content);
}

async function readCachedTranslations({ baseUrl, model, sourceLanguage, targets, maxLength, normalizedText }) {
  const store = await readJson(CACHE_FILE, { entries: {} });
  const entries = store?.entries && typeof store.entries === "object" ? store.entries : {};
  const hits = {};
  const missing = [];
  for (const target of targets) {
    const key = buildCacheKey({ baseUrl, model, sourceLang: sourceLanguage, targetLang: target, maxLength, normalizedText });
    const hit = entries[key];
    if (typeof hit?.text === "string" && hit.text && (!maxLength || charCount(hit.text) <= maxLength)) {
      hits[target] = hit.text;
    } else {
      missing.push(target);
    }
  }
  return { hits, missing };
}

async function writeCachedTranslations({ baseUrl, model, sourceLanguage, maxLength, normalizedText, translations }) {
  const entriesToSave = Object.entries(translations).filter(
    ([, value]) => typeof value === "string" && value && (!maxLength || charCount(value) <= maxLength)
  );
  if (entriesToSave.length === 0) return;

  await updateJson(CACHE_FILE, { entries: {} }, (current) => {
    const entries = current?.entries && typeof current.entries === "object" ? { ...current.entries } : {};
    const now = Date.now();
    for (const [target, value] of entriesToSave) {
      const key = buildCacheKey({ baseUrl, model, sourceLang: sourceLanguage, targetLang: target, maxLength, normalizedText });
      entries[key] = { text: value, updatedAt: now };
    }
    const keys = Object.keys(entries);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys
        .sort((a, b) => (entries[a]?.updatedAt || 0) - (entries[b]?.updatedAt || 0))
        .slice(0, keys.length - MAX_CACHE_ENTRIES)
        .forEach((k) => delete entries[k]);
    }
    return { entries };
  });
}

export async function translate({ text, sourceLanguage, targetLanguages, maxLength }) {
  const normalizedText = normalizeText(text);
  const targets = (Array.isArray(targetLanguages) ? targetLanguages : [])
    .map((code) => String(code || "").trim())
    .filter(Boolean);
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Number(maxLength) : undefined;

  if (!normalizedText || targets.length === 0) {
    return { translations: {}, provider: "byok", fallback: false };
  }

  const runtime = await readAiTranslationRuntime();
  if (!runtime.configured) {
    return failed(
      msg(
        "尚未配置 AI 翻译，请先在「账号与设置 → AI 翻译」中填写 API Key",
        "AI translation is not configured; enter your API Key under Accounts & Settings → AI Translation"
      ),
      { unconfigured: true }
    );
  }

  const srcLang = String(sourceLanguage || "auto").trim() || "auto";
  const { hits, missing } = await readCachedTranslations({
    baseUrl: runtime.baseUrl,
    model: runtime.model,
    sourceLanguage: srcLang,
    targets,
    maxLength: limit,
    normalizedText
  });

  if (missing.length === 0) {
    return { translations: hits, provider: `byok:${runtime.model}`, fallback: false };
  }

  let raw;
  try {
    raw = await requestChatCompletion({
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      apiKey: runtime.apiKey,
      messages: [
        { role: "system", content: buildSystemPrompt(limit) },
        {
          role: "user",
          content: JSON.stringify({
            sourceLanguage: srcLang,
            targetLanguages: missing,
            text: normalizedText
          })
        }
      ]
    });
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }

  const fresh = {};
  for (const code of missing) {
    if (typeof raw[code] === "string" && raw[code].trim()) {
      fresh[code] = raw[code].trim();
    }
  }

  if (Object.keys(fresh).length === 0 && Object.keys(hits).length === 0) {
    return failed(
      msg(
        "模型未返回可用译文，请检查所选模型是否支持 JSON 输出",
        "Model returned no usable translations; verify that the selected model supports JSON output"
      )
    );
  }

  // 超限译文自动发起一次同语言压缩重写（与原先服务端保障一致）
  if (limit) {
    const overLimit = Object.fromEntries(
      Object.entries(fresh).filter(([, value]) => charCount(value) > limit)
    );
    if (Object.keys(overLimit).length > 0) {
      try {
        const shortened = await requestChatCompletion({
          baseUrl: runtime.baseUrl,
          model: runtime.model,
          apiKey: runtime.apiKey,
          messages: [
            { role: "system", content: buildShortenSystemPrompt(limit) },
            {
              role: "user",
              content: JSON.stringify({
                maxLength: limit,
                sourceLanguage: srcLang,
                sourceText: normalizedText,
                items: Object.fromEntries(
                  Object.entries(overLimit).map(([lang, val]) => [
                    lang,
                    { text: val, currentLength: charCount(val) }
                  ])
                )
              })
            }
          ]
        });
        for (const lang of Object.keys(overLimit)) {
          const candidate = typeof shortened[lang] === "string" ? shortened[lang].trim() : "";
          if (candidate && charCount(candidate) < charCount(fresh[lang])) {
            fresh[lang] = candidate;
          }
        }
      } catch {
        // 压缩重写失败时保留首次译文，交由渲染层字数红字提示用户微调
      }
    }
  }

  await writeCachedTranslations({
    baseUrl: runtime.baseUrl,
    model: runtime.model,
    sourceLanguage: srcLang,
    maxLength: limit,
    normalizedText,
    translations: fresh
  }).catch(() => {});

  return {
    translations: { ...hits, ...fresh },
    provider: `byok:${runtime.model}`,
    fallback: false
  };
}

/** 设置页「测试连接」：发起一次极简请求验证 Base URL、Model 与 API Key 是否可用。 */
export async function testAiTranslation(payload = {}) {
  let runtime;
  try {
    runtime = await readAiTranslationRuntime(payload);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  if (!runtime.configured) {
    return {
      ok: false,
      reason: msg(
        "当前服务商地址尚未配置对应的 API Key，请先填写并保存",
        "No API Key is saved for this provider URL yet; enter and save an API Key first"
      )
    };
  }
  const startedAt = Date.now();
  try {
    const parsed = await requestChatCompletion({
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      apiKey: runtime.apiKey,
      messages: [
        {
          role: "system",
          content: 'Translate the input into Simplified Chinese. Return ONLY JSON: {"zh-CN":"..."}'
        },
        { role: "user", content: "Ready to release" }
      ]
    });
    const sample = typeof parsed?.["zh-CN"] === "string" ? parsed["zh-CN"].trim() : "";
    if (!sample) {
      return {
        ok: false,
        reason: msg(
          "接口连通，但模型未按预期返回 JSON 结果",
          "Endpoint connected, but the model did not return the expected JSON result"
        )
      };
    }
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: runtime.model,
      sample
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
