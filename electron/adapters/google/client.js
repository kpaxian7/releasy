import fs from "node:fs/promises";
import { androidpublisher } from "@googleapis/androidpublisher";
import { playdeveloperreporting } from "@googleapis/playdeveloperreporting";
import { JWT } from "google-auth-library";
import { GOOGLE_FIELD_LIMITS, sliceUnicode } from "../../../shared/limits.js";
import {
  PLAY_SUPPORTED_LANGS,
  fromPlayLanguage,
  toPlayLanguage
} from "../../../shared/locales.js";
import { readJson, updateJson } from "../../services/storage.js";
import { readSecret } from "../../services/vault.js";

/**
 * 按包名串行化 Google Play 的 edit 操作。Google 对同一 app 只允许一个进行中的 edit：
 * 并发 edits.insert 会让先前的 edit 失效，后续操作报 "This Edit has been deleted"。
 * 用按包名排队的异步锁，保证 insert→…→commit/delete 的生命周期互不交叠。
 * 不同 app（不同 key）并行不受影响。
 */
const googleEditChains = new Map();
export function acquireGoogleEditLock(packageName) {
  const key = packageName || "";
  const prev = googleEditChains.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  // 下一个等待者要等本次 gate 释放后才轮到（gate 只 resolve、不 reject，链不会断）
  googleEditChains.set(key, prev.then(() => gate));
  // 本次要等前一个释放后才拿到锁
  return prev.then(() => release);
}

// 瞬时网络错误（TLS 重置/连接中断/超时/DNS 抖动）——重试有意义。常见于到 googleapis.com 的不稳定链路，
// 比如「Client network socket disconnected before secure TLS connection was established」。
const TRANSIENT_GOOGLE_RE =
  /econnreset|etimedout|eai_again|enotfound|econnrefused|socket disconnected|socket hang up|fetch failed|terminated|\btls\b|network socket/i;

export function googleHttpStatus(err) {
  if (typeof err?.response?.status === "number") return err.response.status;
  if (typeof err?.status === "number") return err.status;
  return typeof err?.code === "number" ? err.code : null;
}

export function isTransientGoogleError(err) {
  // googleapis 抛 HTTP 错误时带数字状态：4xx 是确定性错误（如 “Only releases ... draft”）不重试，
  // 仅 429 / 5xx 视作服务端瞬时问题。纯网络错误没有 HTTP 状态，按错误码/正文判定。
  const httpStatus = googleHttpStatus(err);
  if (httpStatus != null) return httpStatus === 429 || httpStatus >= 500;
  const message = (err?.message || String(err || "")).toLowerCase();
  const code = String(err?.code || err?.cause?.code || "").toLowerCase();
  return TRANSIENT_GOOGLE_RE.test(message) || (code !== "" && TRANSIENT_GOOGLE_RE.test(code));
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 单次 Play API 请求超时(上传类调用单独传 timeout:0 不限时)。没有超时时一个卡住的请求会一直
// 占着按包名的 edit 锁,之后该应用的所有操作都排队卡死。
export const GOOGLE_REQUEST_TIMEOUT_MS = 90_000;
// 截图单张只有几 MB:上传给有限超时,连接卡住时能报错并释放 edit 锁
export const GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS = 180_000;
export const GOOGLE_IMAGE_DOWNLOAD_TIMEOUT_MS = 30_000;
// AAB 上传使用有限总超时（30 分钟），避免半开 TCP 连接永久挂死 edit 锁
export const GOOGLE_BUNDLE_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;

// 「请求肯定没送达」的网络错误:只有这类错误对 commit/上传这种非幂等调用重试才安全。
// 连接建立后的中断(ECONNRESET/socket hang up/5xx)可能已在服务端生效,再提交一次会 4xx,
// 把实际已上线的发布误报为失败。
export function isPreSendGoogleError(err) {
  if (typeof err?.response?.status === "number") return false;
  const message = (err?.message || String(err || "")).toLowerCase();
  const code = String(err?.code || err?.cause?.code || "").toLowerCase();
  return (
    /before secure tls connection was established|econnrefused|enotfound|eai_again/.test(message) ||
    ["econnrefused", "enotfound", "eai_again"].includes(code)
  );
}

/** 对单次 Google Play API 调用做退避重试（仅瞬时网络/429/5xx）。fn 每次重试都重新执行（含重建上传流）。 */
export async function withGoogleRetry(label, fn, { attempts = 3, logs, retryIf = isTransientGoogleError } = /** @type {any} */ ({})) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (retryIf(err) && attempt < attempts) {
        if (logs) logs.push(`Transient error on ${label} (attempt ${attempt}/${attempts}): ${err?.message || err}. Retrying…`);
        await sleep(attempt * 800);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

// 密钥本身被拒:token 端点的 OAuth 错误(密钥已删除或停用、服务账号不存在、本机时间偏差),或私钥解不开
// (ERR_OSSL_*)。只认这几种:网络、超时、限流时并没有验证成,不能说密钥无效。
const GOOGLE_AUTH_REJECTED_ERRORS = ["invalid_grant", "invalid_client", "unauthorized_client"];

export function isGoogleAuthRejected(err) {
  return (
    GOOGLE_AUTH_REJECTED_ERRORS.includes(err?.response?.data?.error) ||
    String(err?.code || "").startsWith("ERR_OSSL")
  );
}

const GOOGLE_API_DISABLED_RE = /has not been used in project|it is disabled|SERVICE_DISABLED/i;
const GOOGLE_PUBLISHER_PROBE_PACKAGE = "com.releasy.publisher.probe";
const GOOGLE_PUBLISHER_PROBE_TIMEOUT_MS = 5_000;

// Android Publisher 整体用不了的错误:API 未启用,或服务账号没权限。404(应用还没首发)只影响单个应用,不算。
export function googlePublisherIssue(err) {
  const reason = googleErrorMessage(err);
  if (GOOGLE_API_DISABLED_RE.test(reason)) return { kind: "api-disabled", reason };
  const status = googleHttpStatus(err);
  return status === 401 || status === 403 ? { kind: "denied", reason } : null;
}

// 列表走 Reporting API,看不出 Android Publisher 能不能用。有应用时读图标已经在试,不用多发请求;
// 没有应用可试时用不存在的包名发一次只读请求,只看「API 未启用」:这项检查先于包名校验,其余回应都忽略。
export async function probeGooglePublisherApi(publisher) {
  try {
    await withTimeout(
      publisher.reviews.list({ packageName: GOOGLE_PUBLISHER_PROBE_PACKAGE, maxResults: 1 }),
      GOOGLE_PUBLISHER_PROBE_TIMEOUT_MS,
      "Android Publisher probe timed out"
    );
    return null;
  } catch (err) {
    const issue = googlePublisherIssue(err);
    return issue?.kind === "api-disabled" ? issue : null;
  }
}


export const GOOGLE_CHANGES_IN_REVIEW = "CHANGES_ALREADY_IN_REVIEW";

export function isGoogleChangesInReviewError(err) {
  const details = err?.response?.data?.error?.details;
  if (Array.isArray(details) && details.some((item) => item?.reason === GOOGLE_CHANGES_IN_REVIEW)) return true;
  return /already have changes in review/i.test(googleErrorMessage(err));
}

export function isChangesNotSentForReviewRequired(err) {
  const status = googleHttpStatus(err);
  if (status && status !== 400) return false;
  return /changesNotSentForReview|cannot be sent for review automatically/i.test(googleErrorMessage(err));
}

// ===== Google Play 送审与线上服务状态判定 =====
// Android Publisher API 的 TrackRelease.status === "completed" 仅代表「目标发布比例为 100% 全量」，
// 并不代表已送审或已上线：在 Play Console 填好 AAB 与信息但停留在「尚未送审的更改」时，
// production 轨道上的 release 同样是 status="completed"。这里结合：
//  1) Play Developer Reporting API (apps.fetchReleaseFilterOptions) 返回的真实在线 servingReleases；
//  2) 首次发布/无在线版本时的公开商店页状态码（404 = 确认从未上架）；
//  3) 本机提交记录（google-release-state.json：区分已送审审核中 vs changesNotSentForReview 尚未送审），
// 精准区分 LIVE(已上架) / IN_REVIEW(审核中) / NOT_SENT_FOR_REVIEW(尚未送审，仍可编辑)。
const GOOGLE_RELEASE_STATE_FILE = "google-release-state.json";
const SERVING_STATE_CACHE_TTL_MS = 10_000;
const servingStateCache = new Map();

export function invalidateGoogleServingCache(packageName) {
  if (packageName) servingStateCache.delete(packageName);
}

export async function readGoogleReleaseState(packageName) {
  if (!packageName) return { submittedCodes: [], submittedSet: new Set(), notSentForReview: false };
  const all = await readJson(GOOGLE_RELEASE_STATE_FILE, {}).catch(() => ({}));
  const entry = all?.[packageName];
  const submittedCodes = Array.isArray(entry?.submittedCodes)
    ? entry.submittedCodes.map(String).filter(Boolean)
    : [];
  return {
    submittedCodes,
    submittedSet: new Set(submittedCodes),
    notSentForReview: entry?.notSentForReview === true
  };
}

export async function writeGoogleReleaseState(packageName, mutator) {
  if (!packageName) return;
  await updateJson(GOOGLE_RELEASE_STATE_FILE, {}, (all) => {
    const prev = all[packageName] && typeof all[packageName] === "object"
      ? all[packageName]
      : { submittedCodes: [], notSentForReview: false };
    const next = mutator({
      submittedCodes: Array.isArray(prev.submittedCodes) ? prev.submittedCodes.map(String).filter(Boolean) : [],
      notSentForReview: prev.notSentForReview === true
    });
    if (!next) return undefined;
    const deduped = Array.from(new Set((next.submittedCodes || []).map(String).filter(Boolean)));
    const normalized = {
      submittedCodes: deduped,
      notSentForReview: Boolean(next.notSentForReview),
      updatedAt: new Date().toISOString()
    };
    if (
      JSON.stringify(prev.submittedCodes || []) === JSON.stringify(normalized.submittedCodes) &&
      Boolean(prev.notSentForReview) === normalized.notSentForReview
    ) {
      return undefined;
    }
    all[packageName] = normalized;
    return all;
  }).catch(() => {});
}

export async function probePlayStoreLiveStatus(packageName) {
  if (!packageName) return null;
  const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}&hl=en`;
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "accept-language": "en-US,en;q=0.9"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(6_000)
    });
    const status = res.status;
    await res.body?.cancel().catch(() => {});
    if (status === 404) return false;
    if (res.ok) return true;
    return null;
  } catch {
    return null;
  }
}

export async function probeGoogleServingState(google, auth, packageName, { checkPlayStore = true } = /** @type {any} */ ({})) {
  const cached = servingStateCache.get(packageName);
  if (cached && Date.now() - cached.at < SERVING_STATE_CACHE_TTL_MS && (!checkPlayStore || cached.checkedStore)) {
    return cached.value;
  }

  const servingProductionCodes = new Set();
  const servingReviewedCodes = new Set();
  let reportingStatus;

  try {
    const reporting = google.playdeveloperreporting({ version: "v1beta1", auth });
    const res = await withTimeout(
      reporting.apps.fetchReleaseFilterOptions({ name: `apps/${packageName}` }),
      8_000,
      "Google Play serving release check timed out"
    );
    const tracks = res?.data?.tracks || [];
    for (const track of tracks) {
      const type = String(track?.type || "").toUpperCase();
      const displayName = String(track?.displayName || "").trim().toLowerCase();
      const isProduction = type === "PRODUCTION" || displayName === "production";
      const isInternal = type === "INTERNAL" || displayName === "internal";
      for (const rel of track?.servingReleases || []) {
        for (const code of rel?.versionCodes || []) {
          const str = String(code || "").trim();
          if (!str) continue;
          if (isProduction) servingProductionCodes.add(str);
          if (!isInternal) servingReviewedCodes.add(str);
        }
      }
    }
    reportingStatus = "ok";
  } catch (err) {
    const status = googleHttpStatus(err);
    reportingStatus = status === 404 ? "not_found" : "unavailable";
  }

  let playStoreLive = null;
  const shouldCheckStore = checkPlayStore && servingProductionCodes.size === 0;
  if (shouldCheckStore) {
    playStoreLive = await probePlayStoreLiveStatus(packageName);
  }

  const value = {
    reportingStatus,
    servingProductionCodes,
    servingReviewedCodes,
    playStoreLive
  };
  servingStateCache.set(packageName, { at: Date.now(), checkedStore: shouldCheckStore, value });
  return value;
}

export function isProductionReleaseServing(versionCodes, serving, persisted) {
  const codes = (versionCodes || []).map(String).filter(Boolean);
  if (!serving) return true;
  // Reporting API 已返回明确在线服务的正式版构建集合：集合外的构建一定尚未上线（处于待送审或审核中）
  if (serving.servingProductionCodes.size > 0) {
    return codes.length > 0 && codes.some((code) => serving.servingProductionCodes.has(code));
  }
  // 无任何在线正式版构建时：
  //  - 公开商店页 404 → 应用从未上架；
  //  - 本机最近一次提交被迫走 changesNotSentForReview，或该构建正在等首次过审 → 尚未上架；
  //  - Reporting API 明确返回空/404 且商店页也非 200 → 尚未上架（若商店页已 200，兼容刚上架几分钟内统计延迟）。
  if (serving.playStoreLive === false) return false;
  if (persisted?.notSentForReview) return false;
  if (codes.length > 0 && codes.some((code) => persisted?.submittedSet?.has(code))) return false;
  if (serving.reportingStatus === "ok" || serving.reportingStatus === "not_found") {
    return serving.playStoreLive === true;
  }
  return true;
}

export async function commitGoogleEdit(publisher, { packageName, editId }, { cancelInReview = false } = /** @type {any} */ ({})) {
  // 默认严格采用 ERROR_IF_IN_REVIEW，绝不凭本地进程记忆静默撤回可能由团队成员在 Play Console 发起的审核；
  // 仅当上层显式传入 cancelInReview: true（用户明确确认覆盖当前审核）时才使用 CANCEL_IN_REVIEW_AND_SUBMIT。
  const changesInReviewBehavior =
    cancelInReview === true ? "CANCEL_IN_REVIEW_AND_SUBMIT" : "ERROR_IF_IN_REVIEW";
  try {
    const result = await publisher.edits.commit({ packageName, editId, changesInReviewBehavior });
    invalidateGoogleServingCache(packageName);
    await writeGoogleReleaseState(packageName, (prev) => ({
      ...prev,
      notSentForReview: false
    }));
    return result;
  } catch (err) {
    // 被拒 / 政策受阻 / 草稿应用要求显式 changesNotSentForReview=true：对同一 edit 重试提交，不丢弃改动
    if (isChangesNotSentForReviewRequired(err)) {
      const result = await publisher.edits.commit({
        packageName,
        editId,
        changesInReviewBehavior,
        changesNotSentForReview: true
      });
      invalidateGoogleServingCache(packageName);
      await writeGoogleReleaseState(packageName, (prev) => ({
        ...prev,
        notSentForReview: true
      }));
      return { ...result, changesNotSentForReview: true };
    }
    if (!isGoogleChangesInReviewError(err)) throw err;
    throw new Error(
      `${GOOGLE_CHANGES_IN_REVIEW}: this app already has changes in review, so nothing was submitted. ` +
        "Wait for the review to finish, or cancel it in Play Console, then try again.",
      { cause: err }
    );
  }
}

export function googleErrorMessage(err) {
  return err?.errors?.[0]?.message ||
    err?.response?.data?.error?.message ||
    err?.message ||
    String(err);
}

export async function withTimeout(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 建立已授权的 Android Publisher 凭证。授权请求必须带超时:它在持有包名 edit 锁期间执行,
 * 连接建立后一直没有响应时(代理 / VPN 下出现过)不会返回,锁也就不释放——同一个包之后的所有操作
 * 都排在它后面,提交或新建版本的整窗遮罩解不开,只能强制退出。
 */
export async function authorizeGooglePublisher(google, serviceAccount) {
  const auth = new google.auth.JWT({
    email: serviceAccount.client_email,
    key: serviceAccount.private_key,
    scopes: [
      "https://www.googleapis.com/auth/androidpublisher",
      "https://www.googleapis.com/auth/playdeveloperreporting"
    ]
  });
  await withTimeout(auth.authorize(), 15_000, "Google Play authorization timed out");
  return auth;
}

export { PLAY_SUPPORTED_LANGS, fromPlayLanguage, toPlayLanguage };

export const TRACK_MAP = {
  production: "production",
  "open-testing": "beta",
  "closed-testing": "alpha",
  internal: "internal"
};

export function buildLocalizedReleaseNotes(
  metadataForStore,
  defaultLocale,
  { includeTranslations = true, extraSupportedLangs = undefined } = /** @type {any} */ ({})
) {
  if (!metadataForStore) return [];
  const seen = new Set();
  const notes = [];
  const isSupported = (lang) =>
    PLAY_SUPPORTED_LANGS.has(lang) || Boolean(extraSupportedLangs?.has(lang));

  const primaryLocale = defaultLocale || metadataForStore.defaultLocale || "en";
  const primaryText = metadataForStore.primary?.releaseNotes?.trim();
  if (primaryText) {
    const language = toPlayLanguage(primaryLocale);
    if (isSupported(language)) {
      notes.push({ language, text: sliceUnicode(primaryText, GOOGLE_FIELD_LIMITS.releaseNotes) });
      seen.add(language);
    }
  }

  if (includeTranslations) {
    const translations = metadataForStore.translations || {};
    for (const [code, locale] of Object.entries(translations)) {
      const text = locale?.releaseNotes?.trim();
      if (!text) continue;
      const language = toPlayLanguage(code);
      if (seen.has(language) || !isSupported(language)) continue;
      notes.push({ language, text: sliceUnicode(text, GOOGLE_FIELD_LIMITS.releaseNotes) });
      seen.add(language);
    }
  }
  return notes;
}

// 发布前置条件不满足(凭据/包名/安装包/依赖缺失):明确返回 error。曾返回 status:"prepared",
// 渲染层把非 error 都当作「已提交」,界面提示发布成功、清掉已选 versionCode,实际什么也没发生。
export function preparedFallback({ fileName, track, reason, extraLogs = [] }) {
  return {
    status: "error",
    stage: "preflight",
    reason,
    submittedAt: new Date().toISOString(),
    logs: [
      `Google Play publish not started (${fileName || "no artifact"} → ${track || "production"}): ${reason}.`,
      ...extraLogs
    ]
  };
}

export async function fileExists(p) {
  if (!p) return false;
  try {
    const stat = await fs.stat(p);
    return stat.isFile();
  } catch {
    return false;
  }
}

const googleApis = {
  androidpublisher,
  playdeveloperreporting,
  auth: { JWT }
};

export function getGoogleApis() {
  return googleApis;
}

/**
 * 读取 Google 服务账号凭据，明确区分「凭据未配置」与「钥匙串解密失败」（不静默吞掉解密异常）。
 */
export async function readGoogleServiceAccount(accountId, explicitCredentials) {
  if (explicitCredentials) {
    if (!explicitCredentials?.client_email || !explicitCredentials?.private_key) {
      return { ok: false, code: "MISSING_CREDENTIALS", reason: "missing service-account credential" };
    }
    return { ok: true, serviceAccount: explicitCredentials };
  }
  let credential;
  try {
    credential = await readSecret("google", "service-account", { accountId });
  } catch (err) {
    return {
      ok: false,
      code: "VAULT_DECRYPT_FAILED",
      reason: `Credential vault decryption failed: ${err?.message || String(err)}`
    };
  }
  const serviceAccount = credential?.value || null;
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, code: "MISSING_CREDENTIALS", reason: "missing service-account credential" };
  }
  return { ok: true, serviceAccount };
}

/**
 * Google Play Edit 事务统一生命周期包装器：
 * 「按包名加锁 → JWT 授权 → edits.insert → 执行业务回调 → 只读或异常时自动 edits.delete → finally 解锁」。
 */
export async function withGoogleEdit(
  {
    packageName,
    accountId = undefined,
    credentials = undefined,
    readOnly = false,
    retryInsert = false,
    logs = [],
    publisherOverride = undefined
  },
  fn
) {
  const resolvedPackageName = String(packageName || "").trim();
  if (!resolvedPackageName) {
    throw new Error("missing packageName / selected app");
  }
  let serviceAccount = credentials || null;
  if (!serviceAccount && !publisherOverride) {
    const cred = await readGoogleServiceAccount(accountId);
    if (!cred.ok) {
      const err = new Error(cred.reason);
      err.code = cred.code;
      throw err;
    }
    serviceAccount = cred.serviceAccount;
  }

  const releaseLock = await acquireGoogleEditLock(resolvedPackageName);
  let publisher = publisherOverride || null;
  let editId = "";
  let finalized = false;
  const markFinalized = () => {
    finalized = true;
  };
  const discardEdit = async () => {
    if (publisher && editId && !finalized) {
      finalized = true;
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
    }
  };

  try {
    const google = getGoogleApis();
    let auth = null;
    if (!publisher) {
      auth = await authorizeGooglePublisher(google, serviceAccount);
      if (serviceAccount?.client_email) {
        logs.push(`Authorized as ${serviceAccount.client_email}.`);
      }
      publisher = google.androidpublisher({
        version: "v3",
        auth,
        timeout: GOOGLE_REQUEST_TIMEOUT_MS,
        retry: false
      });
    }
    const insertCall = () => publisher.edits.insert({ packageName: resolvedPackageName });
    const insertRes = retryInsert
      ? await withGoogleRetry("edits.insert", insertCall, { logs })
      : await insertCall();
    editId = insertRes.data.id;
    logs.push(readOnly ? `Opened read-only edit ${editId} for ${resolvedPackageName}.` : `Opened edit ${editId}.`);

    const commit = async (commitOpts = {}) => {
      const res = await commitGoogleEdit(
        publisher,
        { packageName: resolvedPackageName, editId },
        commitOpts
      );
      finalized = true;
      logs.push(`Committed edit ${res?.data?.id || editId}.`);
      return res;
    };

    const result = await fn({
      google,
      auth,
      publisher,
      editId,
      packageName: resolvedPackageName,
      serviceAccount,
      logs,
      commit,
      discardEdit,
      markFinalized
    });

    if (readOnly && !finalized) {
      await discardEdit();
      logs.push(`Discarded read-only edit ${editId}.`);
    }
    return result;
  } catch (err) {
    await discardEdit();
    throw err;
  } finally {
    releaseLock();
  }
}

/**
 * 主语言 listing:请求的语言存在才用它;否则用应用在 Play 上设置的默认语言,再退到第一个。
 * 曾直接退到 listings[0] 而渲染层仍沿用请求的 zh-CN 标签,推送时会新建一个装着英文的 zh-CN listing。
 */
export function pickPrimaryListing(listings, defaultLocale, defaultLanguage) {
  if (!Array.isArray(listings) || listings.length === 0) return null;
  const preferred = toPlayLanguage(defaultLocale || "en");
  return (
    listings.find((item) => item.language === preferred) ||
    (defaultLanguage ? listings.find((item) => item.language === defaultLanguage) : null) ||
    listings[0]
  );
}

export function sameVersionCodes(left = [], right = []) {
  const a = left.map(String).sort();
  const b = right.map(String).sort();
  if (!a.length || !b.length || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

export function pickTrackRelease(tracks = [], trackId, versionCodes = []) {
  // 只看指定轨道(缺省 production):曾退到 tracks[0],可能读到内部测试轨道的说明
  const selectedTrack = tracks.find((item) => item.track === (trackId || "production"));
  if (!selectedTrack) return { track: null, release: null };
  const releases = selectedTrack.releases || [];
  const hasCodes = Array.isArray(versionCodes) && versionCodes.length > 0;
  let release;
  if (hasCodes) {
    // 精确匹配构建;匹配不到时不拿别的 release 的说明顶替
    release = releases.find((item) => sameVersionCodes(item.versionCodes || [], versionCodes)) || null;
  } else {
    // 无 versionCode(草稿):优先读草稿 release 的说明,别回落到线上首个 release(读到旧版本说明)
    const drafts = releases.filter((item) => item.status === "draft");
    release = drafts.find((item) => !(item.versionCodes || []).length) || drafts[0] || releases[0] || null;
  }
  return { track: selectedTrack, release };
}

