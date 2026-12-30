import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import {
  GOOGLE_IMAGE_DOWNLOAD_TIMEOUT_MS,
  GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS,
  googleErrorMessage,
  readGoogleServiceAccount,
  toPlayLanguage,
  withGoogleEdit
} from "./client.js";
import { isGoogleAbortError } from "./bundles.js";

/**
 * 删除线上商店图（支持单张或 items 批量传入：同一 edit 内按语言×图片类型合并 list 后逐张删除并单次 commit 生效；
 * 若某张线上已不存在则按删除幂等成功处理，若全部目标均已不存在则直接 discardEdit 不发空 commit）。
 */
export async function deleteGoogleScreenshot({
  packageName,
  language,
  imageType,
  imageId,
  imageUrl,
  items,
  accountId,
  publisherOverride
} = /** @type {any} */ ({})) {
  const resolvedPackageName = String(packageName || "").trim();
  if (!resolvedPackageName) return { ok: false, reason: "missing packageName / selected app" };

  const rawItems =
    Array.isArray(items) && items.length > 0
      ? items
      : [{ language, imageType, imageId, imageUrl }];
  const normalized = rawItems
    .map((entry) => ({
      playLanguage: toPlayLanguage(entry?.language || language || "en"),
      imageType: String(entry?.imageType || imageType || "").trim(),
      id: String(entry?.imageId || "").trim(),
      url: String(entry?.imageUrl || "").trim()
    }))
    .filter((entry) => entry.imageType && (entry.id || entry.url));

  if (normalized.length === 0) {
    return { ok: false, reason: !imageType && !Array.isArray(items) ? "missing imageType" : "missing imageId/imageUrl" };
  }

  try {
    return await withGoogleEdit(
      { packageName: resolvedPackageName, accountId, publisherOverride },
      async ({ publisher, editId, commit, discardEdit }) => {
        /** @type {Map<string, typeof normalized>} */
        const byGroup = new Map();
        for (const item of normalized) {
          const groupKey = `${item.playLanguage}|${item.imageType}`;
          const list = byGroup.get(groupKey);
          if (list) list.push(item);
          else byGroup.set(groupKey, [item]);
        }

        let serverDeletedCount = 0;
        for (const groupItems of byGroup.values()) {
          const { playLanguage, imageType: groupType } = groupItems[0];
          const listRes = await publisher.edits.images.list({
            packageName: resolvedPackageName,
            editId,
            language: playLanguage,
            imageType: groupType
          });
          const images = listRes?.data?.images || [];
          const deletedInGroup = new Set();

          for (const req of groupItems) {
            const target =
              images.find((image) => req.id && String(image?.id || "") === req.id) ||
              images.find((image) => req.url && String(image?.url || "") === req.url);
            if (!target?.id) {
              // 线上已不存在该图片（可能已在 Play Console 后台或上次同步中删除），按幂等成功跳过
              continue;
            }
            const targetId = String(target.id);
            if (deletedInGroup.has(targetId)) continue;
            deletedInGroup.add(targetId);
            await publisher.edits.images.delete({
              packageName: resolvedPackageName,
              editId,
              language: playLanguage,
              imageType: groupType,
              imageId: targetId
            });
            serverDeletedCount += 1;
          }
        }

        if (serverDeletedCount === 0) {
          await discardEdit();
          return { ok: true, alreadyDeleted: true };
        }
        const commitRes = await commit();
        return {
          ok: true,
          ...(commitRes?.changesNotSentForReview ? { changesNotSentForReview: true } : {})
        };
      }
    );
  } catch (err) {
    return { ok: false, reason: `Google Play screenshot delete failed: ${googleErrorMessage(err)}` };
  }
}

/**
 * 重排线上商店图（GP 无排序 API：同一 edit 内下载原图 → deleteall → 按新序重传 → commit，
 * 任一步失败自动丢弃 edit 回滚）。
 */
export async function reorderGoogleScreenshots({
  packageName,
  language,
  imageType,
  orderedIds,
  orderedUrls,
  accountId,
  publisherOverride
} = /** @type {any} */ ({})) {
  const resolvedPackageName = String(packageName || "").trim();
  const ids = (Array.isArray(orderedIds) ? orderedIds : []).map((v) => String(v || "").trim());
  const urls = (Array.isArray(orderedUrls) ? orderedUrls : []).map((v) => String(v || "").trim());
  const count = Math.max(ids.length, urls.length);
  if (!resolvedPackageName) return { ok: false, reason: "missing packageName / selected app" };
  if (!imageType || count === 0) return { ok: false, reason: "missing imageType/orderedIds" };
  const playLanguage = toPlayLanguage(language || "en");

  try {
    return await withGoogleEdit(
      { packageName: resolvedPackageName, accountId, publisherOverride },
      async ({ publisher, editId, commit, discardEdit }) => {
        const listRes = await publisher.edits.images.list({
          packageName: resolvedPackageName,
          editId,
          language: playLanguage,
          imageType
        });
        const existing = listRes?.data?.images || [];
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
        if (desired.every((image, index) => image === existing[index])) {
          await discardEdit();
          return { ok: true, unchanged: true };
        }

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
            // invalid URL handled by fetch below
          }
          let res;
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

        await publisher.edits.images.deleteall({
          packageName: resolvedPackageName,
          editId,
          language: playLanguage,
          imageType
        });
        for (const item of buffers) {
          await publisher.edits.images.upload(
            {
              packageName: resolvedPackageName,
              editId,
              language: playLanguage,
              imageType,
              media: { mimeType: item.mimeType, body: Readable.from(item.bytes) }
            },
            { timeout: GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS }
          );
        }
        const commitRes = await commit();
        return {
          ok: true,
          ...(commitRes?.changesNotSentForReview ? { changesNotSentForReview: true } : {})
        };
      }
    );
  } catch (err) {
    return { ok: false, reason: `Google Play screenshot reorder failed: ${googleErrorMessage(err)}` };
  }
}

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
  logs = [],
  publisherOverride
} = /** @type {any} */ ({})) {
  const resolvedPackageName = (packageName || "").trim();
  if (!resolvedPackageName) return { ok: false, reason: "missing packageName / selected app", results: [], logs };
  if (!Array.isArray(images) || images.length === 0) {
    return { ok: false, reason: "no screenshots to upload", results: [], logs };
  }
  let serviceAccount = null;
  if (!publisherOverride) {
    const cred = await readGoogleServiceAccount(accountId);
    if (!cred.ok) {
      return { ok: false, reason: cred.reason, results: [], logs };
    }
    serviceAccount = cred.serviceAccount;
  }

  const playLanguage = toPlayLanguage(language || "en");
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

  const dedupedShotIds = new Set();
  try {
    return await withGoogleEdit(
      { packageName: resolvedPackageName, credentials: serviceAccount, logs, publisherOverride },
      async ({ publisher, editId, commit, discardEdit }) => {
        try {
          await publisher.edits.listings.get({ packageName: resolvedPackageName, editId, language: playLanguage });
        } catch (err) {
          const status = Number(err?.response?.status ?? err?.code);
          if (status === 404) {
            await discardEdit();
            const reason = `no store listing for ${playLanguage}`;
            logs.push(reason);
            return { ok: false, reason, results: [], logs };
          }
          logs.push(`listings.get ${playLanguage} failed: ${googleErrorMessage(err)}; continuing.`);
        }

        let uploadedCount = 0;
        let uploadTimedOut = false;
        const TIMED_OUT_REASON = "screenshot upload timed out; the remaining images were not sent";
        for (const [imageType, imgs] of groups) {
          if (uploadTimedOut) {
            for (const img of imgs) {
              results.push({ shotId: img.shotId, ok: false, reason: TIMED_OUT_REASON });
            }
            continue;
          }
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

          const capped = listed && GOOGLE_SCREENSHOT_TYPES.has(imageType);
          let liveCount = existingCount;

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
              liveCount++;
              uploadedCount++;
              existingSha.add(sha1);
            } catch (err) {
              if (isGoogleAbortError(err)) uploadTimedOut = true;
              const reason = uploadTimedOut
                ? `upload ${imageType}/${img.fileName || ""} timed out`
                : `upload ${imageType}/${img.fileName || ""} failed: ${googleErrorMessage(err)}`;
              logs.push(reason);
              results.push({ shotId: img.shotId, ok: false, reason });
            }
          }
        }

        const anySuccess = results.some((r) => r.ok);
        if (!anySuccess) {
          await discardEdit();
          const reason = "All screenshot uploads failed; edit rolled back";
          logs.push(reason);
          return {
            ok: false,
            reason,
            results: results.map((r) => ({ ...r, ok: false, reason: r.reason || "rolled back (not committed)" })),
            logs
          };
        }

        if (uploadedCount === 0) {
          await discardEdit();
          logs.push("Nothing new to upload; edit discarded without committing.");
          const failedOnly = results.filter((r) => !r.ok);
          return failedOnly.length
            ? { ok: true, partial: true, reason: failedOnly[0]?.reason, results, logs }
            : { ok: true, results, logs };
        }

        const commitRes = await commit();
        const notSent = commitRes?.changesNotSentForReview === true;
        const failed = results.filter((r) => !r.ok);
        return failed.length
          ? {
              ok: true,
              partial: true,
              ...(notSent ? { changesNotSentForReview: true } : {}),
              reason: failed[0]?.reason,
              results,
              logs
            }
          : {
              ok: true,
              ...(notSent ? { changesNotSentForReview: true } : {}),
              results,
              logs
            };
      }
    );
  } catch (err) {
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
  }
}
