import crypto from "node:crypto";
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
import { readVersionLocalizationsForUpdate, upsertVersionLocalization } from "./metadata.js";

const SCREENSHOT_POLL_INTERVAL_MS = 2500;
const SCREENSHOT_POLL_MAX_MS = 90_000;

async function findOrCreateScreenshotSet({ token, localizationId, displayType, logs }) {
  const url = new URL(
    `/v1/appStoreVersionLocalizations/${localizationId}/appScreenshotSets`,
    ASC_BASE_URL
  );
  url.searchParams.set("fields[appScreenshotSets]", "screenshotDisplayType");
  url.searchParams.set("limit", "50");
  const res = await ascGet(url.toString(), token);
  const existing = (res.data || []).find(
    (set) => set?.attributes?.screenshotDisplayType === displayType
  );
  if (existing?.id) {
    logs?.push(`Reusing appScreenshotSet ${existing.id} (${displayType}).`);
    return existing.id;
  }
  const created = await ascPost(`${ASC_BASE_URL}/v1/appScreenshotSets`, token, {
    data: {
      type: "appScreenshotSets",
      attributes: { screenshotDisplayType: displayType },
      relationships: {
        appStoreVersionLocalization: {
          data: { type: "appStoreVersionLocalizations", id: localizationId }
        }
      }
    }
  });
  logs?.push(`Created appScreenshotSet ${created.data?.id} (${displayType}).`);
  return created.data?.id;
}


async function pollScreenshotComplete({ token, screenshotId, logs }) {
  const start = Date.now();
  for (;;) {
    const url = new URL(`/v1/appScreenshots/${screenshotId}`, ASC_BASE_URL);
    url.searchParams.set("fields[appScreenshots]", "assetDeliveryState,fileName");
    const res = await ascGet(url.toString(), token);
    const delivery = res.data?.attributes?.assetDeliveryState;
    const state = delivery?.state || "";
    if (state === "COMPLETE") {
      logs?.push(`Screenshot ${screenshotId} COMPLETE.`);
      return { ok: true, state };
    }
    if (state === "FAILED") {
      const why = (delivery?.errors || delivery?.warnings || [])
        .map((e) => e?.description || e?.code)
        .filter(Boolean)
        .join("; ");
      return { ok: false, state, reason: why || "asset delivery FAILED" };
    }
    if (Date.now() - start + SCREENSHOT_POLL_INTERVAL_MS > SCREENSHOT_POLL_MAX_MS) {
      logs?.push(`Screenshot ${screenshotId} still ${state || "processing"} (poll timeout, treated as ok).`);
      return { ok: true, state: state || "PROCESSING", timedOut: true };
    }
    await new Promise((resolve) => setTimeout(resolve, SCREENSHOT_POLL_INTERVAL_MS));
  }
}

// 从 IPA(zip)解析 CFBundleShortVersionString / CFBundleVersion —— buildUploads 要求声明且需与包一致。
// 纯 JS 读 zip 中央目录 + 解析二进制/XML plist,不依赖系统 unzip/plutil(此前 Windows 上必然失败)。
// 导出供 artifact:inspect 拖入即识别使用（上传流程内部也会再次解析,只读目标条目、开销很小）。

/**
 * 上传截图到 App Store Connect。
 * @param images 扁平数组：[{ shotId, appleDisplayType, fileName, bytes(Buffer) }]，内部按 displayType 聚合成 appScreenshotSet。
 * @returns { ok, results:[{shotId,ok,reason}], logs }
 */
/** 删除线上一张截图（立即生效；仅可编辑版本可用，ASC 对锁定版本会拒绝）。 */
export async function deleteAppleScreenshot({ screenshotId, accountId } = {}) {
  const id = String(screenshotId || "").trim();
  if (!id) return { ok: false, reason: "missing screenshotId" };
  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };
  try {
    const token = createAppStoreConnectToken(credentials);
    await ascDelete(`${ASC_BASE_URL}/v1/appScreenshots/${id}`, token);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: appleError("App Store screenshot delete failed", err) };
  }
}

/** 重排某截图集（locale × displayType）内的顺序：整组替换 relationships 排序，立即生效。 */
export async function reorderAppleScreenshots({ screenshotSetId, orderedIds, accountId } = {}) {
  const setId = String(screenshotSetId || "").trim();
  const ids = (Array.isArray(orderedIds) ? orderedIds : []).map((v) => String(v || "").trim()).filter(Boolean);
  if (!setId || ids.length === 0) return { ok: false, reason: "missing screenshotSetId/orderedIds" };
  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };
  try {
    const token = createAppStoreConnectToken(credentials);
    // 先查当前截图集全部 ID（含未投递完的占位图）：ASC 要求 relationships PATCH 包含全部成员，
    // 遗漏非完整图会 409；若顺序已一致直接跳过，避免多余写入。
    let finalIds = ids;
    try {
      const listUrl = new URL(`/v1/appScreenshotSets/${setId}/appScreenshots`, ASC_BASE_URL);
      listUrl.searchParams.set("fields[appScreenshots]", "fileName");
      listUrl.searchParams.set("limit", "50");
      const listRes = await ascGet(listUrl.toString(), token);
      const currentIds = (listRes.data || []).map((item) => item?.id).filter(Boolean);
      const currentSet = new Set(currentIds);
      const validDesired = ids.filter((id) => currentSet.has(id));
      const desiredSet = new Set(validDesired);
      const remaining = currentIds.filter((id) => !desiredSet.has(id));
      finalIds = [...validDesired, ...remaining];
      if (
        finalIds.length === currentIds.length &&
        finalIds.every((id, index) => id === currentIds[index])
      ) {
        return { ok: true, unchanged: true };
      }
    } catch {
      // 列举失败时直接按传入顺序尝试 PATCH
    }
    await ascPatch(`${ASC_BASE_URL}/v1/appScreenshotSets/${setId}/relationships/appScreenshots`, token, {
      data: finalIds.map((id) => ({ type: "appScreenshots", id }))
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: appleError("App Store screenshot reorder failed", err) };
  }
}

/** 每个截图集(一门语言 × 一个展示类型)最多 10 张 */
const APPLE_SCREENSHOT_LIMIT = 10;

export async function uploadAppleScreenshots({
  appleId,
  versionId,
  localeCode,
  localizationId,
  accountId,
  images = [],
  logs = []
} = {}) {
  const vId = String(versionId || "").trim();
  if (!vId && !localizationId) {
    return { ok: false, reason: "missing appStoreVersionId/localizationId", results: [], logs };
  }
  if (!Array.isArray(images) || images.length === 0) {
    return { ok: false, reason: "no screenshots to upload", results: [], logs };
  }
  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, results: [], logs };

  try {
    let token = createAppStoreConnectToken(credentials);

    // 解析目标 locale 的 localization id
    let locId = String(localizationId || "").trim();
    if (!locId) {
      const locs = await readVersionLocalizationsForUpdate({ token, versionId: vId, logs });
      const found = findLocalizationByLocalCode(locs, localeCode);
      locId = found?.id || "";
      if (!locId) return { ok: false, reason: `no version localization for ${localeCode}`, results: [], logs };
    }

    // 按 displayType 聚合；缺 displayType 的图片显式记为失败，不能静默吞掉导致空结果误报成功
    const groups = new Map();
    const results = [];
    for (const img of images) {
      const displayType = img.appleDisplayType;
      if (!displayType) {
        results.push({ shotId: img.shotId, ok: false, reason: "missing App Store screenshot display type" });
        continue;
      }
      if (!groups.has(displayType)) groups.set(displayType, []);
      groups.get(displayType).push(img);
    }
    for (const [displayType, imgs] of groups) {
      token = createAppStoreConnectToken(credentials);
      // 每个截图集独立容错:某个 displayType 被 ASC 拒绝时只把这一组记为失败,
      // 不能抛出整个函数、把已成功的其它组也一并报成空结果
      let setId;
      try {
        setId = await findOrCreateScreenshotSet({ token, localizationId: locId, displayType, logs });
        if (!setId) throw new Error("appScreenshotSet create returned no id");
      } catch (err) {
        const reason = appleError(`Screenshot set ${displayType} unavailable`, err);
        logs.push(reason);
        for (const img of imgs) results.push({ shotId: img.shotId, ok: false, reason });
        continue;
      }
      // 去重:按内容 MD5(sourceFileChecksum)比对该集已投递完成的截图。曾按文件名比对,而文件名
      // (shotId-sizeId.png)不随内容变化——改过文案/设计后重新同步会被当作「已上传」跳过,线上仍是旧图
      const existingChecksums = new Set();
      // 截图集现有张数(含还没投递完的占位,它们同样占名额)。没读到时不做上限拦截
      let setCount = 0;
      let listed = false;
      try {
        const listUrl = new URL(`/v1/appScreenshotSets/${setId}/appScreenshots`, ASC_BASE_URL);
        listUrl.searchParams.set("fields[appScreenshots]", "fileName,sourceFileChecksum,assetDeliveryState");
        listUrl.searchParams.set("limit", "50");
        const listRes = await ascGet(listUrl.toString(), token);
        for (const shot of listRes.data || []) {
          const checksum = shot?.attributes?.sourceFileChecksum;
          if (checksum && shot?.attributes?.assetDeliveryState?.state === "COMPLETE") {
            existingChecksums.add(String(checksum).toLowerCase());
          }
        }
        setCount = (listRes.data || []).length;
        listed = true;
      } catch {
        // 列举失败不阻断上传
      }
      for (const img of imgs) {
        const bytes = Buffer.isBuffer(img.bytes) ? img.bytes : Buffer.from(img.bytes || "");
        const fileName = img.fileName || `${displayType}.png`;
        const checksum = crypto.createHash("md5").update(bytes).digest("hex");
        if (existingChecksums.has(checksum)) {
          logs.push(`Skip already-uploaded screenshot ${fileName} (${displayType}, same content).`);
          results.push({ shotId: img.shotId, ok: true });
          continue;
        }
        // 张数上限放在按内容去重之后:线上已有的同一张图不占新名额(曾由渲染层预判,
        // 重新添加已上线的文件会被重复计数、误报超限)
        if (listed && setCount >= APPLE_SCREENSHOT_LIMIT) {
          const reason = `screenshot set ${displayType} already has ${APPLE_SCREENSHOT_LIMIT} screenshots`;
          logs.push(`Skip ${fileName}: ${reason}.`);
          results.push({ shotId: img.shotId, ok: false, overLimit: true, reason });
          continue;
        }
        // 每张图前重刷 token，避免长批量上传越过 ASC JWT 有效期
        token = createAppStoreConnectToken(credentials);
        let screenshotId = "";
        let committed = false;
        try {
          // 预留
          const reserve = await ascPost(`${ASC_BASE_URL}/v1/appScreenshots`, token, {
            data: {
              type: "appScreenshots",
              attributes: { fileSize: bytes.length, fileName },
              relationships: {
                appScreenshotSet: { data: { type: "appScreenshotSets", id: setId } }
              }
            }
          });
          screenshotId = reserve.data?.id || "";
          const uploadOperations = reserve.data?.attributes?.uploadOperations || [];
          if (!screenshotId || uploadOperations.length === 0) {
            throw new Error("screenshot reservation returned no id or upload operations");
          }
          // 分片 PUT 原始字节
          await putScreenshotChunks({ uploadOperations, bytes });
          // MD5 + commit
          await ascPatch(`${ASC_BASE_URL}/v1/appScreenshots/${screenshotId}`, token, {
            data: {
              type: "appScreenshots",
              id: screenshotId,
              attributes: { uploaded: true, sourceFileChecksum: checksum }
            }
          });
          committed = true;
          logs.push(`Committed screenshot ${screenshotId} (${fileName}).`);
          // 轮询投递状态：已提交成功后的网络抖动不能误删线上合法截图
          let poll;
          try {
            poll = await pollScreenshotComplete({ token, screenshotId, logs });
          } catch (pollErr) {
            logs.push(`Screenshot ${screenshotId} poll skipped after commit: ${pollErr?.message || String(pollErr)}.`);
            poll = { ok: true, state: "PROCESSING" };
          }
          results.push({ shotId: img.shotId, ok: poll.ok, reason: poll.reason });
          if (poll.ok) {
            existingChecksums.add(checksum);
            setCount += 1;
          } else if (screenshotId) {
            await ascDelete(`${ASC_BASE_URL}/v1/appScreenshots/${screenshotId}`, token).catch(() => {});
          }
        } catch (err) {
          const reason = appleError(`Screenshot upload failed (${displayType}/${fileName})`, err);
          logs.push(reason);
          results.push({ shotId: img.shotId, ok: false, reason });
          // 仅在提交前失败时删掉 AWAITING_UPLOAD 占位，避免误删已提交成功的截图
          if (screenshotId && !committed) {
            await ascDelete(`${ASC_BASE_URL}/v1/appScreenshots/${screenshotId}`, token).catch(() => {});
          }
        }
      }
    }
    const failed = results.filter((r) => !r.ok);
    if (failed.length === 0) return { ok: true, results, logs };
    if (failed.length === results.length) return { ok: false, reason: failed[0].reason, results, logs };
    // 部分失败:成功的图已经在线上,返回 ok:true + partial,由调用方按逐张结果标记(与 Google 适配器一致)。
    // 曾返回 ok:false,调用方把已上线的图也整批标成失败,原因还取自别的图
    return { ok: true, partial: true, reason: failed[0].reason, results, logs };
  } catch (err) {
    return {
      ok: false,
      reason: appleError("App Store Connect screenshot upload failed", err),
      results: [],
      logs
    };
  }
}
