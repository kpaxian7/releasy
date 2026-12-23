import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parsePlistStrings, readZipEntry } from "../../services/archive.js";
import {
  ASC_BASE_URL,
  appleError,
  ascDelete,
  ascGet,
  ascPatch,
  ascPost,
  clearableAttr,
  createAppStoreConnectToken,
  findLocalizationByLocalCode,
  fromAppleLocale,
  imageAssetFrom,
  imageAssetUrl,
  imageAssetUrlFromResource,
  includedById,
  isAlreadyExistsConflict,
  isCreateRelationshipBlocked,
  isUnsupportedQueryParam,
  pickBuildIconUrl,
  pickLocalization,
  putScreenshotChunks,
  readAppleApiCredentials,
  relatedIconUrl,
  relationshipItems,
  sleep,
  stringAttr,
  toAppleLocale,
  withoutNull,
  withoutUndefined
} from "./client.js";

export const TRACK_INTENT_LABEL = {
  testflight: "TestFlight",
  "app-store-review": "App Store Review"
};

export async function fileExists(p) {
  if (!p) return false;
  try {
    const stat = await fs.stat(p);
    return stat.isFile();
  } catch {
    return false;
  }
}

export function runCommand(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      resolve({ code: -1, stdout, stderr, error: err.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export async function findAltool() {
  const result = await runCommand("xcrun", ["--find", "altool"]);
  if (result.code !== 0) return null;
  const trimmed = result.stdout.trim();
  return trimmed || null;
}

export const KEY_ID_PATTERN = /^[A-Z0-9]{8,}$/;
export const ISSUER_ID_PATTERN = /^[0-9a-f-]{30,}$/i;

export function lastLines(text, count) {
  if (!text) return "";
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-count)
    .join(" | ");
}

function maskToken(value) {
  if (!value || value.length < 6) return "[redacted]";
  return `${value.slice(0, 3)}...${value.slice(-2)}`;
}

export function maskKnownSecrets(text, values) {
  if (!text) return "";
  return values.reduce((current, value) => {
    if (!value) return current;
    return current.split(value).join(maskToken(value));
  }, text);
}

export const BUILD_FAIL_STATES = new Set(["FAILED", "INVALID"]);
export const DEFAULT_POLL_INTERVAL_MS = 30000;
export const DEFAULT_POLL_MAX_MS = 2 * 60 * 1000;
export const PUBLISH_STAGE = {
  preflight: "preflight",
  uploading: "uploading",
  polling: "polling-build",
  encryption: "encryption-declaration",
  binding: "binding-build",
  creating: "creating-submission",
  item: "creating-submission-item",
  submitting: "submitting",
  submitted: "submitted"
};

export function publishErrorResult({ stage = PUBLISH_STAGE.uploading, reason, extraLogs = [] }) {
  return {
    status: "error",
    stage,
    submittedAt: new Date().toISOString(),
    reason,
    logs: [...extraLogs, reason]
  };
}

export async function lookupBuild({ token, buildId }) {
  const url = new URL(`/v1/builds/${buildId}`, ASC_BASE_URL);
  url.searchParams.set(
    "fields[builds]",
    "version,uploadedDate,processingState,usesNonExemptEncryption,expired"
  );
  const res = await ascGet(url.toString(), token);
  return res.data || null;
}

async function readBuildPreReleaseVersion({ token, buildId, logs }) {
  if (!buildId) return null;
  const url = new URL(`/v1/builds/${buildId}/preReleaseVersion`, ASC_BASE_URL);
  url.searchParams.set("fields[preReleaseVersions]", "version,platform");
  try {
    const res = await ascGet(url.toString(), token);
    return res.data || null;
  } catch (err) {
    logs?.push(`Pre-release version lookup skipped for build ${buildId}: ${err?.message || String(err)}.`);
    console.warn("[apple:build:pre-release-version] failed", {
      buildId,
      reason: err?.message || String(err)
    });
    return null;
  }
}

export function sortActiveBuilds(items) {
  return (items || [])
    .filter((item) => item?.attributes?.expired !== true)
    .sort((left, right) => {
      const leftTime = Date.parse(left?.attributes?.uploadedDate || "");
      const rightTime = Date.parse(right?.attributes?.uploadedDate || "");
      return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
    });
}

function mapAppleBuildOption(build, preReleaseVersion, fallbackVersionString = "") {
  const attrs = build?.attributes || {};
  return {
    id: build?.id || "",
    buildVersion: attrs.version || "",
    versionString: preReleaseVersion?.attributes?.version || fallbackVersionString || "",
    processingState: attrs.processingState || "UNKNOWN",
    uploadedDate: attrs.uploadedDate || "",
    usesNonExemptEncryption: attrs.usesNonExemptEncryption ?? null,
    expired: attrs.expired === true
  };
}

// 列表展示用排序：保留过期构建（过期排在最后），同组按上传时间倒序。
// 与 sortActiveBuilds 不同——后者用于自动选/轮询，会直接剔除过期构建。
function sortBuildsForList(items) {
  return (items || []).slice().sort((left, right) => {
    const leftExpired = left?.attributes?.expired === true ? 1 : 0;
    const rightExpired = right?.attributes?.expired === true ? 1 : 0;
    if (leftExpired !== rightExpired) return leftExpired - rightExpired;
    const leftTime = Date.parse(left?.attributes?.uploadedDate || "");
    const rightTime = Date.parse(right?.attributes?.uploadedDate || "");
    return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
  });
}

function buildAppBuildsUrl({ appleId, versionString, buildVersion, useVersionStringFilter = true }) {
  // 用顶层 /v1/builds 集合端点 + filter[app]：/v1/apps/{id}/builds 关系端点对 sort 与
  // filter[version] 都报 400「The parameter 'x' can not be used with this request」，
  // 只有集合端点官方支持 sort/filter 查询。
  const url = new URL(`/v1/builds`, ASC_BASE_URL);
  url.searchParams.set("filter[app]", String(appleId));
  url.searchParams.set(
    "fields[builds]",
    "version,uploadedDate,processingState,usesNonExemptEncryption,expired"
  );
  // 按上传时间倒序：不带 sort 时返回顺序不保证最新在前，limit=20 会漏掉刚上传的新构建
  // （表现为「最新构建」停在数月前的旧包）。显式 -uploadedDate 保证新包一定在前。
  url.searchParams.set("sort", "-uploadedDate");
  url.searchParams.set("limit", "20");
  // buildVersion 仅用于 findLatestBuild 里的客户端精确匹配（见下），不作为服务端过滤参数发出。
  void buildVersion;
  if (versionString && useVersionStringFilter) {
    url.searchParams.set("filter[preReleaseVersion.version]", versionString);
  }
  return url;
}

export async function findLatestBuild({ token, appleId, versionString, buildVersion, uploadedAfter, logs }) {
  let res;
  try {
    const url = buildAppBuildsUrl({ appleId, versionString, buildVersion });
    logs?.push(`Looking up App Store builds for app ${appleId}.`);
    console.info("[apple:build:lookup] request", {
      appleId,
      versionString,
      buildVersion,
      uploadedAfter,
      useVersionStringFilter: Boolean(versionString)
    });
    res = await ascGet(url.toString(), token);
  } catch (err) {
    console.warn("[apple:build:lookup] failed", {
      appleId,
      versionString,
      buildVersion,
      reason: err?.message || String(err)
    });
    if (!versionString || !isUnsupportedQueryParam(err, "filter[preReleaseVersion.version]")) {
      throw err;
    }
    logs?.push(
      "App Store Connect rejected filter[preReleaseVersion.version]; falling back to recent app builds."
    );
    const fallbackUrl = buildAppBuildsUrl({
      appleId,
      versionString,
      buildVersion,
      useVersionStringFilter: false
    });
    console.info("[apple:build:lookup] fallback request", {
      appleId,
      versionString,
      buildVersion,
      useVersionStringFilter: false
    });
    res = await ascGet(fallbackUrl.toString(), token);
  }
  let builds = sortActiveBuilds(res.data || []);
  logs?.push(`Found ${builds.length} active App Store build(s).`);
  if (Number.isFinite(uploadedAfter) && uploadedAfter > 0) {
    const before = builds.length;
    // 容忍本地与 ASC 服务器最多 60s 时钟偏移与秒级截断，避免刚上传的构建被过滤掉
    const threshold = uploadedAfter - 60_000;
    builds = builds.filter((item) => {
      const uploaded = Date.parse(item?.attributes?.uploadedDate || "");
      return Number.isFinite(uploaded) && uploaded >= threshold;
    });
    logs?.push(
      `Filtered to ${builds.length} build(s) uploaded after ${new Date(uploadedAfter).toISOString()} (was ${before}).`
    );
  }
  console.info("[apple:build:lookup] result", {
    appleId,
    versionString,
    buildVersion,
    uploadedAfter,
    count: builds.length,
    buildIds: builds.slice(0, 5).map((item) => item?.id)
  });
  if (!builds.length) return null;
  if (buildVersion) {
    // 指定了构建号就只认精确匹配:新包在 ASC 列出前几分钟查不到,此时回落到 builds[0] 会把
    // 上一个已 VALID 的旧构建当成「处理完成」返回,真正的新构建从此不再被跟踪
    return builds.find((item) => item?.attributes?.version === String(buildVersion)) || null;
  }
  return builds[0];
}

export async function listAppleBuilds({ appleId, versionString, limit = 3, accountId } = {}) {
  const id = String(appleId || "").trim();
  if (!id) return { ok: false, reason: "missing App Store app id", builds: [], logs: [] };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, builds: [], logs: [] };

  const logs = [];
  try {
    const token = createAppStoreConnectToken(credentials);
    const desiredCount = Math.max(1, Number(limit) || 3);
    const url = buildAppBuildsUrl({
      appleId: id,
      versionString: "",
      buildVersion: "",
      useVersionStringFilter: false
    });
    url.searchParams.set("fields[builds]", "version,uploadedDate,processingState,usesNonExemptEncryption,expired,preReleaseVersion");
    url.searchParams.set("include", "preReleaseVersion");
    url.searchParams.set("fields[preReleaseVersions]", "version,platform");
    url.searchParams.set("limit", "20");
    console.info("[apple:build:list] request", { appleId: id, versionString, limit: desiredCount });
    let res;
    let includedPreRelease = null;
    try {
      res = await ascGet(url.toString(), token);
      includedPreRelease = includedById(res.included);
    } catch (err) {
      if (err?.httpStatus !== 400) throw err;
      const plainUrl = buildAppBuildsUrl({
        appleId: id,
        versionString: "",
        buildVersion: "",
        useVersionStringFilter: false
      });
      plainUrl.searchParams.set("limit", "20");
      res = await ascGet(plainUrl.toString(), token);
    }
    // 展示所有构建（含过期），过期排到最后；过期构建用 expired 标记，前端会标注「已过期」。
    const sorted = sortBuildsForList(res.data || []);
    const activeCount = sorted.filter((item) => item?.attributes?.expired !== true).length;
    logs.push(`Read ${sorted.length} App Store build(s) (${activeCount} active).`);

    const picked = sorted.filter((build) => build?.id).slice(0, desiredCount);
    const builds = [];
    for (const build of picked) {
      const rel = build?.relationships?.preReleaseVersion?.data;
      const relId = rel?.id || "";
      // includedById 按 `${type}:${id}` 建索引（如 "preReleaseVersions:<id>"），此前裸传 relId 恒未命中，
      // 且 `!includedPreRelease` 为假又跳过了单条兜底查询，导致所有 iOS 构建版本名称均为空。
      let preReleaseVersion =
        relId && includedPreRelease
          ? includedPreRelease.get(`${rel?.type || "preReleaseVersions"}:${relId}`) ||
            includedPreRelease.get(`:${relId}`) ||
            null
          : null;
      if (!preReleaseVersion) {
        preReleaseVersion = await readBuildPreReleaseVersion({ token, buildId: build.id, logs });
      }
      // 查不到 preReleaseVersion 时绝不用当前编辑中的 versionString 兜底，避免把旧包误标成新版本
      builds.push(mapAppleBuildOption(build, preReleaseVersion, ""));
    }

    console.info("[apple:build:list] result", {
      appleId: id,
      versionString,
      count: builds.length,
      buildIds: builds.map((build) => build.id)
    });
    return { ok: true, builds, logs };
  } catch (err) {
    const reason = appleError("App Store Connect build list failed", err);
    console.warn("[apple:build:list] failed", { appleId: id, versionString, reason, logs });
    return { ok: false, reason, builds: [], logs };
  }
}

export async function pollAppleBuild({
  appleId,
  versionString,
  buildVersion,
  buildId,
  uploadedAfter,
  once = false,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  pollMaxMs = DEFAULT_POLL_MAX_MS,
  accountId
} = {}) {
  const id = String(appleId || "").trim();
  const targetBuildId = String(buildId || "").trim();
  if (!id && !targetBuildId) {
    return { ok: false, reason: "missing apple id or buildId", logs: [] };
  }

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, logs: [] };

  const logs = [];
  let token = "";
  let tokenIssuedAt = 0;
  const freshToken = () => {
    const now = Date.now();
    if (!token || now - tokenIssuedAt > 10 * 60 * 1000) {
      token = createAppStoreConnectToken(credentials);
      tokenIssuedAt = now;
    }
    return token;
  };
  const start = Date.now();
  const interval = Math.max(2000, Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
  const limit = Math.max(interval, Number(pollMaxMs) || DEFAULT_POLL_MAX_MS);
  console.info("[apple:build:poll] start", {
    appleId: id || undefined,
    buildId: targetBuildId || undefined,
    versionString,
    buildVersion,
    uploadedAfter,
    once,
    interval,
    limit
  });

  while (true) {
    let build = null;
    try {
      const currentToken = freshToken();
      build = targetBuildId
        ? await lookupBuild({ token: currentToken, buildId: targetBuildId })
        : await findLatestBuild({
            token: currentToken,
            appleId: id,
            versionString,
            buildVersion,
            uploadedAfter,
            logs
          });
    } catch (err) {
      console.warn("[apple:build:poll] lookup failed", {
        appleId: id || undefined,
        buildId: targetBuildId || undefined,
        versionString,
        buildVersion,
        reason: err?.message || String(err),
        logs
      });
      return {
        ok: false,
        status: "error",
        reason: appleError("App Store Connect build lookup failed", err),
        logs
      };
    }

    let state = "PROCESSING";
    if (build?.id) {
      state = build.attributes?.processingState || "UNKNOWN";
      logs.push(`Build ${build.id} processingState=${state}.`);
      console.info("[apple:build:poll] state", {
        buildId: build.id,
        processingState: state,
        buildVersion: build.attributes?.version || "",
        uploadedDate: build.attributes?.uploadedDate || ""
      });
      if (state === "VALID") {
        const preRelease = await readBuildPreReleaseVersion({ token: currentToken, buildId: build.id, logs });
        return {
          ok: true,
          status: "valid",
          buildId: build.id,
          processingState: state,
          buildVersion: build.attributes?.version || "",
          versionString: preRelease?.attributes?.version || "",
          usesNonExemptEncryption: build.attributes?.usesNonExemptEncryption ?? null,
          logs
        };
      }
      if (BUILD_FAIL_STATES.has(state)) {
        return {
          ok: false,
          status: "error",
          buildId: build.id,
          processingState: state,
          reason: `Apple reported processingState=${state}`,
          logs
        };
      }
    } else {
      logs.push("Build not yet listed in App Store Connect.");
    }

    if (once) {
      return {
        ok: true,
        status: "processing",
        buildId: build?.id,
        buildVersion: build?.attributes?.version || "",
        processingState: state,
        usesNonExemptEncryption: build?.attributes?.usesNonExemptEncryption ?? null,
        logs
      };
    }

    const elapsed = Date.now() - start;
    if (elapsed + interval > limit) {
      logs.push(`Polling timed out after ${Math.round(elapsed / 1000)}s with state ${state}.`);
      return {
        ok: true,
        status: "processing",
        buildId: build?.id,
        buildVersion: build?.attributes?.version || "",
        processingState: state,
        usesNonExemptEncryption: build?.attributes?.usesNonExemptEncryption ?? null,
        timedOut: true,
        logs
      };
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

export async function listAppleEncryptionDeclarations({ appleId, accountId } = {}) {
  const id = String(appleId || "").trim();
  if (!id) return { ok: false, reason: "missing App Store app id", declarations: [], logs: [] };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, declarations: [], logs: [] };

  const logs = [];
  try {
    const token = createAppStoreConnectToken(credentials);
    const url = new URL("/v1/appEncryptionDeclarations", ASC_BASE_URL);
    url.searchParams.set("filter[app]", id);
    url.searchParams.set("filter[platform]", "IOS");
    url.searchParams.set(
      "fields[appEncryptionDeclarations]",
      "codeValue,documentName,uploadedDate,appEncryptionDeclarationState,exempt,usesEncryption,platform,createdDate"
    );
    url.searchParams.set("limit", "50");
    const res = await ascGet(url.toString(), token);
    const declarations = (res.data || []).map((item) => ({
      id: item.id,
      codeValue: item.attributes?.codeValue || "",
      documentName: item.attributes?.documentName || "",
      state: item.attributes?.appEncryptionDeclarationState || "",
      uploadedDate: item.attributes?.uploadedDate || item.attributes?.createdDate || "",
      exempt: item.attributes?.exempt ?? null,
      usesEncryption: item.attributes?.usesEncryption ?? null,
      platform: item.attributes?.platform || ""
    }));
    declarations.sort((left, right) => {
      const leftTime = Date.parse(left.uploadedDate || "");
      const rightTime = Date.parse(right.uploadedDate || "");
      return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
    });
    logs.push(`Read ${declarations.length} App Encryption Declaration(s) for app ${id}.`);
    return { ok: true, declarations, logs };
  } catch (err) {
    return {
      ok: false,
      reason: appleError("App Store Connect AED list failed", err),
      declarations: [],
      logs
    };
  }
}

/**
 * 「使用非豁免加密」合规:构建属性 usesNonExemptEncryption=true + 关联加密声明(AED)。
 * 只关联声明并不会把属性置为 true,原先关联后要求属性为 true 才算成功,常被误判为「未关联」;
 * 这里先补属性(已为 true 跳过),再关联声明,并以关系本身是否指向该声明来确认。
 */
export async function linkEncryptionDeclaration({ token, buildId, declarationId, currentValue, logs }) {
  if (currentValue !== true) {
    try {
      await ascPatch(`${ASC_BASE_URL}/v1/builds/${buildId}`, token, {
        data: { type: "builds", id: buildId, attributes: { usesNonExemptEncryption: true } }
      });
      logs.push(`Marked build ${buildId} as using non-exempt encryption.`);
    } catch (err) {
      logs.push(`Build ${buildId} usesNonExemptEncryption update skipped: ${err?.message || String(err)}.`);
    }
  }
  await ascPatch(`${ASC_BASE_URL}/v1/builds/${buildId}/relationships/appEncryptionDeclaration`, token, {
    data: { type: "appEncryptionDeclarations", id: declarationId }
  });
  logs.push(`Linked build ${buildId} to encryption declaration ${declarationId}.`);
  try {
    const linked = await ascGet(
      `${ASC_BASE_URL}/v1/builds/${buildId}/relationships/appEncryptionDeclaration`,
      token
    );
    return linked?.data?.id === declarationId;
  } catch (err) {
    logs.push(`Declaration link verification skipped: ${err?.message || String(err)}.`);
    const verified = await lookupBuild({ token, buildId }).catch(() => null);
    return verified?.attributes?.usesNonExemptEncryption === true;
  }
}

export async function setAppleBuildCompliance({ buildId, exportCompliance, accountId } = {}) {
  const buildIdStr = String(buildId || "").trim();
  if (!buildIdStr) return { ok: false, reason: "missing build id", logs: [] };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, logs: [] };

  const logs = [];
  const usesNonExempt = exportCompliance?.usesNonExemptEncryption === true;
  const declarationId = String(exportCompliance?.appEncryptionDeclarationId || "").trim();

  try {
    const token = createAppStoreConnectToken(credentials);
    const currentBuild = await lookupBuild({ token, buildId: buildIdStr }).catch(() => null);
    const currentValue = currentBuild?.attributes?.usesNonExemptEncryption;
    if (!usesNonExempt) {
      if (currentValue === false) {
        logs.push(`Build ${buildIdStr} already marked as not using non-exempt encryption; skip PATCH.`);
        return { ok: true, buildId: buildIdStr, usesNonExemptEncryption: false, logs };
      }
      await ascPatch(`${ASC_BASE_URL}/v1/builds/${buildIdStr}`, token, {
        data: {
          type: "builds",
          id: buildIdStr,
          attributes: { usesNonExemptEncryption: false }
        }
      });
      logs.push(`Marked build ${buildIdStr} as not using non-exempt encryption.`);
      const verified = await lookupBuild({ token, buildId: buildIdStr }).catch(() => null);
      const verifiedValue = verified?.attributes?.usesNonExemptEncryption;
      if (verifiedValue !== false) {
        logs.push(
          `Verification after PATCH still returned usesNonExemptEncryption=${verifiedValue === undefined ? "unknown" : verifiedValue}.`
        );
        return {
          ok: false,
          buildId: buildIdStr,
          reason: "App Store Connect did not record the compliance update; please refresh or set it in App Store Connect.",
          logs
        };
      }
      return { ok: true, buildId: buildIdStr, usesNonExemptEncryption: false, logs };
    }
    if (!declarationId) {
      return {
        ok: false,
        buildId: buildIdStr,
        reason: "non-exempt encryption requires an appEncryptionDeclarationId",
        logs
      };
    }
    const linked = await linkEncryptionDeclaration({
      token,
      buildId: buildIdStr,
      declarationId,
      currentValue,
      logs
    });
    if (!linked) {
      logs.push(`Verification after linking did not confirm declaration ${declarationId}; it may not belong to this app.`);
      return {
        ok: false,
        buildId: buildIdStr,
        reason: "App Store Connect did not link the declaration; verify the declaration belongs to this app.",
        logs
      };
    }
    return {
      ok: true,
      buildId: buildIdStr,
      usesNonExemptEncryption: true,
      appEncryptionDeclarationId: declarationId,
      logs
    };
  } catch (err) {
    return {
      ok: false,
      buildId: buildIdStr,
      reason: appleError("App Store Connect compliance update failed", err),
      logs
    };
  }
}


export async function readIpaVersions(ipaPath) {
  try {
    const entry = await readZipEntry(
      ipaPath,
      (name) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(name),
      (matches) => matches.sort((a, b) => a.name.length - b.name.length)[0]
    );
    if (!entry) return { ok: false, reason: "Info.plist not found in IPA (Payload/*.app/Info.plist)" };
    const info = parsePlistStrings(entry.data);
    const short = String(info.CFBundleShortVersionString || "").trim();
    const build = String(info.CFBundleVersion || "").trim();
    if (!short || !build) {
      return { ok: false, reason: "IPA Info.plist missing CFBundleShortVersionString / CFBundleVersion" };
    }
    return { ok: true, cfBundleShortVersionString: short, cfBundleVersion: build };
  } catch (err) {
    return { ok: false, reason: `cannot read IPA: ${err?.message || String(err)}` };
  }
}

/**
 * 上传 IPA 到 App Store Connect（WWDC25 Build Upload API,纯 REST,跨平台,不依赖 altool/Xcode）。
 * 流程:buildUploads(平台+版本)→ buildUploadFiles(uti com.apple.ipa,拿 uploadOperations)
 *      → 分片 PUT(复用截图上传逻辑)→ PATCH 提交(uploaded+MD5)→ ASC 后台处理为可选构建。
 * 上传完成即返回;构建处理需数分钟,处理完在 TestFlight 构建列表刷新后可选中。
 * 注:仅"上传"跨平台;制作/签名 IPA 仍需 macOS/Xcode(本函数不负责制作)。
 */
export async function uploadAppleBuild({
  artifactPath,
  fileName,
  appleId,
  platform,
  accountId
} = {}) {
  if (!artifactPath) return { ok: false, reason: "no IPA path provided" };
  const appAscId = String(appleId || "").trim();
  if (!appAscId) return { ok: false, reason: "missing App Store app id (appleId)" };
  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };

  const logs = [];
  // 先校验 IPA 版本再打开句柄按片读取（避免 >=2 GiB 整包 fs.readFile 抛 ERR_FS_FILE_TOO_LARGE 且节省内存）
  const ver = await readIpaVersions(artifactPath);
  if (!ver.ok) return { ok: false, reason: ver.reason, logs };
  let fileSize = 0;
  try {
    const stat = await fs.stat(artifactPath);
    fileSize = stat.size;
  } catch (err) {
    return { ok: false, reason: `cannot stat IPA: ${err?.message || String(err)}`, logs };
  }
  const name = fileName || artifactPath.split(/[\\/]/).pop() || "app.ipa";

  let fileHandle = null;
  try {
    const token = createAppStoreConnectToken(credentials);

    // 1) 创建 buildUpload(平台 + 营销版本号 + 构建号 + 所属 app)
    const buildUpload = await ascPost(`${ASC_BASE_URL}/v1/buildUploads`, token, {
      data: {
        type: "buildUploads",
        attributes: {
          platform: platform || "IOS",
          cfBundleShortVersionString: ver.cfBundleShortVersionString,
          cfBundleVersion: ver.cfBundleVersion
        },
        relationships: {
          app: { data: { type: "apps", id: appAscId } }
        }
      }
    });
    const buildUploadId = buildUpload.data?.id;
    if (!buildUploadId) return { ok: false, reason: "buildUpload create returned no id", logs };
    logs.push(`Created buildUpload ${buildUploadId}.`);

    // 2) 创建 buildUploadFile(uti com.apple.ipa)→ 返回 uploadOperations(PUT 指令)
    const fileRes = await ascPost(`${ASC_BASE_URL}/v1/buildUploadFiles`, token, {
      data: {
        type: "buildUploadFiles",
        attributes: { fileName: name, fileSize, assetType: "ASSET", uti: "com.apple.ipa" },
        relationships: {
          buildUpload: { data: { type: "buildUploads", id: buildUploadId } }
        }
      }
    });
    const fileId = fileRes.data?.id;
    const uploadOperations = fileRes.data?.attributes?.uploadOperations || [];
    if (!fileId || uploadOperations.length === 0) {
      return { ok: false, reason: "buildUploadFile returned no upload operations", logs };
    }
    logs.push(`Created buildUploadFile ${fileId} with ${uploadOperations.length} upload op(s).`);

    // 3) 按 uploadOperations 分片流式读取并 PUT 上传二进制
    fileHandle = await fs.open(artifactPath, "r");
    await putScreenshotChunks({ uploadOperations, fileHandle, fileSize });
    logs.push(`Uploaded ${fileSize} bytes in ${uploadOperations.length} part(s).`);

    // 4) 提交:标记已上传(分片完整性由 uploadOperations 提供的头部在 PUT 时保证,无需 checksum)。
    // 大包上传可能超过 JWT 约 15 分钟有效期,提交前重签 token,避免字节全传完却在提交时 401。
    await ascPatch(`${ASC_BASE_URL}/v1/buildUploadFiles/${fileId}`, createAppStoreConnectToken(credentials), {
      data: {
        type: "buildUploadFiles",
        id: fileId,
        attributes: { uploaded: true }
      }
    });
    logs.push(`Committed buildUploadFile ${fileId}; App Store Connect will process the build.`);

    return {
      ok: true,
      buildUploadId,
      fileName: name,
      fileSize,
      cfBundleShortVersionString: ver.cfBundleShortVersionString,
      cfBundleVersion: ver.cfBundleVersion,
      logs
    };
  } catch (err) {
    return { ok: false, reason: appleError("App Store Connect build upload failed", err), logs };
  } finally {
    if (fileHandle) await fileHandle.close().catch(() => {});
  }
}

