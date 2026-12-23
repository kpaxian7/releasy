import crypto from "node:crypto";
import { sliceUnicode } from "../../../shared/limits.js";
import { fromAppleLocale, toAppleLocale } from "../../../shared/locales.js";
import { readSecret } from "../../services/vault.js";

export const ASC_BASE_URL = "https://api.appstoreconnect.apple.com";
export { fromAppleLocale, toAppleLocale };

function base64Url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function createAppStoreConnectToken({ issuerId, keyId, privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  // 留 30s 本地时钟快偏容忍，有效期 15 分钟（低于 Apple 20 分钟硬上限）
  const payload = base64Url(
    JSON.stringify({
      iss: issuerId,
      iat: now - 30,
      exp: now + 15 * 60,
      aud: "appstoreconnect-v1"
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363"
  });
  return `${signingInput}.${base64Url(signature)}`;
}

export async function readAppleApiCredentials(accountId) {
  let fields;
  let p8;
  try {
    fields = await readSecret("apple", "api-fields", { accountId });
    p8 = await readSecret("apple", "p8-key", { accountId });
  } catch (err) {
    return {
      ok: /** @type {const} */ (false),
      code: "VAULT_DECRYPT_FAILED",
      reason: `Credential vault decryption failed: ${err?.message || String(err)}`
    };
  }
  const issuerId = (fields?.value?.issuerId || "").trim();
  const keyId = (fields?.value?.keyId || "").trim();
  const privateKey = typeof p8?.value === "string" ? p8.value.trim() : "";

  if (!issuerId || !keyId) {
    return {
      ok: /** @type {const} */ (false),
      code: "MISSING_CREDENTIALS",
      reason: "missing App Store Connect API fields (issuerId/keyId)"
    };
  }
  if (!privateKey) {
    return { ok: /** @type {const} */ (false), code: "MISSING_CREDENTIALS", reason: "missing .p8 private key" };
  }

  return { ok: /** @type {const} */ (true), issuerId, keyId, privateKey };
}

export async function ascGet(url, token) {
  const { data } = await ascRequestRaw(url, token);
  return data;
}

export async function ascPost(url, token, body) {
  const { data } = await ascRequestRaw(url, token, {
    method: "POST",
    body: JSON.stringify(body)
  });
  return data;
}

export async function ascPatch(url, token, body) {
  const { data } = await ascRequestRaw(url, token, {
    method: "PATCH",
    body: JSON.stringify(body)
  });
  return data;
}

export async function ascDelete(url, token) {
  await ascRequestRaw(url, token, { method: "DELETE" });
}

// 瞬时网络错误(TLS 重置/连接中断/超时/DNS 抖动)——这些重试有意义。
// 注意:不含裸 "network" 词,避免误匹配到某些 4xx 报错正文里出现的 "network";
// 且带 httpStatus 标记的错误(HTTP 状态错误)一律不在此判定为瞬时(见 ascRequestRaw)。
const TRANSIENT_NETWORK_RE =
  /econnreset|etimedout|eai_again|enotfound|econnrefused|socket disconnected|socket hang up|fetch failed|terminated|timeouterror|\btls\b/i;

// 单次 ASC JSON 请求的超时:无超时时一个卡住的连接会让界面永远停在加载中
const ASC_REQUEST_TIMEOUT_MS = 60_000;

export function isTransientNetworkError(err) {
  // HTTP 状态错误(4xx/5xx)是我们自己构造、带 httpStatus 的——确定性错误,绝不当瞬时网络处理。
  if (typeof err?.httpStatus === "number") return false;
  const message = (err?.message || String(err || "")).toLowerCase();
  const code = String(err?.code || err?.cause?.code || "").toLowerCase();
  const name = String(err?.name || "").toLowerCase();
  return (
    TRANSIENT_NETWORK_RE.test(message) ||
    (code !== "" && TRANSIENT_NETWORK_RE.test(code)) ||
    (name !== "" && TRANSIENT_NETWORK_RE.test(name))
  );
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function ascRequestRaw(url, token, options = {}) {
  const method = options.method || "GET";
  // 只对幂等的 GET 做退避重试:POST/PATCH/DELETE 重试可能重复创建/产生 409,保持单次。
  const maxAttempts = method === "GET" ? 3 : 1;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {})
        },
        body: options.body,
        signal: AbortSignal.timeout(ASC_REQUEST_TIMEOUT_MS)
      });
      const text = await response.text();
      // 网关错误页(如 HTML 502)不是 JSON:解析失败不能吞掉状态码,按非 JSON 正文处理
      let data = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { errors: [{ detail: text.slice(0, 200) }] };
        }
      }
      if (!response.ok) {
        const error = new Error(`${response.status} ${formatAscErrors(data)}`);
        error.httpStatus = response.status;
        // 429/5xx 是服务端瞬时问题,可重试;4xx 直接抛出以便上层精确报错。
        if ((response.status === 429 || response.status >= 500) && attempt < maxAttempts) {
          lastError = error;
          const retryAfterRaw = response.headers.get("retry-after");
          const retryAfterSec = retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim()) ? Number(retryAfterRaw.trim()) : 0;
          const delayMs = retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 10_000) : attempt * 600;
          await sleep(delayMs);
          continue;
        }
        throw error;
      }
      return { status: response.status, data };
    } catch (err) {
      if (isTransientNetworkError(err) && attempt < maxAttempts) {
        lastError = err;
        await sleep(attempt * 600);
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error("App Store Connect request failed");
}

function formatAscErrors(data) {
  const errors = Array.isArray(data?.errors) ? data.errors : [];
  if (errors.length === 0) return "request failed";
  const formatItem = (item) => {
    const code = String(item?.code || "").trim();
    const text = String(item?.detail || item?.title || "").trim();
    const pointer = String(item?.source?.pointer || item?.source?.parameter || "").trim();
    const withPointer = pointer && text && !text.includes(pointer) ? `${text} (${pointer})` : text || pointer;
    if (code && withPointer && !withPointer.includes(code)) return `[${code}] ${withPointer}`;
    return withPointer || code || "error";
  };
  const parts = [];
  for (const err of errors) {
    const head = formatItem(err);
    const associated = Array.isArray(err?.meta?.associatedErrors)
      ? err.meta.associatedErrors
      : Object.values(err?.meta?.associatedErrors || {}).flat();
    if (associated.length) {
      const sub = associated
        .map((item) => formatItem(item))
        .filter(Boolean)
        .join("; ");
      parts.push(sub ? `${head} -> ${sub}` : head);
    } else {
      parts.push(head);
    }
  }
  return parts.join(" | ");
}

export function appleError(prefix, err) {
  return `${prefix}: ${err?.message || String(err)}`;
}

export function isCreateRelationshipBlocked(err) {
  return /relationship cannot be created in current state/i.test(err?.message || String(err));
}

// 创建本地化时 ASC 报 409「已存在,请改用更新」:多因 existing 列表过期 / ASC 读写延迟,
// 此时应重新拉取并改用更新(PATCH),而不是当作失败跳过。
export function isAlreadyExistsConflict(err) {
  const message = err?.message || String(err);
  return /\b409\b/.test(message) && /already exists/i.test(message);
}

export function isUnsupportedQueryParam(err, param) {
  const message = err?.message || String(err);
  return (
    message.includes(`parameter '${param}'`) &&
    /can ?not be used with this request/i.test(message)
  );
}

export function pickLocalization(items, defaultLocale) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const normalized = (defaultLocale || "").replace("_", "-").toLowerCase();
  return (
    items.find((item) => item.attributes?.locale?.toLowerCase() === normalized) ||
    items.find((item) => item.attributes?.locale?.toLowerCase().startsWith(normalized.split("-")[0])) ||
    items[0]
  );
}

export function findLocalizationByLocalCode(items, localCode) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const target = (localCode || "").replace("_", "-").toLowerCase();
  const targetApple = toAppleLocale(localCode || "").toLowerCase();
  return (
    items.find((item) => fromAppleLocale(item.attributes?.locale || "").toLowerCase() === target) ||
    items.find((item) => (item.attributes?.locale || "").toLowerCase() === targetApple) ||
    items.find((item) => (item.attributes?.locale || "").toLowerCase() === target) ||
    null
  );
}

export function stringAttr(value, max) {
  if (typeof value !== "string") return undefined;
  const next = value.trim();
  if (!next) return undefined;
  return max ? sliceUnicode(next, max) : next;
}

/**
 * 可清空的可选字段(副标题、宣传文本、营销网址等):本地为空而远端有值时发 null 清空远端,
 * 否则按 stringAttr。stringAttr 会把空串当「不发送」,用户删掉内容后远端永远留着旧值。
 */
export function clearableAttr(value, remoteValue, max) {
  const next = stringAttr(value, max);
  if (next !== undefined) return next;
  if (typeof value !== "string") return undefined;
  return typeof remoteValue === "string" && remoteValue.trim() ? null : undefined;
}

/** 新建本地化(POST)时没有可清空的远端值,去掉 null 项。 */
export function withoutNull(input) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null));
}

export function withoutUndefined(input) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

export function imageAssetUrl(asset, size = 512) {
  const url = typeof asset === "string" ? asset : asset?.templateUrl || asset?.url;
  if (!url) return "";
  return url
    .replace(/\{w\}/g, String(size))
    .replace(/\{h\}/g, String(size))
    .replace(/\{f\}/g, "png")
    .replace(/\{scale\}/g, "2")
    .replace(/\{format\}/g, "png");
}

export function imageAssetFrom(value) {
  if (!value || typeof value !== "object") return null;
  if (value.templateUrl || value.url) return value;
  return (
    imageAssetFrom(value.iconAsset) ||
    imageAssetFrom(value.iconAssetToken) ||
    imageAssetFrom(value.appStoreIcon) ||
    imageAssetFrom(value.imageAsset) ||
    null
  );
}

export function imageAssetUrlFromResource(resource, size = 512) {
  return imageAssetUrl(imageAssetFrom(resource?.attributes), size) || imageAssetUrl(imageAssetFrom(resource), size);
}

export function pickBuildIconUrl(icons, size = 512) {
  const items = Array.isArray(icons) ? icons : [];
  const preferred = items.filter(
    (item) =>
      item?.attributes?.iconType === "APP_STORE" ||
      /app store/i.test(item?.attributes?.name || "")
  );
  const ordered = [...preferred, ...items.filter((item) => !preferred.includes(item))];
  for (const item of ordered) {
    const url = imageAssetUrlFromResource(item, size);
    if (url) return url;
  }
  return "";
}

export function includedById(included) {
  const map = new Map();
  for (const item of Array.isArray(included) ? included : []) {
    if (item?.id) map.set(`${item.type || ""}:${item.id}`, item);
  }
  return map;
}

export function relationshipItems(resource, name) {
  const data = resource?.relationships?.[name]?.data;
  if (!data) return [];
  return Array.isArray(data) ? data : [data];
}

export function relatedIconUrl(resource, includedMap, size = 512) {
  const related = relationshipItems(resource, "appStoreIcon")
    .map((item) => includedMap.get(`${item.type || ""}:${item.id}`) || includedMap.get(`:${item.id}`))
    .filter(Boolean);
  return pickBuildIconUrl(related, size);
}

const CHUNK_UPLOAD_TIMEOUT_MS = 180_000;
const CHUNK_UPLOAD_MAX_ATTEMPTS = 3;

async function readChunkFromHandle(fileHandle, offset, length) {
  const buf = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const { bytesRead } = await fileHandle.read(buf, total, length - total, offset + total);
    if (bytesRead <= 0) break;
    total += bytesRead;
  }
  return buf.subarray(0, total);
}

// 预签名上传：必须用原生 fetch —— 不能带 Authorization、不能被强制 application/json（ascRequestRaw 会两者皆为）。
// 支持 Buffer（截图）与 fileHandle（大 IPA 按片流式读取，避免 >=2 GiB 时 fs.readFile 崩溃）；带超时、重试与 body 释放。
export async function putScreenshotChunks({
  uploadOperations,
  bytes = undefined,
  fileHandle = undefined,
  fileSize = undefined
}) {
  const totalSize = fileHandle ? Number(fileSize) || 0 : bytes.length;
  for (const op of uploadOperations || []) {
    if (!op?.url || !op?.method) continue;
    const offset = Number(op.offset) || 0;
    const length = Number(op.length) || Math.max(0, totalSize - offset);
    const chunk = fileHandle
      ? await readChunkFromHandle(fileHandle, offset, length)
      : bytes.subarray(offset, offset + length);
    /** @type {Record<string, string>} */
    const headers = {};
    for (const header of op.requestHeaders || []) {
      if (header?.name) headers[header.name] = String(header.value ?? "");
    }

    let lastErr = null;
    for (let attempt = 1; attempt <= CHUNK_UPLOAD_MAX_ATTEMPTS; attempt += 1) {
      try {
        const res = await fetch(op.url, {
          method: op.method,
          headers,
          body: chunk,
          signal: AbortSignal.timeout(CHUNK_UPLOAD_TIMEOUT_MS)
        });
        if (res.ok) {
          await res.body?.cancel().catch(() => {});
          lastErr = null;
          break;
        }
        const text = await res.text().catch(() => "");
        const err = new Error(`upload chunk ${res.status} @${offset}: ${text.slice(0, 200)}`);
        const retriable = res.status === 429 || res.status >= 500;
        if (!retriable || attempt >= CHUNK_UPLOAD_MAX_ATTEMPTS) throw err;
        lastErr = err;
      } catch (err) {
        lastErr = err;
        const retriable = isTransientNetworkError(err) || err?.name === "TimeoutError" || err?.name === "AbortError";
        if (!retriable || attempt >= CHUNK_UPLOAD_MAX_ATTEMPTS) throw err;
      }
      await sleep(attempt * 1500);
    }
    if (lastErr) throw lastErr;
  }
}
