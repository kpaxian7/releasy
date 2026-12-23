import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { readSecret } from "../../services/vault.js";
import {
  GOOGLE_BUNDLE_UPLOAD_TIMEOUT_MS,
  GOOGLE_CHANGES_IN_REVIEW,
  GOOGLE_IMAGE_DOWNLOAD_TIMEOUT_MS,
  GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS,
  GOOGLE_REQUEST_TIMEOUT_MS,
  PLAY_SUPPORTED_LANGS,
  TRACK_MAP,
  acquireGoogleEditLock,
  authorizeGooglePublisher,
  buildLocalizedReleaseNotes,
  commitGoogleEdit,
  fileExists,
  fromPlayLanguage,
  googleErrorMessage,
  googleHttpStatus,
  googlePublisherIssue,
  getGoogleApis,
  invalidateGoogleServingCache,
  isChangesNotSentForReviewRequired,
  isGoogleAuthRejected,
  isGoogleChangesInReviewError,
  isPreSendGoogleError,
  isProductionReleaseServing,
  isTransientGoogleError,
  pickPrimaryListing,
  pickTrackRelease,
  preparedFallback,
  probeGooglePublisherApi,
  probeGoogleServingState,
  readGoogleReleaseState,
  sameVersionCodes,
  sleep,
  toPlayLanguage,
  withGoogleRetry,
  withTimeout,
  writeGoogleReleaseState
} from "./client.js";
import { isGoogleAbortError } from "./bundles.js";

/** 认证 + 开 edit 的公共小节（截图删除/排序共用）。 */
async function openGoogleImageEdit({ packageName, accountId }) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    throw new Error("missing service-account credential");
  }
  if (!resolvedPackageName) throw new Error("missing packageName / selected app");
  const google = getGoogleApis();
  const auth = await authorizeGooglePublisher(google, serviceAccount);
  const publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });
  const insertRes = await publisher.edits.insert({ packageName: resolvedPackageName });
  return { publisher, editId: insertRes.data.id, resolvedPackageName };
}

/** 删除线上一张商店图（按 image id，立即 commit 生效）。 */
export async function deleteGoogleScreenshot({ packageName, language, imageType, imageId, imageUrl, accountId } = {}) {
  const id = String(imageId || "").trim();
  const url = String(imageUrl || "").trim();
  if (!id && !url) return { ok: false, reason: "missing imageId/imageUrl" };
  if (!imageType) return { ok: false, reason: "missing imageType" };
  const playLanguage = toPlayLanguage(language || "en");
  const releaseEdit = await acquireGoogleEditLock((packageName || "").trim());
  let ctx = null;
  try {
    ctx = await openGoogleImageEdit({ packageName, accountId });
    // image id 可能跨 edit 不稳定：在本 edit 内 list 一次，优先按 id、否则按 url 匹配出当前 id
    const listRes = await ctx.publisher.edits.images.list({
      packageName: ctx.resolvedPackageName,
      editId: ctx.editId,
      language: playLanguage,
      imageType
    });
    const images = listRes?.data?.images || [];
    const target =
      images.find((image) => id && String(image?.id || "") === id) ||
      images.find((image) => url && String(image?.url || "") === url);
    if (!target?.id) {
      throw new Error("image not found online (refresh and retry)");
    }
    await ctx.publisher.edits.images.delete({
      packageName: ctx.resolvedPackageName,
      editId: ctx.editId,
      language: playLanguage,
      imageType,
      imageId: String(target.id)
    });
    await commitGoogleEdit(ctx.publisher, { packageName: ctx.resolvedPackageName, editId: ctx.editId });
    return { ok: true };
  } catch (err) {
    if (ctx) {
      await ctx.publisher.edits
        .delete({ packageName: ctx.resolvedPackageName, editId: ctx.editId })
        .catch(() => {});
    }
    return { ok: false, reason: `Google Play screenshot delete failed: ${googleErrorMessage(err)}` };
  } finally {
    releaseEdit();
  }
}

/**
 * 重排线上商店图（GP 无排序 API：同一 edit 内 下载全部→deleteall→按新序重传→commit，
 * 事务性——commit 前线上不变，任一步失败丢弃 edit 即回滚）。orderedIds 为该组新顺序。
 */
export async function reorderGoogleScreenshots({ packageName, language, imageType, orderedIds, orderedUrls, accountId } = {}) {
  const ids = (Array.isArray(orderedIds) ? orderedIds : []).map((v) => String(v || "").trim());
  const urls = (Array.isArray(orderedUrls) ? orderedUrls : []).map((v) => String(v || "").trim());
  const count = Math.max(ids.length, urls.length);
  if (!imageType || count === 0) return { ok: false, reason: "missing imageType/orderedIds" };
  const playLanguage = toPlayLanguage(language || "en");
  const releaseEdit = await acquireGoogleEditLock((packageName || "").trim());
  let ctx = null;
  try {
    ctx = await openGoogleImageEdit({ packageName, accountId });
    const listRes = await ctx.publisher.edits.images.list({
      packageName: ctx.resolvedPackageName,
      editId: ctx.editId,
      language: playLanguage,
      imageType
    });
    const existing = listRes?.data?.images || [];
    // image id 可能跨 edit 不稳定：逐项优先按 url、再按 id 匹配到本 edit 内的当前图
    const desired = [];
    for (let i = 0; i < count; i++) {
      const match =
        existing.find((image) => urls[i] && String(image?.url || "") === urls[i]) ||
        existing.find((image) => ids[i] && String(image?.id || "") === ids[i]);
      if (match && !desired.includes(match)) desired.push(match);
    }
    if (desired.length !== existing.length || desired.length !== count) {
      throw new Error("ordered items do not match current online images; refresh and retry");
    }
    // 顺序和线上现在的一样:什么都不用做。一个展示分组可能含多个截图位(平板组里的 7 吋和 10 吋),
    // 只拖动其中一个位时,另一个位也会随同一份顺序草稿送过来;照常处理的话,没动过的那个位
    // 会被整组删除重传,还多提交一次 edit
    if (desired.every((image, index) => image === existing[index])) {
      await ctx.publisher.edits
        .delete({ packageName: ctx.resolvedPackageName, editId: ctx.editId })
        .catch(() => {});
      return { ok: true, unchanged: true };
    }
    // 先把全部图按新序下载到内存，任一失败则在 deleteall 之前中止（线上不动）。
    // 注意：images.list 的 googleusercontent 链接默认返回缩小版（会低于 GP 320px 下限、
    // 重传被尺寸校验拒），仅对无 query 的链接改 pathname 末尾为 =s0 取原图；加超时防永久占锁。
    const buffers = [];
    for (const image of desired) {
      const rawUrl = String(image.url || "");
      let fullUrl = rawUrl;
      try {
        const parsedUrl = new URL(rawUrl);
        if (!parsedUrl.search) {
          parsedUrl.pathname = /=[^/=]*$/.test(parsedUrl.pathname)
            ? parsedUrl.pathname.replace(/=[^/=]*$/, "=s0")
            : `${parsedUrl.pathname}=s0`;
          fullUrl = parsedUrl.toString();
        }
      } catch {
        // 非法 URL 走原串，后续 fetch 会明确报错
      }
      let res = null;
      try {
        res = await fetch(fullUrl, { signal: AbortSignal.timeout(GOOGLE_IMAGE_DOWNLOAD_TIMEOUT_MS) });
      } catch {
        res = null;
      }
      if (!res || !res.ok) {
        await res?.body?.cancel().catch(() => {});
        if (fullUrl !== rawUrl) {
          res = await fetch(rawUrl, { signal: AbortSignal.timeout(GOOGLE_IMAGE_DOWNLOAD_TIMEOUT_MS) });
        }
      }
      if (!res || !res.ok) {
        await res?.body?.cancel().catch(() => {});
        throw new Error(`download image ${image.id || ""} failed: ${res?.status || "network error"}`);
      }
      const contentType = res.headers.get("content-type") || "image/png";
      buffers.push({
        bytes: Buffer.from(await res.arrayBuffer()),
        mimeType: contentType.split(";")[0].trim() || "image/png"
      });
    }
    await ctx.publisher.edits.images.deleteall({
      packageName: ctx.resolvedPackageName,
      editId: ctx.editId,
      language: playLanguage,
      imageType
    });
    for (const item of buffers) {
      await ctx.publisher.edits.images.upload(
        {
          packageName: ctx.resolvedPackageName,
          editId: ctx.editId,
          language: playLanguage,
          imageType,
          media: { mimeType: item.mimeType, body: Readable.from(item.bytes) }
        },
        { timeout: GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS }
      );
    }
    await commitGoogleEdit(ctx.publisher, { packageName: ctx.resolvedPackageName, editId: ctx.editId });
    return { ok: true };
  } catch (err) {
    if (ctx) {
      await ctx.publisher.edits
        .delete({ packageName: ctx.resolvedPackageName, editId: ctx.editId })
        .catch(() => {});
    }
    return { ok: false, reason: `Google Play screenshot reorder failed: ${googleErrorMessage(err)}` };
  } finally {
    releaseEdit();
  }
}

/**
 * 上传截图到 Google Play（单独开 edit、按 sha1 与线上增量合并后逐张 upload、commit；
 * 不清线上旧图——与步骤 3「线上素材 + 本地成品合流」的展示语义一致）。
 * @param images 扁平数组：[{ shotId, googleImageType, fileName, bytes(Buffer), mimeType? }]，内部按 imageType 聚合。
 * @returns { ok, results:[{shotId,ok,reason}], logs }
 */
/** 每门语言每类截图最多 8 张。预览大图、图标这些单图类型上传即替换,不在此列 */
const GOOGLE_SCREENSHOT_LIMIT = 8;
const GOOGLE_SCREENSHOT_TYPES = new Set([
  "phoneScreenshots",
  "sevenInchScreenshots",
  "tenInchScreenshots",
  "tvScreenshots",
  "wearScreenshots"
]);

export async function uploadGoogleScreenshots({
  packageName,
  language,
  images = [],
  accountId,
  logs = []
} = {}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, reason: "missing service-account credential", results: [], logs };
  }
  if (!resolvedPackageName) return { ok: false, reason: "missing packageName / selected app", results: [], logs };
  if (!Array.isArray(images) || images.length === 0) {
    return { ok: false, reason: "no screenshots to upload", results: [], logs };
  }

  const google = getGoogleApis();

  const playLanguage = toPlayLanguage(language || "en");

  // 按 imageType 聚合；缺 googleImageType 的图片显式记为失败，避免静默丢失
  const groups = new Map();
  const results = [];
  for (const img of images) {
    const imageType = img.googleImageType;
    if (!imageType) {
      results.push({ shotId: img.shotId, ok: false, reason: "missing Google Play image type" });
      continue;
    }
    if (!groups.has(imageType)) groups.set(imageType, []);
    groups.get(imageType).push(img);
  }

  let publisher;
  let editId;
  const dedupedShotIds = new Set();
  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);
    logs.push(`Authorized as ${serviceAccount.client_email}.`);

    publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });
    const insertRes = await publisher.edits.insert({ packageName: resolvedPackageName });
    editId = insertRes.data.id;
    logs.push(`Opened edit ${editId} for ${resolvedPackageName} (${playLanguage}).`);

    // 目标语言还没有商店详情时,images.upload 会被当成空操作(官方说明:给不支持的语言上传是 no-op),
    // 接口照样返回成功。先确认 listing 存在,否则明确报错,不能让界面把没传上去的图标成「已上传」
    try {
      await publisher.edits.listings.get({ packageName: resolvedPackageName, editId, language: playLanguage });
    } catch (err) {
      const status = Number(err?.response?.status ?? err?.code);
      if (status === 404) {
        await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
        const reason = `no store listing for ${playLanguage}`;
        logs.push(reason);
        return { ok: false, reason, results: [], logs };
      }
      // 其它错误(网络抖动等)不拦:后面的上传自己会报
      logs.push(`listings.get ${playLanguage} failed: ${googleErrorMessage(err)}; continuing.`);
    }

    const successByType = new Map();
    // 真正传上去的张数(按内容去重跳过的不算):为 0 时这个 edit 里没有改动,不用提交
    let uploadedCount = 0;
    // 一张图上传超时(连接卡住)后,剩下的不再逐张各等一遍:否则持锁时间是「张数 × 超时」,
    // 同一个包的同步、新建版本、发布都排在后面,整窗遮罩长时间解不开
    let uploadTimedOut = false;
    const TIMED_OUT_REASON = "screenshot upload timed out; the remaining images were not sent";
    for (const [imageType, imgs] of groups) {
      if (uploadTimedOut) {
        for (const img of imgs) {
          results.push({ shotId: img.shotId, ok: false, reason: TIMED_OUT_REASON });
        }
        continue;
      }
      // 增量合并（不再 deleteall 整组替换）：新页面把线上素材与本地成品合流展示，
      // 同步不应清掉用户线上已有的旧图。按 sha1 与线上比对——已存在的跳过（幂等），
      // 只上传缺失的；线上旧图原样保留。删除/排序线上图是独立能力（见 TODO）。
      const existingSha = new Set();
      let existingCount = 0;
      let listed = false;
      try {
        const listRes = await publisher.edits.images.list({
          packageName: resolvedPackageName,
          editId,
          language: playLanguage,
          imageType
        });
        for (const image of listRes?.data?.images || []) {
          if (image?.sha1) existingSha.add(image.sha1);
        }
        existingCount = (listRes?.data?.images || []).length;
        listed = true;
        logs.push(`Found ${existingCount} existing ${imageType} (${playLanguage}); merging.`);
      } catch (err) {
        logs.push(`images.list ${imageType}/${playLanguage} failed: ${googleErrorMessage(err)}; uploading without dedupe.`);
      }

      // 张数上限放在按内容去重之后:线上已有的同一张图(例如重新添加的文件)不占新名额。
      // 曾由渲染层按「线上张数 + 本次张数」预判,重新添加已上线的文件会被重复计数、误报超限。
      // 线上列表没读到时不拦,交给商店自己判断
      const capped = listed && GOOGLE_SCREENSHOT_TYPES.has(imageType);
      let liveCount = existingCount;

      let okCount = 0;
      for (const img of imgs) {
        if (uploadTimedOut) {
          results.push({ shotId: img.shotId, ok: false, reason: TIMED_OUT_REASON });
          continue;
        }
        try {
          const bytes = Buffer.isBuffer(img.bytes) ? img.bytes : Buffer.from(img.bytes || "");
          const sha1 = createHash("sha1").update(bytes).digest("hex");
          if (existingSha.has(sha1)) {
            logs.push(`Skip already-uploaded ${imageType} ${img.fileName || ""} (sha1=${sha1}).`);
            results.push({ shotId: img.shotId, ok: true });
            dedupedShotIds.add(img.shotId);
            okCount++;
            continue;
          }
          if (capped && liveCount >= GOOGLE_SCREENSHOT_LIMIT) {
            const reason = `${imageType} for ${playLanguage} already has ${GOOGLE_SCREENSHOT_LIMIT} screenshots`;
            logs.push(`Skip ${img.fileName || ""}: ${reason}.`);
            results.push({ shotId: img.shotId, ok: false, overLimit: true, reason });
            continue;
          }
          const mimeType =
            img.mimeType || (/\.jpe?g$/i.test(img.fileName || "") ? "image/jpeg" : "image/png");
          const res = await publisher.edits.images.upload(
            {
              packageName: resolvedPackageName,
              editId,
              language: playLanguage,
              imageType,
              media: { mimeType, body: Readable.from(bytes) }
            },
            { timeout: GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS }
          );
          logs.push(`Uploaded ${imageType} ${img.fileName || ""} (sha1=${res?.data?.image?.sha1 || "?"}).`);
          results.push({ shotId: img.shotId, ok: true });
          okCount++;
          liveCount++;
          uploadedCount++;
          existingSha.add(sha1); // 同一批里内容相同的图只传一次
        } catch (err) {
          if (isGoogleAbortError(err)) uploadTimedOut = true;
          const reason = uploadTimedOut
            ? `upload ${imageType}/${img.fileName || ""} timed out`
            : `upload ${imageType}/${img.fileName || ""} failed: ${googleErrorMessage(err)}`;
          logs.push(reason);
          results.push({ shotId: img.shotId, ok: false, reason });
        }
      }
      successByType.set(imageType, okCount);
    }

    // 增量合并语义下没有破坏性操作（不清线上旧图）：全部失败才回滚，部分成功照常 commit。
    const anySuccess = results.some((r) => r.ok);
    if (!anySuccess) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
      const reason = "All screenshot uploads failed; edit rolled back";
      logs.push(reason);
      return {
        ok: false,
        reason,
        results: results.map((r) => ({ ...r, ok: false, reason: r.reason || "rolled back (not committed)" })),
        logs
      };
    }

    // 成功的全是「线上已有、跳过」(例如把已上线的文件重新添加了一遍):edit 里没有任何改动,
    // 丢弃即可。提交一个空 edit 没有意义,应用有改动在审核中时还会被商店拒绝、把这些图报成失败
    if (uploadedCount === 0) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
      logs.push("Nothing new to upload; edit discarded without committing.");
      const failedOnly = results.filter((r) => !r.ok);
      return failedOnly.length
        ? { ok: true, partial: true, reason: failedOnly[0]?.reason, results, logs }
        : { ok: true, results, logs };
    }

    const commitRes = await commitGoogleEdit(publisher, { packageName: resolvedPackageName, editId });
    logs.push(`Committed edit ${commitRes.data?.id || editId}.`);
    // 已提交:成功的图已经上线。部分失败返回 ok:true + partial,由调用方按逐张结果标记,
    // 不能整批标失败(曾返回 ok:false,已上线的图也被标成失败,原因还取自别的图)
    const failed = results.filter((r) => !r.ok);
    return failed.length
      ? { ok: true, partial: true, reason: failed[0]?.reason, results, logs }
      : { ok: true, results, logs };
  } catch (err) {
    if (publisher && editId) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
    }
    // commit/任意异常已回滚（线上未变更）：把本次新上传的图改写为失败，已在线上去重命中的图保持 ok: true
    const reason = `Google Play screenshot upload failed: ${googleErrorMessage(err)}`;
    const nextResults = results.map((r) =>
      dedupedShotIds.has(r.shotId) ? r : { ...r, ok: false, reason: r.reason || reason }
    );
    const anyDedupedOk = nextResults.some((r) => r.ok);
    return {
      ok: anyDedupedOk,
      ...(anyDedupedOk ? { partial: true } : {}),
      reason,
      results: nextResults,
      logs
    };
  } finally {
    releaseEdit();
  }
}
